import { setTimeout as delay } from 'node:timers/promises';
import { realpathSync } from 'node:fs';
import { clean, digest, pages, problem, type Engine, type Message, type Settings } from './core.ts';
import { openAddress, sealAddress } from './config.ts';
import { samePath } from './rpc.ts';
import type { Work } from './work.ts';
import type { Store } from './store.ts';

type Target={id:string;cwd:string;revision:number};
type Origin=(thread:string,kind:'turn'|'client',id:string)=>void;
type Watch=Target & {
  previous?:Map<string,boolean>;
  polling?:Promise<void>;
  newest:number;
  owner:string;
  sender:string;
};
type Channel={
  send:(sender:string,owner:string,text:string)=>Promise<void>;
  changed:()=>void;
  log:(text:string,error?:boolean)=>void;
};
type Options={
  intervalMs?:number; spacingMs?:number;
  protect?:(address:string)=>string; reveal?:(blob:string)=>string;
};
const valid=(sender:string,owner:string)=>typeof sender==='string' && /^[\w-]{1,160}$/.test(sender) && digest('c2c\0'+sender)===owner;
const sourceKey=(id:string,kind:string,value:string)=>digest(JSON.stringify([id,kind,value]));

/** One monitor per bound desktop session. No UI component owns this timer.
 * A new selection establishes a fresh baseline. Neither search nor preview
 * can supply a destination. Only the normal private-message router can enroll it. */
export class ReplyPush {
  private readonly settings:Settings;
  private readonly store:Store;
  private readonly work:Pick<Work,'pushTarget'|'busy'>;
  private readonly read:NonNullable<Engine['replyTurns']>;
  private readonly channel:Channel;
  private readonly options:Options;
  private live=false;
  private closed=false;
  private paused=false;
  private sender?:string;
  private watch?:Watch;
  private timer?:NodeJS.Timeout;
  private sending?:Promise<void>;
  private abort=new AbortController();
  private origins=new Set<string>();
  private lastSend=0;
  private lastAccepted?:number;
  private issue='';
  private storageIssue=false;

  constructor(s:Settings,store:Store,work:Pick<Work,'pushTarget'|'busy'>,
      read:NonNullable<Engine['replyTurns']>,channel:Channel,options:Options={}) {
    this.settings=s;
    this.store=store;
    this.work=work;
    this.read=read;
    this.channel=channel;
    this.options=options;
    this.paused=!!store.get<boolean>('pushPaused');
    const owner=store.get<string>('owner');
    const blob=store.get<string>('pushAddress');
    if (!owner || !blob || this.paused || !this.allowed) return;
    try {
      const [app,sandbox,address]=JSON.parse((options.reveal??openAddress)(blob));
      if (app===s.appId && sandbox===s.sandboxQQ && valid(address,owner)) this.sender=address;
    } catch { this.storageIssue=true; }
  }

  private get allowed() {
    return !this.closed && this.settings.workEnabled && this.settings.localHistory && !!this.settings.pushReplies;
  }

  record:Origin=(thread,kind,id)=>{
    if (!this.allowed || !id || !thread) return;
    this.origins.add(sourceKey(thread,kind,id));
    if (this.origins.size>512) this.origins.delete(this.origins.values().next().value!);
  };

  private clearWatch() {
    this.watch=undefined;
    this.lastAccepted=undefined;
    this.issue='';
    this.abort.abort();
    this.abort=new AbortController();
  }
  connection(online:boolean) {
    if (this.closed || this.live===online) return;
    this.live=online;
    clearInterval(this.timer);
    if (!online) { this.clearWatch(); return; }
    const ms=this.options.intervalMs??2500;
    if (ms>0) {
      this.timer=setInterval(()=>this.wake(),ms).unref();
      this.wake();
    }
  }
  wake() {
    if (this.allowed && this.live && this.sender && !this.paused && this.options.intervalMs!==0) void this.poll();
  }
  close() {
    this.closed=true;
    clearInterval(this.timer);
    this.clearWatch();
    this.sender=undefined;
    this.origins.clear();
  }

  // Called AFTER checking the bound owner and de-duplicating the input event.
  ownerMessage(m:Message,control?:'pause'|'resume'|'status') {
    const owner=this.store.get<string>('owner');
    if (!this.allowed || !owner || m.kind!=='c2c' || m.group!=null || !valid(m.sender,owner)) return;
    if (control==='pause') {
      this.paused=true;
      this.clearWatch();
      this.sender=undefined;
      this.issue='';
      this.store.transaction(()=>{
        this.store.put('pushPaused',true);
        this.store.drop('pushAddress');
      });
      this.channel.changed();
      return;
    }
    if (control==='resume' && this.paused) {
      this.store.drop('pushPaused');
      this.paused=false;
    }
    if (this.paused || this.sender===m.sender && !this.storageIssue) return;
    this.sender=m.sender;
    try {
      const address=JSON.stringify([this.settings.appId,this.settings.sandboxQQ,m.sender]);
      this.store.put('pushAddress',(this.options.protect??sealAddress)(address));
      this.storageIssue=false;
    } catch {
      // No plaintext fallback. Delivery works in memory for this process.
      this.storageIssue=true;
    }
    this.channel.changed();
    this.wake();
  }

  status() {
    const target=this.allowed && this.work.pushTarget();
    const w=this.watch;
    const state=!this.allowed?'off':this.paused?'paused':!this.live?'offline':!this.sender?'address':
      !target?'selection':this.issue?'error':w?.previous && this.matches(w,target)?'ready':'starting';
    const label={
      off:'已关闭',paused:'已暂停，发“恢复推送”可继续',offline:'等待 QQ 连接',
      address:'请在已绑定的 QQ 私聊发“推送状态”完成首次连接',selection:'等待选中会话',
      error:this.issue,ready:'只推送当前会话的新回复',starting:'正在核对当前会话',
    }[state];
    return {state,label,lastAccepted:this.lastAccepted,storageIssue:this.storageIssue};
  }

  private matches(w:Watch,t:Target) {
    return w.id===t.id && w.revision===t.revision && samePath(w.cwd,t.cwd);
  }
  private current(w:Watch) {
    if (!this.allowed || !this.live || this.paused || this.watch!==w || this.sender!==w.sender) return false;
    const t=this.work.pushTarget();
    return !!t && this.matches(w,t) && this.store.get<string>('owner')===w.owner && valid(w.sender,w.owner);
  }
  private report(text:string) {
    if (this.closed || this.issue===text) return;
    this.issue=text;
    if (text) this.channel.log(text,true);
    else this.channel.changed();
  }
  poll():Promise<void> {
    let w:Watch|undefined;
    try { w=this.followSelection(); }
    catch {
      this.clearWatch();
      this.report('当前会话暂时无法核对，正在重试。');
      return Promise.resolve();
    }
    if (!w) return Promise.resolve();
    // Only readers of the same selection share a poll. A pending QQ receipt
    // or a slow read from the previous selection must not delay this baseline.
    if (w.polling) return w.polling;
    const tick=this.check(w).catch(()=>{
      if (this.watch===w && this.live && this.allowed && !this.paused) {
        // On loss of access we must establish a fresh baseline before sending.
        // A reappearing archive or an account change does not replay history.
        w.previous=undefined;
        this.report('当前会话暂时无法核对，正在重试。');
      }
    }).finally(()=>{ if(w.polling===tick)w.polling=undefined; });
    w.polling=tick;
    return tick;
  }

  private followSelection() {
    const sender=this.sender;
    if (!this.allowed || !this.live || this.paused || !sender) return;
    const target=this.work.pushTarget();
    const owner=this.store.get<string>('owner');
    if (!target || !owner || !valid(sender,owner)) {
      if (this.watch) this.clearWatch();
      return;
    }
    if (!this.watch || !this.matches(this.watch,target) || this.watch.owner!==owner || this.watch.sender!==sender) {
      this.clearWatch();
      this.watch={...target,owner,sender,newest:0};
    }
    return this.watch;
  }

  private async check(w:Watch) {
    // While a QQ job is running we may establish the initial header snapshot.
    // Never consume a later change until its QQ origin has been recorded.
    if (w.previous && this.work.busy) return;
    if (!samePath(realpathSync.native(w.cwd),w.cwd)) throw Error('directory moved');
    const headers=await this.read(w.cwd,w.id);
    if (!this.current(w) || w.previous && this.work.busy) return;
    if (this.issue==='当前会话暂时无法核对，正在重试。') this.report('');
    const previous=w.previous;
    const remember=()=>{
      // A second Codex reader can see a live desktop turn as "interrupted"
      // until the writer persists its completion. Only a subsequent completed
      // record with the same ID and a final answer can be delivered.
      w.previous=new Map(headers.map(t=>[t.id,
        t.status==='inProgress' || t.status==='interrupted' && t.completedAt==null]));
      w.newest=Math.max(w.newest,...headers.map(t=>t.completedAt??0));
    };
    if (!previous) {
      remember();
      this.channel.changed();
      return;
    }
    // The list is a rolling newest-first window. Undoing a turn can expose
    // much older entries at the bottom. Only accept the newly prepended
    // prefix, or a turn previously observed in progress. If the windows do
    // not overlap, require a newer completion time instead of guessing.
    const anchor=headers.findIndex(t=>previous.has(t.id));
    const candidates=headers.filter((t,index)=>{
      if (t.status!=='completed') return false;
      if (previous.has(t.id)) return previous.get(t.id);
      if (anchor>=0) return index<anchor;
      return !previous.size && !w.newest || !!w.newest && (t.completedAt??0)>w.newest;
    }).reverse();
    if (!candidates.length) {
      if (headers.length) remember();
      return;
    }
    const limit=headers.findIndex(t=>t.id===candidates[0].id)+1;
    const full=await this.read(w.cwd,w.id,limit);
    if (!this.current(w) || this.work.busy) return;
    for (const head of candidates) {
      const turn=full.find(t=>t.id===head.id && t.status==='completed');
      if (!turn || !this.current(w) || this.work.busy) return;
      const fromQQ=this.origins.has(sourceKey(w.id,'turn',turn.id)) ||
        turn.clientIds?.some(id=>this.origins.has(sourceKey(w.id,'client',id)));
      const body=clean(turn.answer||'',[this.settings.secret,this.settings.appId,w.sender]);
      if (!fromQQ && body) await this.post(w,turn.id,body);
    }
    if (this.current(w)) remember();
  }

  private async post(w:Watch,turnId:string,body:string) {
    const signal=this.abort.signal;
    // Polls may overlap across selections, but proactive QQ POSTs never do.
    // Re-check the destination after a pending send, including A -> B -> A.
    const earlier=this.sending;
    if (earlier) {
      await earlier.catch(()=>{});
      if (signal.aborted || !this.current(w)) return;
    }
    const parts=pages(body,850);
    for (const [index,part] of parts.entries()) {
      const wait=this.lastSend+(this.options.spacingMs??3200)-Date.now();
      if (wait>0) await delay(wait,undefined,{signal}).catch(()=>{});
      if (signal.aborted || !this.current(w)) return;
      // A long message can span several intervals. Stop immediately on an
      // archive, account change, or a new QQ selection between parts.
      if (earlier || wait>0 || index>0) {
        if (!samePath(realpathSync.native(w.cwd),w.cwd)) throw Error('directory moved');
        const latest=await this.read(w.cwd,w.id);
        if (signal.aborted || !this.current(w) ||
            !latest.some(t=>t.id===turnId && t.status==='completed')) return;
      }
      const label='Codex · 桌面新回复'+(parts.length>1?' '+(index+1)+'/'+parts.length:'');
      if (!index && !this.store.claimPush(w.owner,w.id,turnId)) return;
      this.lastSend=Date.now();
      try {
        const sending=this.channel.send(w.sender,w.owner,label+'\n'+part);
        this.sending=sending;
        try { await sending; }
        finally { if (this.sending===sending) this.sending=undefined; }
        if (!this.current(w)) return;
        this.lastAccepted=Date.now();
        this.report('');
        if (index===parts.length-1) this.channel.log('QQ 已受理当前会话的新回复');
      } catch (err) {
        if (this.current(w)) this.report(problem(err,'推送回执不明，请在原会话核对。'));
        return;
      }
    }
  }
}
