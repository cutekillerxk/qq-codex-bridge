import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { appDir } from './config.ts';
import { PublicError, problem, type DesktopLink, type Task } from './core.ts';
import { dialogue, type StoredTurn } from './history.ts';
import { childEnv, samePath } from './rpc.ts';

export const unavailable = '桌面通道不可用。请检查本机 Codex 桌面端、登录和 CLI 版本，在工作台「Codex」页点「重新连接」。';
const uncertain = '暂时无法确认这条消息是否执行，未自动重发。请先发 /详情 或查看桌面原会话。';
export class UncertainSubmission extends PublicError {}
const busy = '原会话正在运行或已有待处理消息。本条未提交，等桌面任务结束后再发。';
const different = '会话或目录与选择不符，已停止。请重新搜索并切换。';
const invalid = '只支持已有的本地原会话。请先用 /切换 选择会话。';
const idPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
// Only the native parent supplies the name at process launch. Never resolve
// it through PATH, the WebView, a project file or a user-provided directory.
export function workbenchProgram(args:readonly string[]) {
  const name=args[0]==='--workbench-host' ? args[1] : 'QQ Codex.exe';
  if (!name || !/^[^ .\\/:*?"<>|\x00-\x1f][^\\/:*?"<>|\x00-\x1f]*\.exe$/i.test(name)) return '';
  return join(appDir,name);
}
export const desktopProgram = workbenchProgram(process.argv.slice(2));
function usableHost() {
  try { return process.platform==='win32' && !!desktopProgram && lstatSync(desktopProgram).isFile(); }
  catch { return false; }
}

type Method = 'thread/list' | 'thread/read' | 'thread/turns/list' | 'thread/queue/list' | 'thread/queue/add' | 'thread/queue/delete';
export type DesktopRequest = (method: Method, params: object) => Promise<unknown>;
export type DesktopHost = (mode: 'start'|'status'|'open', id?: string) => Promise<boolean>;
type Meta = { id: string; cwd: string; ephemeral?: boolean; parentThreadId?: string; attachedToThreadId?: string;
  canAcceptDirectInput?: boolean | null; status?: {type: string} };
type Turn = StoredTurn & { id: string; completedAt?: number | null };
type Input = {type: string; text: string};
type Submission = {id: string; clientUserMessageId: string; input?: Input[]};
type Options = { pollMs?: number; pickupMs?: number; wakeMs?: number; wake?: () => Promise<void> };

function requireId(id?: string): asserts id is string {
  if (!id || !idPattern.test(id) || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(id)) throw new PublicError(invalid);
}

// This is the workbench's own small host command. The only allowed data is a UUID.
// The desktop package handles its own protocol and remains the sole thread writer.
const windowsHost: DesktopHost = async (mode, id) => {
  if (mode === 'open') requireId(id);
  if (!usableHost()) throw new PublicError(unavailable);
  return new Promise<boolean>((resolve, reject) => {
    execFile(desktopProgram, ['--desktop-host', mode === 'open' ? id! : mode],
      {windowsHide:true, shell:false, timeout:12_000, cwd:appDir, env:childEnv()}, error => {
        if (!error) resolve(true);
        else if (error.code === 10 && mode === 'status') resolve(false);
        else reject(new PublicError('无法启动 Codex 桌面端，请检查本机的 Windows 应用安装和登录状态。'));
      });
  });
};

async function thread(request: DesktopRequest, id: string, cwd: string) {
  const row = (await request('thread/read',{threadId:id,includeTurns:false}) as {thread?: Meta})?.thread;
  if (!row || row.id !== id || !row.cwd || !samePath(row.cwd,cwd) || row.ephemeral || row.parentThreadId ||
      row.attachedToThreadId || row.canAcceptDirectInput === false) throw new PublicError(different);
  return row;
}
async function turns(request: DesktopRequest, id: string, full: boolean) {
  const response = await request('thread/turns/list',{threadId:id,sortDirection:'desc',limit:full?4:1,
    itemsView:full?'full':'notLoaded'}) as {data?: Turn[]};
  if (!Array.isArray(response?.data) || !response.data.length || response.data.some(t=>!t.id)) throw new PublicError(invalid);
  return response.data;
}
async function pending(request: DesktopRequest, id: string) {
  const response = await request('thread/queue/list',{threadId:id,limit:20}) as {data?: Submission[]};
  if (!Array.isArray(response?.data)) throw new PublicError(unavailable);
  return response.data;
}
async function preflight(request: DesktopRequest, id: string, cwd: string) {
  requireId(id);
  const row = await thread(request,id,cwd);
  const [last] = await turns(request,id,false);
  if (row.status?.type === 'active' || last.status === 'inProgress' || (await pending(request,id)).length) {
    throw new PublicError(busy);
  }
  if (last.status !== 'completed') {
    throw new PublicError('桌面上一轮仍在生成、已中止或未完成，本条未提交。请先在原会话核对进度。');
  }
  return last.id;
}

function mine(q: Submission | undefined, client: string, text: string): q is Submission {
  return !!q && typeof q.id === 'string' && !!q.id && q.clientUserMessageId===client &&
    q.input?.length===1 && q.input[0].type==='text' && q.input[0].text===text;
}

// Only retract an unclaimed entry with our own UUID, queue receipt and body.
// Never stop a turn or touch any other client's pending work.
async function withdraw(request: DesktopRequest, threadId: string, client: string, text: string, receipt?: string) {
  try {
    const row = (await pending(request,threadId)).find(q=>mine(q,client,text) && (!receipt || q.id===receipt));
    if (!row) return false;
    const result = await request('thread/queue/delete',{threadId,queuedSubmissionId:row.id}) as {deleted?:boolean};
    return result?.deleted === true;
  } catch { return false; }
}

/** Use the shared Codex queue without resuming a desktop-owned writer. A new
 * userMessage.clientId is the correlation key. Never trust "last answer", text
 * similarity, or a timestamp alone. Retriable reads are separate from the write. */
export async function deliverDesktop(request: DesktopRequest, task: Task, options: Options = {}) {
  const {threadId:id,cwd,signal,text} = task;
  requireId(id);
  if (task.fork) throw new PublicError(invalid);
  if (signal.aborted) throw new PublicError('发送已取消。');
  task.onProgress?.('正在核对桌面原会话','step');
  const previous = await preflight(request,id,cwd);
  if (task.expectedLastTurn!==undefined && previous!==task.expectedLastTurn) {
    throw new PublicError('桌面端刚有新进展，本条未提交。请先说“查看结果”，确认后再发。');
  }
  if (signal.aborted) throw new PublicError('发送已取消。');
  const client = randomUUID();
  task.onQQOrigin?.(id,'client',client);
  let receipt: string | undefined, matched: string | undefined;
  const poll = options.pollMs ?? 850, pickup = options.pickupMs ?? 36_000;
  try {
    // Do not automatically retry this call, even if the transport fails.
    const result = await request('thread/queue/add',{threadId:id,clientUserMessageId:client,
      input:[{type:'text',text,text_elements:[]}]}) as {queuedSubmission?:Submission};
    if (!mine(result?.queuedSubmission,client,text)) throw new UncertainSubmission(uncertain);
    receipt = result.queuedSubmission.id;
    task.onThread?.(id);
    task.onProgress?.('消息已排入队列，等待桌面端接收','step');
    const start=Date.now();
    let errors=0, awakened=false;
    while (!signal.aborted) {
      let latest: Turn[];
      try {
        await thread(request,id,cwd);
        latest = await turns(request,id,true);
        errors=0;
      } catch (error) {
        if ((error instanceof PublicError && [different,invalid].includes(error.message)) || ++errors>2) throw new UncertainSubmission(uncertain);
        await delay(poll,undefined,{signal}).catch(()=>{});
        continue;
      }
      const mineTurns=latest.filter(t=>t.id!==previous && t.items?.some(i=>i.type==='userMessage' && i.clientId===client));
      if (mineTurns.length>1) throw new UncertainSubmission(uncertain);
      const found=mineTurns[0];
      if (found) {
        const inputs=found.items?.filter(i=>i.type==='userMessage');
        if (inputs?.length!==1 || inputs[0].content?.length!==1 || inputs[0].content[0].type!=='text' ||
            inputs[0].content[0].text!==text) throw new UncertainSubmission(uncertain);
        if (matched && matched!==found.id) throw new UncertainSubmission(uncertain);
        if (!matched) {
          task.onQQOrigin?.(id,'turn',found.id);
          task.onProgress?.('桌面端正在处理本轮消息','step');
        }
        matched=found.id;
        if (found.status==='completed') {
          const answer=dialogue(found).assistant;
          if (!answer) throw new PublicError('桌面端已完成，未取得最终文字。请发 /详情 查看，不要重复提交。');
          return answer;
        }
        // While another app owns an unfinished turn, the file-based reader can
        // report "interrupted" without a completion timestamp. Keep observing.
        if (found.status==='failed' || found.status==='interrupted' && found.completedAt!=null) {
          throw new PublicError('桌面端的本轮任务没有完成。请回到原会话检查。');
        }
      } else if (matched) throw new UncertainSubmission(uncertain);
      const elapsed=Date.now()-start;
      if (!matched && elapsed>=pickup) break;
      // A running desktop can often process the queue in the background.
      // Only bring its window forward for a verified, still-unclaimed message.
      if (!matched && !awakened && options.wake && elapsed>=(options.wakeMs ?? 5_000)) {
        awakened=true;
        if ((await pending(request,id)).some(q=>q.id===receipt && mine(q,client,text)) && !signal.aborted) {
          task.onProgress?.('正在唤起桌面原会话','step');
          await options.wake();
        }
      }
      await delay(poll*(elapsed>90_000?5:elapsed>18_000?2:1),undefined,{signal}).catch(()=>{});
    }
  } catch (error) {
    if (matched && error instanceof PublicError) throw error;
    // Once the write was attempted a lost acknowledgement cannot be treated as
    // definite non-delivery. Probe our exact UUID but never post a second time.
  }
  if (!matched && await withdraw(request,id,client,text,receipt)) {
    task.onStopConfirmed?.('withdrawn');
    throw new PublicError('已撤回这条尚未被桌面端接收的消息。请确认桌面端已登录并可继续该会话。');
  }
  if (signal.aborted) throw new PublicError('已停止等待，桌面端仍可能继续执行。');
  throw new UncertainSubmission(uncertain);
}

export class NativeDesktopLink implements DesktopLink {
  readonly available: boolean;
  state: NonNullable<DesktopLink['state']>='offline';
  issue?: string;
  private inFlight?: Promise<void>;
  private rpc: DesktopRequest;
  private host: DesktopHost;
  private notify: () => void;
  private closed=false;
  private watch?: NodeJS.Timeout;

  constructor(request:DesktopRequest, notify:()=>void, host:DesktopHost=windowsHost) {
    this.rpc=request; this.notify=notify; this.host=host;
    this.available=host!==windowsHost || usableHost();
  }
  private set(state:NonNullable<DesktopLink['state']>, issue?:string) {
    if (this.closed) return;
    const changed = state!==this.state || issue!==this.issue;
    this.state=state;
    this.issue=issue;
    if (changed) this.notify();
  }
  close() {
    this.closed=true;
    clearInterval(this.watch);
  }
  private async verify() {
    if (this.state!=='ready' || this.closed) return;
    try {
      if (!await this.host('status') && this.state==='ready') this.set('offline','桌面端已关闭，下次接续时将自动重连。');
    } catch { this.set('error',unavailable); }
  }
  async connect(force=false) {
    if (this.closed || !this.available) throw new PublicError(unavailable);
    if (this.inFlight) return this.inFlight;
    const run=async()=>{
      try {
        if (!force && this.state==='ready' && await this.host('status')) return;
        this.set('connecting');
        if (!await this.host('start')) throw new PublicError(unavailable);
        if (this.closed) throw new PublicError(unavailable);
        const result = await this.rpc('thread/list',{limit:1,currentAccountOnly:true,archived:false,
          useStateDbOnly:true,modelProviders:[]}) as {data?:Meta[]};
        if (!Array.isArray(result?.data)) throw new PublicError(unavailable);
        // This probe establishes reachability only. Never inspect the latest
        // unrelated conversation's queue; preflight only the selected target.
        if (this.closed) throw new PublicError(unavailable);
        this.set('ready');
        this.watch ??= setInterval(()=>{ void this.verify(); },30_000).unref();
      } catch (error) {
        this.set('error',problem(error,unavailable));
        throw new PublicError(this.issue||unavailable);
      }
    };
    this.inFlight=run();
    try {await this.inFlight;} finally {this.inFlight=undefined;}
  }
  private async open(id:string) {
    requireId(id);
    if(this.closed || !await this.host('open',id)) throw new PublicError(unavailable);
  }
  async check(id:string,cwd:string) {
    requireId(id);
    await this.connect();
    await preflight(this.rpc,id,cwd);
  }
  async submit(task:Task) {
    const id=task.threadId;
    requireId(id);
    if (task.fork || task.signal.aborted) throw new PublicError(invalid);
    await this.connect();
    try {return await deliverDesktop(this.rpc,task,{wake:()=>this.open(id)});}
    finally {if(!this.closed)this.notify();}
  }
}
