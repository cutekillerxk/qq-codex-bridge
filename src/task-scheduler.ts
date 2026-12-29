import {duration,problem,trimTo,type Reply,type Task} from './core.ts';
import {type Job,type JobMeta,type Store} from './store.ts';
import {UncertainSubmission} from './desktop-link.ts';

export type Current = {
  id:number; started:number; stage:string; progress?:string; controller:AbortController;
  activity:string[]; threadId?:string; outputThread?:string; desktop:boolean; accepting:boolean;
  steer?:(text:string)=>Promise<void>; reason?:string; meta:JobMeta;
  qqOrigins?:Parameters<NonNullable<Task['onQQOrigin']>>[];
};
export type Next = {text:string; reply:Reply; acknowledged?:boolean};
type Route = {scope:string; thread?:string; revision:number; desktop:boolean; intro:string};
type Actions = {
  target:()=>Route;
  perform:(task:Current,text:string)=>Promise<string>;
  redact:(text:string)=>string;
  format:(job:Job)=>string;
  onQQOrigin?:Task['onQQOrigin'];
};
const states={running:'运行中',interrupted:'意外中断',completed:'完成',cancelled:'已请求停止',failed:'失败'};
const outcomes={withdrawn:'已撤回',stopped:'已确认中止',waitingEnded:'已停止等待，桌面结果待核对',unknown:'结果待核对'};
export function jobLabel(j:Pick<Job,'state'|'outcome'>) {
  return j.outcome ? outcomes[j.outcome] : states[j.state];
}

export class TaskScheduler {
  private store:Store;
  private actions:Actions;
  private timeoutMs:number;
  private jobs:Next[]=[];
  active?:Current;
  issue?:string;
  constructor(store:Store,timeoutMs:number,actions:Actions) {
    this.store=store;
    this.timeoutMs=timeoutMs;
    this.actions=actions;
  }
  get queue():readonly Next[] {return this.jobs;}
  clear() {this.jobs.length=0;}
  enqueue(next:Next) {
    const current=this.active;
    if (!current?.accepting || current.reason || current.desktop || this.jobs.length>=3) return false;
    this.jobs.push(next);
    return true;
  }
  stop(reason='已请求停止，已经执行的变更不会回滚。') {
    this.clear();
    const task=this.active;
    if (task?.accepting && !task.reason) {
      task.accepting=false;
      task.reason=reason;
      task.controller.abort();
    }
  }

  private async execute(task:Current,next:Next,intro:string) {
    const {reply,text,acknowledged}=next;
    const timeout=setTimeout(()=>this.stop(task.desktop
      ? '超过等待时限。请回到 Codex 原会话核对结果，桌面端仍可能在执行。'
      : '超过本机任务时限，已请求停止。请检查已执行的修改。'),this.timeoutMs);
    const hint='\n可以问“现在进度怎么样”。长任务等不到回复时说“查看结果”。';
    const ack=acknowledged?undefined:setTimeout(()=>{
      if (!task.reason) void reply('#'+task.id+' 正在执行 · '+(task.desktop?this.actions.target().intro:intro)+hint).catch(()=>{});
    },8000);
    const progress=setTimeout(()=>{
      if (!task.reason) void reply('#'+task.id+' 已运行 '+duration(Date.now()-task.started)+' · '+task.stage+
        (task.progress?'\n'+task.progress:'')+hint).catch(()=>{});
    },90_000);
    let state:Exclude<Job['state'],'running'>='completed';
    let result:string;
    try {result=await this.actions.perform(task,text);}
    catch(error) {
      state='failed';
      if (error instanceof UncertainSubmission) task.meta.outcome='unknown';
      result=problem(error,'项目访问或执行失败，请在电脑上运行环境检查。');
    } finally {
      // Shut the queue before any persistence or network operation can suspend.
      task.accepting=false;
      task.steer=undefined;
      task.threadId=undefined;
      clearTimeout(ack);
      clearTimeout(progress);
      clearTimeout(timeout);
    }
    if (task.reason) {
      state='cancelled';
      if (task.meta.outcome==='withdrawn') result='消息已撤回，桌面端尚未接收。';
      else {
        if (task.desktop) task.meta.outcome='waitingEnded';
        result=task.reason;
      }
      if (task.meta.recovery) result+='\n'+task.meta.recovery;
    }
    if ((state!=='completed' || task.meta.recovery) && this.jobs.length) {
      this.clear();
      result+=task.meta.recovery?'\n续聊权限待核对，已取消其余排队任务。':'\n先前任务未成功，已取消其余排队任务。';
    }
    return {state,result};
  }

  // Hold the slot until the final send has returned, including while processing
  // an error. No exception is allowed to leave an active job or replay a turn.
  async run(first:Next) {
    if (this.active) return first.reply('正在处理上一项任务，本条未执行。');
    let next:Next|undefined=first;
    try {
      while (next) {
        const {reply}=next;
        const route=this.actions.target();
        let id:number;
        try {id=this.store.begin(route.scope,route.thread);}
        catch {
          this.issue='无法创建本机任务记录，已暂停本次提交。请检查磁盘空间和数据目录。';
          return await reply(this.issue);
        }
        const task:Current={id,started:Date.now(),controller:new AbortController(),
          stage:'正在启动 Codex',activity:['0 秒 · 正在启动 Codex'],accepting:true,
          desktop:route.desktop,threadId:route.thread,meta:{delivery:reply.delivery?'pending':'local'}};
        this.active=task;
        this.issue=undefined;
        const {state,result}=await this.execute(task,next,route.intro);
        let saved=false;
        let summary:string;
        try {
          this.store.finish(id,state,trimTo(this.actions.redact(result),60_000),task.activity.join('\n'),task.meta);
          saved=true;
          const record=this.store.job(route.scope,id);
          if (!record) throw Error('missing result');
          summary=this.actions.format(record);
        } catch {
          this.clear();
          this.issue='#'+id+(saved?' 任务已结束，结果已保存但暂时无法显示。':' 任务已结束，结果未能保存。')+
            '请先核对原会话，不要重复提交。';
          if (!saved) {
            try {this.store.abandon(id,this.issue);} catch { /* Recovered at startup if storage stays offline. */ }
          }
          return await reply(this.issue);
        }
        task.stage='正在回传结果';
        let rejected=false;
        try {await reply(summary);} catch {rejected=true;}
        if (reply.delivery) {
          const delivery=rejected?'failed':reply.delivery();
          // The watcher is held by "active" until this decision is made.
          // An expired response was never posted. Its completed desktop turn
          // can still be pushed. Never resend an uncertain or rejected POST.
          if (state==='completed' && delivery!=='expired') {
            for (const origin of task.qqOrigins??[]) this.actions.onQQOrigin?.(...origin);
          }
          try {this.store.receipt(id,delivery);}
          catch {
            this.issue='#'+id+' 结果已保存，回传状态无法记录。已取消排队，请核对原会话。';
            return;
          }
        }
        if (rejected || state!=='completed' || !this.jobs.length) return;
        const latest=this.actions.target();
        if (latest.scope!==route.scope || latest.revision!==route.revision || latest.desktop ||
            latest.thread!==(task.outputThread ?? route.thread)) {
          this.clear();
          this.issue='会话或权限已变化，其余排队任务未执行。请重新核对目标。';
          return;
        }
        next=this.jobs.shift();
      }
    } finally {
      this.clear();
      this.active=undefined;
    }
  }
}
