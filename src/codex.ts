import { rmdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { clean, PublicError, trimTo, type Engine, type ReplyTurn, type Sandbox, type Settings, type Task, type ThreadInfo } from './core.ts';
import { ActiveWriter, findCodex, InvalidParams, MissingBridgeProfile, Rpc, samePath, type Transport } from './rpc.ts';
import { workspaceProfile, type WorkspaceProfile } from './permissions.ts';
import { sampleDir } from './config.ts';
import { dialogue, displayTitle, listSize, type StoredTurn } from './history.ts';
import type { Conversation } from './core.ts';
import { NativeDesktopLink } from './desktop-link.ts';

type Thread = { id: string; cwd: string; name?: string; preview?: string; status?: { type: string }; source?: unknown; originator?: string;
  updatedAt: number; createdAt?: number; model?: string; environments?: unknown[]; ephemeral?: boolean;
  parentThreadId?: string; attachedToThreadId?: string; forkedFromId?:string|null };
type Item = { type: string; text?: string; phase?: string | null; status?: string; exitCode?: number;
  changes?: { path: string; kind?: { type: string } }[] };
type Turn = { id: string; status: string; items?: Item[] };
type Context = {
  thread: Thread;
  cwd: string;
  model: string;
  approvalPolicy: string;
  sandbox: { type: string; networkAccess: boolean; writableRoots?: string[]; excludeTmpdirEnvVar?: boolean; excludeSlashTmp?: boolean };
  runtimeWorkspaceRoots?: string[];
  instructionSources?: string[];
  activePermissionProfile?: { id: string; extends?: string };
};
type Config = Parameters<WorkspaceProfile['check']>[0] & {
  features?: Record<string, boolean>;
  mcp_servers?: Record<string, { enabled?: boolean }>;
  windows?: { sandbox?: string };
  web_search?: string;
  project_doc_max_bytes?: number;
};

const disabled = ['apps', 'hooks', 'plugins', 'computer_use', 'browser_use', 'multi_agent', 'multi_agent_v2',
  'shell_snapshot', 'memories', 'image_generation', 'remote_plugin', 'goals'];
const restrictedFeatures = ['shell_tool', 'unified_exec', 'view_image'];
const ownerInstructions = '用户通过 QQ 私聊操作此项目。用简洁中文回复，先交代进度或结果。仅操作当前工作区。不得展示密钥、凭据或个人信息。不要发送对外消息、推送、发布、烧录或修改系统设置。需要额外权限时说明原因并停下。';

function input(text: string) { return [{ type: 'text', text, text_elements: [] }]; }
function cancelled() { return new PublicError('任务已停止。已执行的修改不会自动撤销。'); }
export async function removeEmptyTempDir(cwd: string) {
  // Windows can keep the working directory open briefly after the child receives EOF.
  for (const backoff of [0, 75, 150, 300, 600, 1200, 1500]) {
    if (backoff) await delay(backoff);
    try { await rmdir(cwd); return; }
    catch (e) {
      if (!['EBUSY', 'EACCES', 'EPERM'].includes((e as NodeJS.ErrnoException).code ?? '')) return;
    }
  }
}
function finalMessage(items: Item[]) {
  const valid = items.filter(it => it.type === 'agentMessage' && (!it.phase || it.phase === 'final_answer'));
  return valid.at(-1)?.text?.trim();
}

export function verifyContext(c: Context, cwd: string, mode: Sandbox, isolated: boolean, profile?: WorkspaceProfile, chatOnly = false) {
  const roots = c.runtimeWorkspaceRoots;
  const validRoots = isolated || chatOnly ? (roots?.length === 0 || chatOnly && roots?.length === 1 && samePath(roots[0], cwd)) &&
    c.thread.environments?.length === 0 && (!isolated || c.thread.ephemeral === true) && c.instructionSources?.length === 0
    : roots?.length === 1 && samePath(roots[0], cwd);
  const s = c.sandbox;
  const safeMode = mode === 'read-only' ? s?.type === 'readOnly' :
    s?.type === 'workspaceWrite' && s.writableRoots?.every(p => samePath(p, cwd)) &&
    s.excludeTmpdirEnvVar && s.excludeSlashTmp;
  if (!c.thread.id || !samePath(c.cwd, cwd) || !samePath(c.thread.cwd, cwd) || c.approvalPolicy !== 'never' ||
      !safeMode || s.networkAccess !== false || !validRoots ||
      (profile && (c.activePermissionProfile?.id !== profile.id || c.activePermissionProfile.extends !== profile.base))) {
    throw new PublicError('会话的目录或权限与本机配置不符，已拒绝执行。请运行环境检查。');
  }
}

const stageNames: Record<string, string> = {
  commandExecution: '正在运行本地命令', fileChange: '正在修改工作区文件',
  plan: '正在制定计划', agentMessage: '正在整理回复', reasoning: '正在分析',
  contextCompaction: '正在整理上下文', userMessage: '已收到指令',
};

function completedStep(item: Item, cwd: string) {
  if (!item.status || item.status === 'inProgress') return;
  const outcome = item.status === 'completed' ? '完成' : item.status === 'declined' ? '被拒绝' : '未完成';
  if (item.type === 'commandExecution') {
    return '本地命令' + outcome + (Number.isInteger(item.exitCode) ? '（退出码 ' + item.exitCode + '）' : '');
  }
  if (item.type !== 'fileChange') return;
  const changes = item.changes ?? [];
  const names: string[] = [];
  for (const change of changes.slice(0, 3)) {
    if (typeof change.path !== 'string') continue;
    const path = relative(cwd, resolve(cwd, change.path));
    if (!path || isAbsolute(path) || path === '..' || path.startsWith('..' + sep) ||
        /(?:^|[\\/])\.|\.(?:pem|key|pfx|p12)$/i.test(path)) continue;
    const action = change.kind?.type === 'add' ? '新增' : change.kind?.type === 'delete' ? '删除' : '更新';
    names.push(action + ' ' + path.replaceAll('\\', '/'));
  }
  return '文件补丁' + outcome + (names.length ? ' · ' + names.join('、') : '') + (changes.length > 3 ? ' 等' : '');
}

/** Listen before sending turn/start. A fast transport can emit events before the response. */
export function runTurn(rpc: Transport, threadId: string, task: Task, isolated = false, profile?: WorkspaceProfile): Promise<string> {
  const { signal } = task;
  if (signal.aborted) return Promise.reject(cancelled());
  return new Promise((resolve, reject) => {
    let turnId: string | undefined;
    let answer = '';
    let done = false;
    let stopTimer: NodeJS.Timeout | undefined;
    const buffered: [string, Record<string, unknown>][] = [];
    const finish = (value: string | Error) => {
      if (done) return;
      done = true;
      clearTimeout(stopTimer);
      signal.removeEventListener('abort', stop);
      rpc.onBroken = undefined;
      rpc.onEvent = undefined;
      if (value instanceof Error) reject(value);
      else resolve(value);
    };
    const stop = () => {
      if (done) return;
      if (!turnId) return finish(cancelled());
      stopTimer = setTimeout(() => finish(cancelled()), 4500);
      void rpc.request('turn/interrupt', { threadId, turnId }, 4000).catch(() => finish(cancelled()));
    };
    signal.addEventListener('abort', stop, { once: true });
    rpc.onBroken = finish;
    const receive = (name: string, p: Record<string, unknown>) => {
      if (done) return;
      if (name === 'bridge/declined') {
        task.onProgress?.('已拒绝额外权限请求');
        return;
      }
      if (p.threadId !== threadId) return;
      if (!turnId) {
        if (buffered.length < 256) buffered.push([name, p]);
        return;
      }
      const turn = p.turn as Turn | undefined;
      if ((p.turnId ?? turn?.id) !== turnId) return;
      const item = p.item as Item | undefined;
      if (name === 'item/started' && item) {
        if ((isolated || task.chatOnly) && !['userMessage', 'agentMessage', 'reasoning', 'contextCompaction', 'plan'].includes(item.type)) {
          finish(new PublicError('纯文字会话尝试使用额外能力，已停止。'));
          return;
        }
        const stage = stageNames[item.type];
        if (stage) task.onProgress?.(stage, 'step');
      }
      if (name === 'item/completed' && item && !isolated) {
        const step = completedStep(item, task.cwd);
        if (step) task.onProgress?.(step, 'step');
      }
      if (name === 'item/completed' && item?.type === 'agentMessage') {
        if (item.phase === 'commentary' && item.text) task.onProgress?.(trimTo(clean(item.text), 200), 'comment');
        const final = finalMessage([item]);
        if (final) answer = final;
      }
      if (name === 'turn/completed' && turn) {
        if (turn.status === 'interrupted') task.onStopConfirmed?.('stopped');
        if (signal.aborted || turn.status === 'interrupted') return finish(cancelled());
        if (turn.status !== 'completed') return finish(new PublicError('本轮 Codex 未完成，请检查 CLI 的登录、额度、模型及网络状态。'));
        const result = finalMessage(turn.items ?? []) || answer;
        finish(result || new PublicError('Codex 没有返回最终文字，请检查会话。'));
      }
    };
    rpc.onEvent = receive;
    const sandboxPolicy = task.sandbox === 'workspace-write'
      ? { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true }
      : { type: 'readOnly', networkAccess: false };
    void rpc.request<{ turn: Turn }>('turn/start', {
      threadId, input: input(task.text), approvalPolicy: 'never',
      ...(profile ? { permissions: profile.id } : { sandboxPolicy }),
      ...(isolated ? { environments: [], effort: 'low' } : task.chatOnly ? { environments: [] } : {}),
    }).then(({ turn }) => {
      if (done) return;
      if (!turn?.id) return finish(new PublicError('Codex 未返回任务编号。'));
      turnId = turn.id;
      task.onQQOrigin?.(threadId,'turn',turnId);
      task.onSteer?.(async text => {
        if (done || signal.aborted) throw new PublicError('当前任务已结束。');
        await rpc.request('turn/steer', { threadId, expectedTurnId: turnId, input: input(text) });
      });
      for (const [method, params] of buffered) receive(method, params);
      buffered.length = 0;
      if (turn.status && turn.status !== 'inProgress') receive('turn/completed', { threadId, turn });
    }).catch(finish);
  });
}

const desktopNote = '本轮任务已执行，桌面续聊权限未能保存。不要重复提交任务。可在桌面端手动选择只读权限，或在 QQ 私聊发 /修复续聊。';

/** Named QQ permissions exist only in this child. Save a built-in profile for the next client.
 * A settings update is durable without adding a turn or rewriting the transcript. */
export async function saveDesktopAccess(rpc: Transport, threadId: string, restoreCwd?: string) {
  await rpc.request('thread/settings/update', {
    threadId, permissions: ':read-only', approvalPolicy: 'never',
    ...(restoreCwd ? { cwd: restoreCwd } : {}),
  }, 6000);
}

function recoveryFailure(task:Task,failure:unknown):never {
  const note='桌面续聊权限也未能保存。请先核对原会话，再发 /修复续聊，不要重复提交任务。';
  task.onRecoveryIssue?.(note);
  const original=failure instanceof PublicError?failure.message:'本轮 Codex 未完成。';
  throw new PublicError(original+'\n'+note);
}

export async function runWorkspaceTurn(rpc: Transport, threadId: string, task: Task, profile?: WorkspaceProfile) {
  let result: string|undefined;
  let failure: unknown;
  try {
    // The temporary profile is already installed by this point. A failed
    // database bind must still restore it, without starting a model turn.
    if (!task.signal.aborted) {
      try { task.onThread?.(threadId); }
      catch { throw new PublicError('无法记录目标会话，任务未提交。请检查本机数据目录和磁盘空间。'); }
    }
    result = await runTurn(rpc, threadId, task, false, profile);
  }
  catch (error) { failure=error; }
  try { await saveDesktopAccess(rpc, threadId, task.chatOnly ? task.cwd : undefined); }
  catch {
    if (result===undefined) recoveryFailure(task,failure);
    task.onRecoveryIssue?.(desktopNote);
    return result+'\n\n'+desktopNote;
  }
  if (result===undefined) throw failure;
  return result;
}

export class Codex implements Engine {
  desktop?: NativeDesktopLink;
  private settings: Pick<Settings, 'codexBin' | 'model'>;
  private mcpNames = new Map<string, Set<string>>();

  private readonly roots?:string[];
  private readonly parents = new Map<string,string|null>();
  constructor(settings: Pick<Settings, 'codexBin' | 'model'> & Partial<Pick<Settings,'projects'|'historyScope'>> = {}) {
    this.settings = settings;
    if (settings.historyScope==='projects') this.roots=Object.values(settings.projects??{});
  }

  private async connect(cwd: string, isolated: boolean, signal?: AbortSignal, profile?: WorkspaceProfile) {
    const launch = findCodex(this.settings.codexBin);
    const blocked = isolated ? [...disabled, ...restrictedFeatures] : disabled;
    const key = isolated ? 'isolated' : cwd;
    const names = this.mcpNames.get(key) ?? new Set<string>();
    this.mcpNames.set(key, names);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) throw cancelled();
      const overrides = [
        ...blocked.map(k => 'features.' + k + '=false'),
        'web_search="disabled"', 'shell_environment_policy.inherit="core"',
        ...(profile?.args ?? []),
        ...(isolated ? ['project_doc_max_bytes=0'] : []),
        ...[...names].map(name => 'mcp_servers.' + name + '.enabled=false'),
      ];
      const rpc = new Rpc(launch, cwd, overrides);
      const abort = () => rpc.close();
      signal?.addEventListener('abort', abort, { once: true });
      try {
        const version = await rpc.initialize();
        const { config } = await rpc.request<{ config: Config }>('config/read', { cwd, includeLayers: false });
        // An empty mcp_servers table merges with user settings. Disable every configured name explicitly.
        const servers = Object.entries(config.mcp_servers ?? {}).filter(([, v]) => v.enabled !== false);
        if (servers.length) {
          for (const [name] of servers) {
            if (!/^[\w-]+$/.test(name)) throw new PublicError('存在无法可靠禁用的 MCP 名称，请检查本机配置。');
            names.add(name);
          }
          rpc.close();
          continue;
        }
        if (blocked.some(k => config.features?.[k] !== false) || config.web_search !== 'disabled' ||
            (profile && !profile.check(config)) || (isolated && config.project_doc_max_bytes !== 0)) {
          throw new PublicError('Codex 未应用全部隔离设置，已停止。');
        }
        if (!isolated && process.platform === 'win32' && !['elevated', 'unelevated'].includes(config.windows?.sandbox ?? '')) {
          throw new PublicError('请先在本机 Codex 中配置 Windows 沙箱。');
        }
        const account = await rpc.request<{ account: { type: string } | null; requiresOpenaiAuth: boolean }>('account/read', { refreshToken: false });
        if (!account.account && account.requiresOpenaiAuth) throw new PublicError('请先在电脑上运行 codex login 登录。');
        return { rpc, version, auth: account.account?.type ?? '自定义提供方' };
      } catch (e) { rpc.close(); throw e; }
      finally { signal?.removeEventListener('abort', abort); }
    }
    throw new PublicError('无法禁用外部 MCP 工具，已停止。');
  }

  private async checkThread(rpc: Transport, cwd: string, threadId: string) {
    const { thread } = await rpc.request<{ thread: Thread }>('thread/read', { threadId, includeTurns: false });
    if (thread.id !== threadId || !samePath(thread.cwd, cwd)) throw new PublicError('该会话不在当前项目中。');
    return thread;
  }

  async repair(cwd: string, threadId: string): Promise<boolean> {
    const { rpc } = await this.connect(cwd, false);
    try {
      const meta = await this.checkThread(rpc, cwd, threadId);
      const { data } = await rpc.request<{ data: Turn[] }>('thread/turns/list', { threadId, limit: 1, itemsView: 'notLoaded' });
      if (meta.status?.type === 'active' || data[0]?.status === 'inProgress') {
        throw new PublicError('请先等这个会话的任务结束，再修复桌面续聊。');
      }
      const params = { threadId, excludeTurns: true };
      try {
        await rpc.request('thread/resume', params);
        return false;
      } catch (e) { if (!(e instanceof MissingBridgeProfile)) throw e; }
      const c = await rpc.request<Context>('thread/resume', { ...params, cwd, approvalPolicy: 'never', permissions: ':read-only' });
      verifyContext(c, cwd, 'read-only', false);
      if (c.thread.id !== threadId || c.activePermissionProfile?.id !== ':read-only') {
        throw new PublicError('会话或权限校验失败，已停止修复。');
      }
      await saveDesktopAccess(rpc, threadId);
      return true;
    } finally { rpc.close(); }
  }

  private reader?: Promise<Rpc>;
  private keepReader = false;
  private catalog?: { at: number; rows: Promise<ThreadInfo[]>; pending: boolean };
  private filterById = true;

  keepHistoryOpen(notify?:()=>void) {
    this.keepReader = true;
    if (notify) this.desktop = new NativeDesktopLink(
      (method,params)=>this.indexRequest(r=>r.request(method,
        method==='thread/list' && this.roots ? {...params,cwd:this.roots[0]??[]} : params,12_000),
        method!=='thread/queue/add' && method!=='thread/queue/delete'),
      ()=>{this.catalog=undefined;notify();});
  }
  close() {
    this.desktop?.close();
    this.keepReader = false;
    void this.reader?.then(r => r.close(), () => {});
    this.reader = undefined;
    this.catalog = undefined;
    this.parents.clear();
  }
  private async indexRequest<T>(fn: (rpc: Transport) => Promise<T>, retryRead=true): Promise<T> {
    const start = () => this.connect(sampleDir, true).then(c => c.rpc);
    if (!this.keepReader) {
      const r = await start();
      try { return await fn(r); } finally { r.close(); }
    }
    // A broken idle reader is safe to replace once. A single rejected history
    // request must not terminate other previews sharing a healthy reader.
    for (let attempt = 0; ; attempt++) {
      const current = this.reader ??= start();
      let reader: Rpc;
      try { reader = await current; }
      catch (err) {
        if (this.reader === current) this.reader = undefined;
        throw err;
      }
      try { return await fn(reader); }
      catch (err) {
        if (!reader.disconnected) throw err;
        if (this.reader === current) this.reader = undefined;
        if (!retryRead || attempt || !this.keepReader) throw err;
      }
    }
  }

  // The local list index can omit forkedFromId even for genuine copies. Only
  // inspect metadata of authorized QQ rows, never use a matching title as proof.
  private async withLineage(rows:ThreadInfo[], rpc:Transport, exact:boolean) {
    const visible=rows.slice(0,listSize);
    await Promise.all(visible.map(async t=>{
      if (!t.bridgeSource || !t.cwd || (!exact && (t.forkedFromId || this.parents.has(t.id)))) return;
      if (exact) this.parents.delete(t.id);
      try {
        const meta=await this.checkThread(rpc,t.cwd,t.id);
        if (meta.originator==='qq_codex_bridge' && !meta.ephemeral && !meta.parentThreadId && !meta.attachedToThreadId &&
            (meta.forkedFromId===null || typeof meta.forkedFromId==='string' && meta.forkedFromId)) {
          this.parents.set(t.id,meta.forkedFromId || null);
          t.forkedFromId=meta.forkedFromId;
        }
      } catch {
        // A disappearing row must not block the list or authorize a jump.
        if (exact) t.forkedFromId=undefined;
      }
    }));
    for (const row of rows) {
      if (!exact && row.forkedFromId===undefined) row.forkedFromId=this.parents.get(row.id);
      if (row.forkedFromId && !row.title.startsWith('副本 · ')) row.title='副本 · '+row.title;
    }
    return rows;
  }

  private async fetchLibrary(cwd?: string|string[], onlyId?: string) {
    if (Array.isArray(cwd) && !cwd.length) return [];
    const roots=typeof cwd==='string' ? [cwd] : cwd;
    return this.indexRequest(async rpc => {
      const rows = new Map<string, ThreadInfo>();
      // CLI releases differ in how they index the desktop source. Use both interactive
      // views and merge by thread ID. An empty provider list includes older providers.
      for (const sourceKinds of [undefined, ['cli', 'vscode', 'appServer', 'exec']]) {
        let cursor: string | undefined;
        const seen = new Set<string>();
        do {
          const params = {
            cwd:roots?.length===1?roots[0]:roots, limit: 100, sortKey: 'updated_at', archived: false, currentAccountOnly: true,
            modelProviders: [], sourceKinds, cursor, useStateDbOnly: true,
          };
          type Page = { data: Thread[]; nextCursor?: string };
          let res: Page;
          if (onlyId && this.filterById) {
            try { res = await rpc.request<Page>('thread/list',{...params,includedThreadIds:[onlyId]}); }
            catch (error) {
              // Old readers can reject this filter. Keep all visibility filters on retry.
              if (!(error instanceof InvalidParams)) throw error;
              this.filterById=false;
              res=await rpc.request<Page>('thread/list',params);
            }
          } else res = await rpc.request<Page>('thread/list',params);
          for (const t of res.data) {
            if (onlyId && t.id!==onlyId) continue;
            if (!t.id || !t.cwd || !isAbsolute(t.cwd) || t.ephemeral || t.parentThreadId || t.attachedToThreadId ||
                (roots && !roots.some(dir=>samePath(t.cwd,dir))) || rows.has(t.id)) continue;
            rows.set(t.id, {
              id:t.id, cwd:t.cwd, forkedFromId:t.forkedFromId || undefined,
              title:displayTitle(t.name,t.preview),
              // "vscode" is shared by the desktop, editor extensions and our own CLI.
              desktopSource: t.originator === 'Codex Desktop',
              bridgeSource: t.originator === 'qq_codex_bridge',
              preview: trimTo(clean(t.preview || ''), 460), created: (t.createdAt ?? 0) * 1000,
              active: t.status?.type === 'active', updated: t.updatedAt * 1000, model: t.model ?? undefined,
            });
          }
          if (onlyId && rows.has(onlyId)) return this.withLineage([rows.get(onlyId)!],rpc,true);
          cursor = res.nextCursor;
          if (!cursor || seen.has(cursor)) break;
          seen.add(cursor);
        } while (cursor);
      }
      return this.withLineage([...rows.values()].sort((a,b)=>b.updated-a.updated),rpc,!!onlyId);
    });
  }
  async list(cwd: string) { return this.fetchLibrary(cwd); }
  async library(_cwd: string, refresh = false, onlyId?: string) {
    // Never authorize a send from the list cache or a lookup begun for another caller.
    if (onlyId) return this.fetchLibrary(this.roots,onlyId);
    if (this.catalog && (this.catalog.pending || !refresh && Date.now()-this.catalog.at<20_000)) return this.catalog.rows;
    const cache: NonNullable<typeof this.catalog> = this.catalog = { at: Date.now(), rows: this.fetchLibrary(this.roots), pending:true };
    try { return await cache.rows; }
    catch (e) { if (cache === this.catalog) this.catalog = undefined; throw e; }
    finally { cache.pending=false; }
  }
  // The visible workbench can notice changes from the native app without
  // polling every conversation or requesting the selected conversation's body.
  async lastEdited(cwd: string, threadId: string) {
    return this.indexRequest(async rpc => {
      const meta=await this.checkThread(rpc,cwd,threadId);
      return Number.isSafeInteger(meta.updatedAt) ? meta.updatedAt*1000 : 0;
    });
  }

  // Only inspect the selected thread. Authorize before reading even the turn
  // headers. A stale index/page or an older CLI ignoring the ID must fail closed.
  async replyTurns(cwd:string, threadId:string, full=0):Promise<ReplyTurn[]> {
    const denied=()=>new PublicError('无法核对当前会话，请检查会话范围、项目和 Codex 登录。');
    if (!threadId || this.roots && !this.roots.some(root=>samePath(cwd,root))) throw denied();
    return this.indexRequest(async rpc=>{
      const {data:rows}=await rpc.request<{data:Thread[]}>('thread/list',{
        cwd,includedThreadIds:[threadId],limit:2,archived:false,currentAccountOnly:true,
        modelProviders:[],sourceKinds:['cli','vscode','appServer','exec'],useStateDbOnly:true,
      });
      const row=rows?.[0];
      if (rows?.length!==1 || row?.id!==threadId || !samePath(row.cwd,cwd) ||
          row.ephemeral || row.parentThreadId || row.attachedToThreadId) throw denied();
      if (full) {
        const meta=await this.checkThread(rpc,cwd,threadId);
        if (meta.ephemeral || meta.parentThreadId || meta.attachedToThreadId) throw denied();
      }
      const {data}=await rpc.request<{data:(StoredTurn & {id:string;completedAt?:number|null})[]}>(
        'thread/turns/list',{threadId,limit:full?Math.min(full,16):16,sortDirection:'desc',
          itemsView:full?'full':'notLoaded',deferImages:true});
      if (!Array.isArray(data) || data.some(t=>!t.id) || new Set(data.map(t=>t.id)).size!==data.length) throw denied();
      return data.map(t=>{
        const head={id:t.id,status:t.status,completedAt:t.completedAt};
        if (!full || t.status!=='completed') return head;
        const items=t.items??[];
        const clientIds=items.flatMap(i=>i.type==='userMessage' && i.clientId ? [i.clientId] : []);
        const final=items.filter(i=>i.type==='agentMessage' && i.phase==='final_answer');
        const last=items.at(-1);
        const visible=final.length?final:last?.type==='agentMessage' && !last.phase?[last]:[];
        return {...head,clientIds,answer:dialogue({...t,items:visible}).assistant};
      });
    });
  }
  async detail(cwd: string, threadId: string, cursor?: string): Promise<Conversation> {
    return this.indexRequest(async rpc => {
      const meta = await this.checkThread(rpc, cwd, threadId);
      const result = await rpc.request<{ data: StoredTurn[]; nextCursor?: string }>('thread/turns/list',
        { threadId, cursor, limit: 8, sortDirection: 'desc', itemsView: 'full' });
      return { turns: result.data.map(dialogue).filter(t => t.user || t.assistant),
        next: result.nextCursor ?? undefined,
        active: meta.status?.type === 'active' || (!cursor && result.data[0]?.status === 'inProgress') };
    });
  }

  async peek(cwd: string, threadId: string) {
    const { rpc } = await this.connect(cwd, false);
    try {
      await this.checkThread(rpc, cwd, threadId);
      const { data } = await rpc.request<{ data: Turn[] }>('thread/turns/list', { threadId, limit: 1, itemsView: 'full', sortDirection: 'desc' });
      const turn = data[0];
      if (!turn) return '尚无已保存的轮次。';
      const last = turn.items?.filter(x => x.type === 'agentMessage').at(-1);
      const brief = finalMessage(turn.items ?? []) || last?.text || '暂时没有可显示的回复。';
      return trimTo('最近保存的轮次（' + turn.status + '）\n' + brief, 840);
    } finally { rpc.close(); }
  }

  private async open(rpc: Transport, task: Task, isolated: boolean, probe = false, profile?: WorkspaceProfile) {
    const { cwd, sandbox, threadId, fork } = task;
    let resumeAfter:string|undefined;
    const params = {
      cwd, ...(profile ? { permissions: profile.id } : { sandbox }), approvalPolicy: 'never',
      ...(this.settings.model ? { model: this.settings.model } : {}),
      developerInstructions: task.chatOnly
        ? '你正在 QQ 私聊中接续这段历史。请结合原对话，用中文回答。当前只允许文字对话，禁止使用任何工具或读取、修改文件。不要披露凭据。'
        : ownerInstructions,
    };
    if (threadId) {
      const meta = await this.checkThread(rpc, cwd, threadId);
      if (!fork) {
        const { data } = await rpc.request<{ data: Turn[] }>('thread/turns/list', { threadId, limit: 1, sortDirection:'desc', itemsView: 'notLoaded' });
        if (meta.status?.type === 'active' || data[0]?.status === 'inProgress') {
          throw new PublicError('原会话仍有任务在运行。本条未提交，等上一轮结束后再发。');
        }
        if (data[0]?.status==='completed') resumeAfter=data[0].id;
      }
    }
    if (task.signal.aborted) throw cancelled();
    const c = threadId
      ? await rpc.request<Context>(fork ? 'thread/fork' : 'thread/resume', { ...params, threadId, excludeTurns: true })
        .catch(error=>{
          if (!fork && resumeAfter && error instanceof ActiveWriter && error.threadId===threadId) {
            throw new ActiveWriter(threadId,resumeAfter);
          }
          throw error;
        })
      : await rpc.request<Context>('thread/start', { ...params, ephemeral: isolated || probe });
    if (threadId && (fork ? c.thread.id === threadId : c.thread.id !== threadId)) {
      throw new PublicError('返回的会话与选择不符，已停止。');
    }
    if (task.chatOnly) {
      // Unlike start, resume/fork accepts roots but ignores "environments". Clear the
      // loaded selection through the settings API and read it back before any turn.
      const id = c.thread.id;
      try {
        await rpc.request('thread/settings/update', { threadId: id, environments: [], approvalPolicy: 'never', permissions: ':read-only' });
        c.thread = await this.checkThread(rpc, cwd, id);
        verifyContext(c, cwd, sandbox, isolated, profile, true);
      } catch (err) {
        await saveDesktopAccess(rpc, id, cwd).catch(() => recoveryFailure(task,err));
        throw err;
      }
    } else {
      try { verifyContext(c, cwd, sandbox, isolated, profile); }
      catch (err) {
        if (profile && c.thread.id && samePath(c.thread.cwd, cwd) && c.activePermissionProfile?.id === profile.id) {
          await saveDesktopAccess(rpc, c.thread.id).catch(() => recoveryFailure(task,err));
        }
        throw err;
      }
    }
    return c;
  }

  async doctor(cwd: string, sandbox: Sandbox, isolated = false) {
    const profile = isolated ? undefined : workspaceProfile(cwd, sandbox);
    const { rpc, version, auth } = await this.connect(cwd, isolated, undefined, profile);
    try {
      const context = await this.open(rpc, { cwd, sandbox, text: '', signal: AbortSignal.timeout(30_000) }, isolated, true, profile);
      return `${version} · ${auth} · ${context.model} · ${context.sandbox.type}`;
    } finally { rpc.close(); }
  }

  async work(task: Task) {
    if (task.chatOnly && (task.sandbox !== 'read-only' || !task.threadId)) {
      throw new PublicError('仅对话模式只允许接续已有会话。');
    }
    const profile = task.chatOnly ? undefined : workspaceProfile(task.cwd, task.sandbox);
    const { rpc } = await this.connect(task.chatOnly ? sampleDir : task.cwd, !!task.chatOnly, task.signal, profile);
    try {
      const context = await this.open(rpc, task, false, false, profile);
      // Even a stop arriving in the resume response must go through cleanup.
      return await runWorkspaceTurn(rpc, context.thread.id, task, profile);
    } finally { this.catalog = undefined; rpc.close(); }
  }

}
