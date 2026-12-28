import { realpathSync } from 'node:fs';
import { clean, digest, duration, pages, problem, PublicError, stamp, trimTo, type Engine, type Reply, type Settings, type Task } from './core.ts';
import { outline, threadProject, displayTitle } from './history.ts';
import { Sessions, browseCommands } from './sessions.ts';
import { ActiveWriter, samePath } from './rpc.ts';
import { unavailable } from './desktop-link.ts';
import { Store, type Job } from './store.ts';
import { quickHelp, spoken, type Spoken } from './private-language.ts';

type Current = {
  id: number; started: number; stage: string; progress?: string; controller: AbortController;
  activity: string[]; threadId?: string;
  steer?: (text: string) => Promise<void>; reason?: string;
};
type Next = { text: string; reply: Reply; acknowledged?: boolean };
type Destination = { id:string; cwd:string; desktop:boolean; revision:number };
type Change = { ready:Promise<Destination|undefined>; waiting:boolean; cancelled:boolean };
type Selected = { id: string; fork?: boolean; title?: string; desktopSource?: boolean; bridgeSource?: boolean; ordinary?: boolean; fromHistory?: boolean };
type Outside = { cwd: string; project: string };
const labels = { running: '运行中', interrupted: '意外中断', completed: '完成', cancelled: '已停止', failed: '失败' };

export class Work {
  private settings: Settings;
  private store: Store;
  private engine: Engine;
  private active?: Current;
  private queue: Next[] = [];
  private project: string;
  readonly sessions: Sessions;
  private closed = false;
  private repairing = false;
  private switching = false;
  private change?: Change;
  private readingReply=false;
  private resultPage?: { page:number; scope:string; until:number; header:string; parts:string[]; thread?:string };
  private revision = 0;
  private favoriteRevision = 0;
  private desktopTarget?: string;
  private desktopOffer?: string;

  constructor(settings: Settings, store: Store, engine: Engine) {
    this.settings = settings;
    this.store = store;
    this.engine = engine;
    const last = store.get<string>('project');
    this.project = last && Object.hasOwn(settings.projects, last) ? last : Object.keys(settings.projects)[0];
    this.sessions = new Sessions(settings, engine, {
      cwd: () => this.cwd, current: () => this.closed ? undefined : this.selected?.id,
      previous: () => this.store.get<{id:string;cwd:string}>(this.previousKey),
      favorites: () => this.favorites(),
      setFavorite: (id,enabled) => {
        if (this.closed) throw new PublicError('工作台已关闭。');
        const ids=this.favorites();
        if (ids.has(id) === enabled) return;
        if (enabled) ids.add(id); else ids.delete(id);
        this.store.put(this.favoriteKey,[...ids]);
        this.favoriteRevision++;
      },
      desktop: () => this.viaDesktop,
      choose: (id, fork, expectedCwd, intent) => this.choose(id, fork, expectedCwd,intent),
      running: () => {
        if (!this.closed && this.active?.threadId) return { id: this.active.threadId, started: this.active.started };
      },
      identify: item => {
        const selected = this.selected;
        if (!this.closed && selected?.id === item.id && samePath(item.cwd!, this.cwd) &&
            (selected.title !== item.title || selected.desktopSource !== item.desktopSource || selected.bridgeSource !== item.bridgeSource)) {
          this.store.put(this.threadKey, { ...selected, title: item.title,
            desktopSource:item.desktopSource, bridgeSource:item.bridgeSource });
        }
      },
    });
    const previous = this.outside;
    if (previous) {
      const project = Object.keys(settings.projects).find(k => samePath(previous.cwd, settings.projects[k]));
      if (project) this.setProject(project);
    } else store.drop(this.outsideKey);
  }
  private get outsideKey() { return 'outside:' + this.store.get<string>('owner'); }
  private get previousKey() { return 'previous:' + this.store.get<string>('owner'); }
  // Persist only the unresolved selection flag, never a pending message body.
  // After a restart, an old number cannot become a task in the previous chat.
  private get selectionKey() { return 'needsSelection:' + this.store.get<string>('owner'); }
  private get needsSelection() { return !this.closed && this.store.get<boolean>(this.selectionKey)===true; }
  private set needsSelection(value:boolean) {
    if (this.closed) return;
    if (value) this.store.put(this.selectionKey,true);
    else this.store.drop(this.selectionKey);
  }
  private get favoriteKey() { return 'favorites:' + this.store.get<string>('owner'); }
  private favorites() { return new Set(this.store.get<string[]>(this.favoriteKey) ?? []); }
  private rememberCurrent(nextId?:string) {
    const old=this.selected;
    if (this.settings.localHistory && old && !old.fork && old.id!==nextId) {
      this.store.put(this.previousKey,{id:old.id,cwd:this.cwd});
    }
  }
  private get outside() {
    if (this.settings.localHistory && this.settings.historyScope === 'all') return this.store.get<Outside>(this.outsideKey);
  }
  private get cwd() { return this.outside?.cwd ?? this.settings.projects[this.project]; }
  private get scope() { return digest(this.store.get<string>('owner') + '\0' + this.cwd); }
  private get threadKey() { return 'thread:' + this.scope; }
  private get selected() {
    const saved=this.store.get<Selected>(this.threadKey);
    // Keep the owner's new QQ conversation usable with history disabled, but
    // do not bring back a previously selected history item or fork that way.
    if (saved && !this.settings.localHistory && (saved.fromHistory || saved.fork || !saved.bridgeSource)) return;
    return saved;
  }
  private redact(text: string) { return clean(text, [this.settings.secret]); }
  private get automatic() { return this.settings.autoDesktop && this.settings.localHistory && !!this.engine.desktop?.available; }
  private get viaDesktop() {
    const s=this.selected;
    return !!s && !s.fork && (s.id===this.desktopTarget || this.automatic && !!s.desktopSource && !s.ordinary);
  }
  private get mode() { return this.viaDesktop ? 'Codex 桌面端原权限' : this.outside ? '仅对话' : this.settings.sandbox === 'read-only' ? '只读' : '允许工作区写入'; }
  private get intro() { return `项目 ${this.outside?.project ?? this.project} · ${this.mode}`; }
  get busy() { return !!this.active || this.switching || this.repairing; }

  snapshot() {
    const a = this.active;
    return { project: this.outside?.project ?? this.project, cwd: this.cwd, mode: this.mode,
      favoriteRevision:this.favoriteRevision,
      desktopAvailable: !!this.engine.desktop?.available, viaDesktop: this.viaDesktop, autoDesktop:this.automatic,
      desktopState:this.engine.desktop?.state, desktopIssue:this.engine.desktop?.issue,
      selected: this.selected, busy: this.busy, queue: this.queue.length, active: a && {
        id: a.id, started: a.started, stage: a.reason ? '正在停止' : a.stage,
        progress: a.progress, activity: a.activity, canSteer: !!a.steer && !a.reason,
      }, recent: this.store.recent(this.scope).map(j => ({ id: j.id, state: labels[j.state], status: j.state, at: j.created })) };
  }

  private setProject(name: string) {
    if (!Object.hasOwn(this.settings.projects, name)) throw new PublicError('请在电脑端选择已配置的项目。');
    this.clearDesktop();
    this.project = name;
    this.store.drop(this.outsideKey);
    this.store.put('project', name);
  }

  private clearDesktop() {
    this.revision++;
    this.needsSelection=false;
    this.desktopTarget = this.desktopOffer = undefined;
    this.resultPage=undefined;
    this.sessions.endPreview();
  }

  private offerDesktop() {
    const selected = this.selected;
    if (!selected || selected.fork) return '请先用 /切换 选择要接续的原会话。';
    if (!this.engine.desktop?.available) return unavailable;
    if (this.automatic) return '如需交给桌面端，请发 /桌面接续，沿用原会话权限和工具。';
    this.desktopOffer = selected.id;
    return '如需在 Codex 桌面端继续，发 /桌面接续 确认。将沿用原会话的权限与工具，可能读写文件。切换或重启后关闭。';
  }

  async setDesktop(id: string, cwd: string, enabled: boolean) {
    if (this.closed || this.busy) throw new PublicError('任务尚未结束，暂时不能更改接续方式。');
    const selected = this.selected;
    if (!selected || selected.fork || id !== selected.id || !samePath(this.cwd,cwd)) {
      throw new PublicError('会话已切换或正在等待分支。请检查当前会话。');
    }
    if (!enabled) {
      this.clearDesktop();
      this.store.put(this.threadKey,{...selected,ordinary:true});
      return '已退出桌面接续。后续消息使用工作台权限。';
    }
    const app = this.engine.desktop;
    if (!app?.available) throw new PublicError(unavailable);
    this.switching = true;
    try {
      const item = await this.sessions.find(id,true,cwd);
      await app.check(id,cwd);
      if (this.closed || this.selected?.id !== id || !samePath(this.cwd,cwd)) throw new PublicError('目标已改变，未启用桌面接续。');
      this.desktopTarget = id;
      this.revision++;
      this.desktopOffer = undefined;
      this.store.put(this.threadKey,{...this.selected,ordinary:false});
      return '已连接 Codex 桌面端的「' + trimTo(item.title,75) + '」。直接发消息会使用原会话权限。发 /退出接续 恢复工作台权限。';
    } finally { this.switching = false; }
  }

  async choose(id: string, fork = false, expectedCwd?: string, intent?:Spoken) {
    if (this.closed || this.busy) throw new PublicError(intent?'任务运行时不能更换会话，请等本轮结束再选。':'任务运行时不能更换会话，请等本轮结束或发 /停止。');
    this.switching = true;
    try {
      const item = await this.sessions.find(id, true, expectedCwd);
      const content = await this.sessions.content(item);
      if ((item.active || content.active) && !fork) throw new PublicError(intent?'该会话仍在运行，请等结束后再切换。':'该会话仍在运行。可先查看 /详情 或使用 /分支。');
      const direct = this.automatic && item.desktopSource && !fork;
      if (direct) await this.engine.desktop!.check(item.id, item.cwd!);
      if (this.closed) throw new PublicError('应用正在关闭。');
      if (this.change?.cancelled) throw new PublicError('已取消这次切换，正文未发送。');
      this.rememberCurrent(item.id);
      this.clearDesktop();
      if (item.chatOnly) this.store.put(this.outsideKey, { cwd: item.cwd, project: threadProject(item) });
      else this.setProject(item.project!);
      this.store.put(this.threadKey, { id: item.id, title: item.title, fork, fromHistory:true,
        desktopSource:item.desktopSource, bridgeSource:item.bridgeSource });
      if (intent) {
        const route=direct?'已自动接续桌面原会话，沿用原权限。':
          item.bridgeSource && this.automatic?'若已在桌面打开，将沿用桌面权限。':'';
        return this.redact(['已切换到「'+trimTo(item.title,85)+'」',this.intro,
          outline(item,content),route+(intent.task?'收到你的要求了。':'直接发消息就能接着聊。')].filter(Boolean).join('\n'));
      }
      return this.redact([`已${fork ? '选择分支起点' : '切换到'}「${trimTo(item.title, 85)}」`, this.intro,
        outline(item, content), fork ? '发下一条消息会创建副本，原会话保留。'
          : direct ? '已自动接续桌面原会话。直接发消息即可，沿用原权限和工具。/详情 看原文 · /退出接续 用工作台权限。'
          : item.desktopSource && this.engine.desktop?.available
            ? '桌面端创建的会话。若仍在桌面打开，普通桥接可能无法接手。\n' + this.offerDesktop() + '\n/详情 查看原文。'
            : item.bridgeSource && this.automatic
              ? '直接发消息即可。若原会话被桌面端占用，将自动接续并沿用桌面权限。/详情 看原文。'
            : '直接发消息即可继续。/详情 查看原文。' + (item.chatOnly ? '\n如需通过工作台操作文件，请先添加项目。' : ''),
      ].join('\n'));
    } finally { this.switching = false; }
  }

  stop(reason = '已请求停止，已经执行的变更不会回滚。') {
    this.queue.length = 0;
    if (this.active) {
      this.active.reason = reason;
      this.active.controller.abort();
    }
  }
  close() { this.closed = true; this.stop('桥接程序正在退出。'); }

  private latestJob() {
    const selected=this.selected;
    return selected && !selected.fork ? this.store.threadJob(this.scope,selected.id) : undefined;
  }

  private status(friendly=false) {
    const a = this.active;
    const selected = this.selected;
    const session = !selected ? '下一条消息会新建会话' : (selected.fork ? '下一轮会分支自 ' : '会话 ') +
      (selected.title ? '「' + trimTo(selected.title, 85) + '」' : selected.id.slice(0, 8));
    const last = friendly ? this.latestJob() : this.store.job(this.scope);
    const progress = a?.progress ? '\n' + a.progress : '';
    const state = a ? `#${a.id} ${a.reason ? '正在停止' : a.stage} · ${duration(Date.now() - a.started)}${progress}\n排队 ${this.queue.length} 条`
      : '空闲' + (last ? ` · 最近 #${last.id} ${labels[last.state]}`+(friendly?'，说“查看结果”可回看':'，发 /结果 查看') : '');
    const connection = this.engine.desktop?.state;
    const link = this.automatic && connection ? '\n桌面自动接续 · ' +
      ({ready:'已连接',connecting:'连接中',offline:'使用时重连',error:'连接异常，请检查工作台'}[connection]) : '';
    return `${this.intro}\n${state}\n${session}${link}` + (this.settings.localHistory ? (friendly?'\n可以说“查看历史会话”或“上次聊到哪了”。':'\n/历史 选择会话 · /上下文 看摘要') : '');
  }

  privateMessage(name:string,arg:string,raw:string,reply:Reply) {
    const intent=spoken(raw,this.sessions.choosing);
    if (intent?.name==='/取消选择') {
      this.needsSelection=false;
      this.sessions.endPreview();
      if (this.change) {
        this.change.cancelled=true;
        return reply('已取消等待中的消息，正文未发送。说“上次聊到哪了”可核对当前会话。');
      }
      const title=this.selected?.title;
      return reply('本次没有切换，也没有发送任务。'+(title?'当前是「'+trimTo(title,85)+'」。':''));
    }
    if (this.needsSelection && !intent && !name.startsWith('/')) {
      return reply('还有一条会话选择没完成，这条消息没有发给 Codex。请先选会话，或说“留在当前会话”后再发。');
    }
    if (!this.readingReply) this.sessions.dismissPick();
    if (intent?.name==='/口语帮助') return reply(quickHelp);
    return intent ? this.handle(intent.name,intent.arg||'',raw,reply,intent) : this.handle(name,arg,raw,reply);
  }

  private formatResult(job:Job,index:number) {
    if (job.state==='running') return '任务尚在运行中。可以问“现在进度怎么样”。';
    const chunks=pages(job.result);
    if (index<1 || index>chunks.length) return `共 ${chunks.length} 页，请发 /结果 ${job.id} 1。`;
    const elapsed=duration((job.finished ?? Date.now())-job.created);
    return this.resultText(`#${job.id} ${labels[job.state]} · ${elapsed}`,chunks,index);
  }

  // The local reader has a scrollable dialog. It must not replace a QQ
  // user's numbered list, active preview, or current long-answer page.
  savedResult(id:string) {
    if (!/^[1-9]\d{0,11}$/.test(id)) throw new PublicError('无效任务编号。');
    const job=this.store.job(this.scope,Number(id));
    if (!job) throw new PublicError('当前项目没有这条任务记录。');
    if (job.state==='running') return '任务还在运行，请稍后再查看。';
    return '#'+job.id+' '+labels[job.state]+' · '+duration((job.finished??Date.now())-job.created)
      +'\n'+this.redact(job.result||'（无文字）');
  }

  private resultText(header:string,parts:string[],index:number,thread?:string) {
    if (index<1 || index>parts.length) return index<1?'已经是结果的第一页了。':'已经是结果的最后一页了。';
    this.sessions.endPreview();
    this.resultPage=parts.length>1 ? {page:index,scope:this.scope,until:Date.now()+900_000,header,parts,thread} : undefined;
    const nav=[index>1?'上一页':'',index<parts.length?'下一页':''].filter(Boolean).join(' · ');
    return header+(nav?' · '+index+'/'+parts.length:'')+'\n'+parts[index-1]+(nav?'\n\n'+nav:'');
  }

  private async currentResult() {
    const selected=this.selected, revision=this.revision;
    if (this.active) return this.status(true);
    if (!selected || selected.fork) return '当前还没有新回复。可以直接发消息，或说“查看历史会话”。';
    const job=this.latestJob();
    if (this.settings.localHistory && this.engine.detail) {
      const item=await this.sessions.find(selected.id,true,this.cwd);
      const data=await this.sessions.content(item);
      if (revision!==this.revision || this.selected?.id!==item.id || this.active || this.closed) return '当前会话已变化，请再问一次。';
      const latest=data.turns[0];
      if (data.active || latest?.status==='inProgress') return '当前会话还在运行，请等本轮结束后再查看结果。';
      // A second-rounded timestamp must not mistake the preceding desktop
      // reply for a more recent QQ failure. Prefer a complete saved result.
      if (latest && (!job || latest.at>job.created)) {
        if (latest.status==='failed' || latest.status==='interrupted') {
          return '「'+trimTo(item.title,64)+'」最近一轮'+(latest.status==='failed'?'失败':'已中止')+'，说“查看详情”可以核对已有记录。';
        }
        if (latest.assistant && !(job?.state==='completed' && latest.at<=(job.finished??job.created))) {
          return this.resultText('「'+trimTo(item.title,64)+'」的最新答复',pages(latest.assistant),1,item.id);
        }
        if (!latest.assistant) return '最新一轮还没有可显示的文字答复。说“查看详情”可以核对已有记录。';
      }
    }
    return job ? this.formatResult(job,1) : '当前会话还没有可显示的答复。';
  }

  private matches(dest:Destination) {
    return !this.closed && !this.busy && !this.change && this.selected?.id===dest.id &&
      !this.selected.fork && samePath(dest.cwd,this.cwd) && this.viaDesktop===dest.desktop && this.revision===dest.revision;
  }

  async handle(name: string, arg: string, raw: string, reply: Reply, intent?:Spoken):Promise<void> {
    if (this.closed) return;
    if (this.repairing) return reply('正在检查桌面续聊设置，请稍后再试。');
    const compact = /^\/(详情|切换|接续|分支|历史|回看|会话)(\d{1,6})$/.exec(name);
    if (compact && !arg) { name = '/' + compact[1]; arg = compact[2]; }
    if (!name.startsWith('/') && (['历史', '历史会话', '会话列表', '下一页', '上一页', '当前会话', '上下文', '详情', '更早'].includes(name) && !arg ||
      ['切换', '详情', '接续', '分支'].includes(name) && /^#?\d+$/.test(arg))) name = '/' + name;
    if (this.readingReply && (browseCommands.has(name) || /^(?:第|#)?[零〇一二两三四五六七八九十百0-9]{1,6}(?:个|条|项|号)?$/.test(raw.normalize('NFKC')))) {
      return reply('上一条会话信息还没送达。这条没有执行，请等收到列表或预览后再选。');
    }
    // QQ can deliver the message written immediately after /切换 before our
    // lookup or the summary reply has finished. Wait for that exact selection,
    // never an earlier conversation, a failed lookup, or a later GUI selection.
    const change=this.change;
    if (change) {
      if (name==='/停止' || name==='/stop') {
        change.cancelled=true;
        return reply('已取消等待切换的消息，未提交正文。');
      }
      if (name==='/切换' || name==='/接续' || name==='/分支') change.cancelled=true;
      if (change.cancelled || (name.startsWith('/') && name!=='/任务' && name!=='/ask')) {
        return reply('正在切换会话，请等摘要返回后再操作。本条未执行。');
      }
      if (change.waiting) return reply('已有一条正文在等待切换。本条未发送，请等回复后再发。');
      change.waiting=true;
      const dest=await change.ready;
      if (change.cancelled || !dest || !this.matches(dest)) {
        return reply('切换未成功或目标已改变，正文未发送。请用 /上下文 核对后再发。');
      }
    }
    if (this.switching) return reply('正在切换会话，请等摘要返回后再发消息。本条未执行。');
    const result=this.resultPage;
    if (intent && result && (name==='/下一页' || name==='/上一页')) {
      if (result.thread) await this.sessions.find(result.thread,true,this.cwd);
      if (result!==this.resultPage) return reply('会话或结果已更新，请重新查看。');
      if (result.scope===this.scope && result.until>Date.now() && (!result.thread || this.selected?.id===result.thread)) {
        return reply(this.resultText(result.header,result.parts,result.page+(name==='/下一页'?1:-1),result.thread));
      }
      this.resultPage=undefined;
      return reply('这条结果已过期。说“查看结果”可重新打开。');
    }
    if (browseCommands.has(name)) this.resultPage=undefined;
    if ((this.automatic || intent) && (name==='/切换' || name==='/接续') && !this.active) {
      const {promise,resolve}=Promise.withResolvers<Destination|undefined>();
      const pending:Change={ready:promise,waiting:!!intent?.task,cancelled:false};
      this.change=pending;
      let dest:Destination|undefined;
      try {
        const summary=await this.sessions.command(name,arg,id=>{
          dest={id,cwd:this.cwd,desktop:this.viaDesktop,revision:this.revision};
        },intent);
        if (!dest && intent) this.needsSelection=true;
        const hint=!dest && intent && intent.by!=='topic'
          ? '\n'+(intent.task?'附带的任务未发送。':'')+'可以重新选择，或说“留在当前会话”。':'';
        await reply(summary+hint);
        // Do not dispatch a second clause (or a fast follow-up) if QQ did not
        // acknowledge the notification about the selected destination.
        if (reply.failed?.()) {
          this.needsSelection=pending.cancelled=true;
          return;
        }
      } catch (e) {
        if (!pending.cancelled && intent) {
          this.needsSelection=true;
          pending.cancelled=true;
          throw new PublicError(problem(e)+'\n本条未发送。可以重新选择，或说“留在当前会话”。');
        }
        pending.cancelled=true;throw e;
      }
      finally {this.change=undefined;resolve(dest);}
      if (dest && intent?.task) {
        if (pending.cancelled || !this.matches(dest)) return reply('目标已改变或已取消，附带的任务未发送。');
        // The second clause is task text, never another bridge command.
        return this.runTasks({text:intent.task,reply,acknowledged:true});
      }
      return;
    }
    if (browseCommands.has(name)) {
      const listing=!['/收藏','/取消收藏','/切换','/接续','/分支'].includes(name);
      if (!listing) return reply(await this.sessions.command(name,arg,undefined,intent));
      this.readingReply=true;
      try {
        await reply(await this.sessions.command(name,arg,undefined,intent));
        if (reply.failed?.()) {
          // A numbered snapshot the owner never saw cannot replace the last
          // one on their phone. Discard both rather than guessing the target.
          this.sessions.clear();
          this.needsSelection=true;
        }
      } finally { this.readingReply=false; }
      return;
    }
    const active = this.active;
    switch (name) {
      case '/桌面接续': case '/退出接续': {
        if (active) return reply('请等当前任务结束后再更改接续方式。');
        const selected = this.selected;
        if (!selected || selected.fork) return reply('请先用 /切换 选择已有会话。');
        if (name === '/退出接续') return reply(await this.setDesktop(selected.id,this.cwd,false));
        if (arg && arg!=='确认') return reply('该指令只接续当前目标。要更换会话，请先发 /切换 序号。');
        if (this.viaDesktop) return reply('当前已使用 Codex 桌面端的原会话权限。发 /退出接续 恢复工作台权限。');
        if (!this.automatic && (arg !== '确认' || this.desktopOffer !== selected.id)) return reply(this.offerDesktop());
        return reply(await this.setDesktop(selected.id,this.cwd,true));
      }
      case '/修复续聊': {
        if (this.viaDesktop) return reply('当前由桌面端接续。请先发 /退出接续，再检查旧版权限。');
        if (this.outside) return reply('当前仅对话。要修复旧版工作权限，请先在电脑端将目录加入项目。');
        if (arg) return reply('此指令只检查当前会话，不接受编号或路径。请直接发送 /修复续聊。');
        if (active) return reply('请等待当前任务结束后再修复。');
        const selected = this.selected;
        if (!selected || selected.fork) return reply('请先选中需要修复的已有会话。');
        if (!this.engine.repair) return reply('当前运行方式不支持检查桌面续聊。');
        this.repairing = true;
        try {
          if (!samePath(realpathSync.native(this.cwd), this.cwd)) throw new Error('workspace changed');
          const repaired = await this.engine.repair(this.cwd, selected.id);
          return reply(repaired ? '已修复旧版 QQ 临时权限。请回到桌面端重试，本会话将以只读权限打开。'
            : '当前会话可正常打开，没有修改权限。');
        } finally { this.repairing = false; }
      }
      case '/状态': case '/进度': case '/status': return reply(this.status(!!intent));
      case '/动态': case '/步骤': {
        if (arg && !/^#?\d{1,12}$/.test(arg)) return reply('用法 /动态 或 /动态 任务号');
        const id = arg ? Number(arg.replace(/^#/, '')) : undefined;
        if (active && (id === undefined || id === active.id)) {
          return reply(`#${active.id} · 最近步骤\n` + active.activity.join('\n'));
        }
        const job = intent ? this.latestJob() : this.store.job(this.scope, id);
        if (!job?.activity) return reply(intent?'当前会话还没有步骤记录。':'当前项目没有这项任务的步骤记录。');
        return reply(`#${job.id} · ${labels[job.state]} · 最近步骤\n` + job.activity);
      }
      case '/停止': case '/stop': {
        const n = this.queue.length;
        if (active && this.viaDesktop) {
          this.stop('已停止等待。Codex 桌面端的任务可能仍在执行，请在原会话核对。');
          return reply('已停止等待，未中断桌面端。请在 Codex 原会话中停止任务。');
        }
        this.stop();
        return reply(active ? `正在停止 #${active.id}，同时清空 ${n} 条排队任务。` : '当前没有任务。');
      }
      case '/补充': case '/steer':
        if (!arg) return reply('用法 /补充 先跑测试再修改');
        if (this.viaDesktop) return reply('桌面接续没有可补充的运行中任务。请等当前轮结束再发送。');
        if (!active?.steer || active.reason) return reply('目前没有可补充的运行中任务，或 Codex 还在启动。');
        await active.steer(arg);
        return reply(`补充要求已交给正在运行的 #${active.id}。`);
      case '/队列':
        return reply(this.queue.map((q, i) => `${i + 1}. ${trimTo(this.redact(q.text), 45)}`).join('\n') || '队列为空。');
      case '/清队列':
        this.queue.length = 0;
        return reply('已清空排队任务，当前任务不受影响。');
      case '/任务记录': case '/记录': case '/任务历史': {
        const rows = this.store.recent(this.scope);
        return reply(rows.map(j => `#${j.id} ${stamp(j.created)} ${labels[j.state]}`).join('\n') || '暂无任务。');
      }
      case '/结果': case '/result': {
        if (intent && !arg) return reply(await this.currentResult());
        if (arg && !/^#?\d{1,12}(?:\s+\d{1,5})?$/.test(arg)) return reply('用法 /结果 或 /结果 任务号 页码');
        const [id, page = 1] = arg ? arg.replace(/^#/, '').split(/\s+/).map(Number) : [];
        const job = this.store.job(this.scope, id);
        return reply(job ? this.formatResult(job, page) : '当前项目未找到这条已保存结果。');
      }
      case '/项目': case '/project':
        if (!arg) return reply(this.intro + '\n可用项目\n' + Object.keys(this.settings.projects).join('、') + '\n/项目 名称 可以切换。');
        if (active) return reply('任务运行时不能切换项目。');
        if (!Object.hasOwn(this.settings.projects, arg)) return reply('只能使用电脑端配置过的项目名，发 /项目 查看。');
        if (!samePath(this.cwd,this.settings.projects[arg])) this.rememberCurrent();
        this.setProject(arg);
        this.sessions.clear();
        return reply(this.status());
      case '/新建': case '/新对话': case '/new':
        if (active) return reply('任务运行时不能新建会话。');
        if (!this.outside || !arg) this.rememberCurrent();
        if (this.outside) {
          if (arg) return reply('当前项目仅对话。请先发 /项目 选择新会话所属的项目，本条任务未执行。');
          this.setProject(this.project);
        }
        this.clearDesktop();
        this.store.drop(this.threadKey);
        if (!arg) return reply(this.intro + '\n下条消息将创建新的 Codex 会话。旧会话保留。');
        break;
      case '/排队': case '/任务': case '/ask':
        if (!arg) return reply('请在指令后面写任务内容。');
        break;
      default:
        if (name.startsWith('/')) return reply('未知指令。发 /帮助 查看，或用 /任务 发送以斜杠开头的内容。');
    }
    const text = name.startsWith('/') ? arg : raw;
    if (!text) return reply('当前支持文字消息。');
    if (this.viaDesktop && (active || name === '/排队')) return reply('桌面接续不排队。本条未发送，请等上一轮完成后直接发消息。');
    if (active) {
      if (name !== '/排队') return reply(`#${active.id} 仍在运行。本条未执行。请用 /补充 内容 或 /排队 内容，也可发 /停止。`);
      if (active.reason || this.queue.length >= 3) return reply('正在停止或队列已满，未加入。');
      this.queue.push({ text, reply });
      return reply(`已经排在第 ${this.queue.length} 位。/停止 会连同队列一起取消。`);
    }
    await this.runTasks({ text, reply });
  }

  private async runTasks(next:Next) {
    this.sessions.endPreview();
    this.resultPage=undefined;
    await this.execute(next);
    while (!this.closed && this.queue.length) await this.execute(this.queue.shift()!);
  }

  private async execute({ text, reply, acknowledged }: Next) {
    const scope = this.scope;
    const target = this.selected;
    const id = this.store.begin(scope,target?.fork ? undefined : target?.id);
    const controller = new AbortController();
    const task: Current = { id, controller, stage: '正在启动 Codex', started: Date.now(), activity: ['0 秒 · 正在启动 Codex'] };
    this.active = task;
    const selected = this.selected;
    let desktop = this.viaDesktop;
    // A resume targets a known thread even before Codex has persisted the new turn.
    // A fork, in contrast, must not mark its source thread as running.
    if (selected && !selected.fork) task.threadId = selected.id;
    const chatOnly = !!this.outside;
    const saveThread = (thread: string) => {
      const current=this.selected;
      this.store.put(this.threadKey, {
        ...(current?.id===thread && !current.fork ? current : {bridgeSource:true,desktopSource:false}),
        id: thread, title: !selected?.fork && selected?.title ? selected.title : displayTitle(undefined, this.redact(text)),
      });
    };
    const timeout = setTimeout(() => this.stop(desktop ? '超过等待时限。请回到 Codex 原会话核对结果，桌面端仍可能在执行。'
      : '超过本机任务时限，已请求停止。请检查已执行的修改。'), this.settings.timeoutMs);
    // A switch summary already acknowledged a combined request.
    const ack = acknowledged ? undefined : setTimeout(() => {
      if (!task.reason) void reply(`#${id} 正在执行 · ${this.intro}\n可以问“现在进度怎么样”。`);
    }, 8000);
    // A queued message may already have two replies. Reserve the last slot for the result.
    const progress = setTimeout(() => {
      if (!task.reason) void reply(`#${id} 已运行 ${duration(Date.now() - task.started)} · ${task.stage}` +
        (task.progress ? '\n' + task.progress : '') + '\n可以问“现在进度怎么样”。');
    }, 90_000);
    let state: Exclude<Job['state'], 'running'> = 'completed';
    let result: string;
    let pendingId: string | undefined;
    try {
      if (desktop) {
        if (!selected || selected.fork || !this.engine.desktop?.available) throw new PublicError(unavailable);
        const row=await this.sessions.find(selected.id,true,this.cwd);
        if (selected.id!==this.desktopTarget && !row.desktopSource) throw new PublicError('会话来源发生变化，请重新切换。');
        if (!this.viaDesktop || this.closed) throw new PublicError('会话已改变，未发送。');
      } else if (chatOnly || selected && this.settings.localHistory && (selected.fromHistory || selected.fork || !selected.bridgeSource)) {
        // A selected history item may have been archived, moved, or removed
        // from the active account between the summary and the next message.
        if (!selected || !samePath((await this.sessions.find(selected.id,true,this.cwd)).cwd!,this.cwd)) {
          throw new PublicError('这条会话的项目已改变，请重新选择。');
        }
        if (this.closed || this.viaDesktop!==desktop || this.selected?.id!==selected.id) {
          throw new PublicError('接续方式或目标已变化，请核对当前会话。本条未发送。');
        }
      }
      if (!samePath(realpathSync.native(this.cwd), this.cwd)) throw new PublicError('项目目录已改变，请在电脑端检查目录。');
      const request: Task={
        cwd: this.cwd, text, sandbox: chatOnly ? 'read-only' : this.settings.sandbox, chatOnly,
        threadId: selected?.id, fork: selected?.fork, signal: controller.signal,
        onThread: thread => {
          task.threadId = pendingId = thread;
          this.store.bindJob(id,thread);
        },
        onProgress: (stage, kind) => {
          const text = trimTo(this.redact(stage).replace(/\s+/g, ' '), 200);
          if (!text) return;
          if (kind === 'comment' || (kind === undefined && text.length > 18)) {
            task.progress = text;
            task.stage = '正在处理';
          } else task.stage = text;
          const step = trimTo(text, 90);
          if (!task.activity.at(-1)?.endsWith(' · ' + step)) {
            task.activity.push(duration(Date.now() - task.started) + ' · ' + step);
            if (task.activity.length > 8) task.activity.shift();
          }
        },
        onSteer: steer => {
          if (pendingId) saveThread(pendingId);
          task.steer = steer;
        },
      };
      try {
        result = desktop ? await this.engine.desktop!.submit(request) : await this.engine.work(request);
      } catch (error) {
        // Only the exact pre-turn writer conflict guarantees no prior delivery.
        // A QQ-born chat may have since been opened and held by Codex Desktop.
        if (desktop || !this.automatic || !selected || selected.fork || selected.ordinary || pendingId ||
            !(error instanceof ActiveWriter) || controller.signal.aborted || this.queue.length) throw error;
        const row=await this.sessions.find(selected.id,true,this.cwd);
        if ((!row.bridgeSource && !row.desktopSource) || this.closed || controller.signal.aborted || this.queue.length) throw error;
        desktop=true;
        this.desktopTarget=selected.id;
        request.onProgress?.('原会话已在桌面打开，正在自动接续','step');
        result=await this.engine.desktop!.submit(request);
      }
      if (pendingId) saveThread(pendingId);
    } catch (e) {
      state = 'failed';
      result = problem(e, '项目访问或执行失败，请在电脑上运行环境检查。');
      if (!desktop && selected && !selected.fork && !pendingId && e instanceof ActiveWriter && this.settings.localHistory) {
        result = '原会话由其他 Codex 客户端持有，本条消息未提交。\n' + this.offerDesktop() +
          '\n接续成功后，请重新发送上一条消息。';
      }
      if (!task.reason) console.error(`任务 #${id} 未完成。${result}`);
    } finally {
      task.threadId = undefined;
      clearTimeout(ack);
      clearTimeout(progress);
      clearTimeout(timeout);
    }
    if (task.reason) { result = task.reason; state = 'cancelled'; }
    if (state !== 'completed' && this.queue.length) {
      result += '\n先前任务未成功，已取消其余排队任务。';
      this.queue.length = 0;
    }
    this.store.finish(id, state, trimTo(this.redact(result), 60_000), task.activity.join('\n'));
    const summary = this.formatResult(this.store.job(scope, id)!, 1);
    // Keep ownership while a slow QQ send is in flight, or the next request could overtake the queue.
    task.stage = '正在回传结果';
    task.steer = undefined;
    try { await reply(summary); }
    finally { this.active = undefined; }
  }
}
