import { createInterface } from 'node:readline';
import { existsSync, copyFileSync, constants } from 'node:fs';
import { desktopProgram } from './desktop-link.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { Bridge } from './bridge.ts';
import { Codex } from './codex.ts';
import { configDir, configPath, preferences, requireBot, sampleDir, savePreferences, seal,
  settingsFrom, unlock, type Preferences, type Secrets } from './config.ts';
import { problem, PublicError, VERSION, type Settings, type Send } from './core.ts';
import { parseDraft, publicDraft, qqProbeSettings, type Draft } from './desktop-config.ts';
import { createQQ, qqError, sender, sendOwnerUpdate, wire, WEBHOOK_PATH } from './qq.ts';
import { ReplyPush } from './reply-push.ts';
import { Store } from './store.ts';
import { findCodex, samePath } from './rpc.ts';

type Session = { s: Settings; store: Store; bridge: Bridge; codex: Codex };
type Socket = { stop: AbortController; bot: ReturnType<typeof createQQ>; send: Send; done?: Promise<void> };
type Connection = 'offline' | 'connecting' | 'online' | 'reconnecting' | 'error';
type Log = { time: number; type: 'info' | 'error' | 'ok'; text: string };
type Params = { draft?: Draft; id?: string; cursor?: string; fork?: boolean; name?: string; text?: string; confirm?: boolean; cwd?: string; refresh?: boolean; viaDesktop?: boolean };
function message(text: unknown, max = 8000) {
  if (typeof text !== 'string' || !text.trim() || text.length > max) throw new PublicError('内容为空或过长。');
  return text.trim();
}

/** The GUI has exactly one owner for the database, bot and task runner. */
export class DesktopService {
  private prefs: Preferences = {};
  private keys: Secrets = {};
  private session?: Session;
  private socket?: Socket;
  private status: Connection = 'offline';
  private since?: number;
  private fault = '';
  private invalid = '';
  private cannotRead = false;
  private lockedVault = false;
  private logs: Log[] = [];
  private counts = { received: 0, delivered: 0, failures: 0, lastIn: 0, lastOut: 0 };
  private localPending?: Promise<void>;
  private saving = false;
  private inspecting = 0;
  private ending = false;
  private notify: () => void;
  private readonly makeBot: typeof createQQ;

  constructor(onChange: () => void = () => {}, makeBot: typeof createQQ = createQQ) {
    this.notify = onChange;
    this.makeBot = makeBot;
  }

  private log(text: string, type: Log['type'] = 'info') {
    this.logs.unshift({ time: Date.now(), text, type });
    if (this.logs.length > 120) this.logs.pop();
    this.notify();
  }

  initialize() {
    try {
      try { this.prefs = preferences(); } catch (e) { this.cannotRead = true; throw e; }
      try { this.keys = unlock(this.prefs); } catch (e) { this.lockedVault = true; throw e; }
      const s = settingsFrom(this.prefs, this.keys, {},{allowMissing:true});
      this.startSession(s);
      this.log('本机服务已就绪', 'ok');
      if (s.autoConnect && s.secret && s.appId) this.connect();
    } catch (e) {
      this.invalid = problem(e, '无法初始化本机数据。请核对应用文件与存储位置。');
      this.log(this.invalid, 'error');
    }
  }

  private startSession(s: Settings, existing?: Store) {
    const store = existing ?? new Store(s.dataDir);
    const codex = new Codex(s);
    codex.keepHistoryOpen(s.localHistory ? this.notify : undefined);
    const bridge: Bridge = new Bridge(s, store, codex, async (m, content, seq) => {
      const socket = this.socket;
      if (!socket || this.session?.bridge !== bridge) throw new PublicError('QQ 连接已变更，回复未发送。');
      try {
        await socket.send(m, content, seq);
        this.counts.delivered++;
        this.counts.lastOut = Date.now();
        this.log('QQ 已受理私聊回复', 'ok');
      } catch (err) {
        this.counts.failures++;
        this.log(qqError(err), 'error');
        throw err;
      }
    });
    this.session = { s, store, bridge, codex };
    if (s.pushReplies && s.localHistory && bridge.work) {
      bridge.push=new ReplyPush(s,store,bridge.work,codex.replyTurns.bind(codex),{
        changed:this.notify,
        log:(text,error)=>{if(this.session?.bridge===bridge && !this.ending)this.log(text,error?'error':'ok');},
        send:async (target,owner,text)=>{
          const socket=this.socket;
          if (this.session?.bridge!==bridge || this.ending || this.saving || !socket || this.status!=='online' ||
              store.get<string>('owner')!==owner) throw new PublicError('连接发生变化，本次推送已停止。');
          try {
            await sendOwnerUpdate(socket.bot,target,owner,text);
            if (this.session?.bridge!==bridge) return;
            this.counts.delivered++;
            this.counts.lastOut=Date.now();
          } catch(error) {
            if(this.session?.bridge===bridge)this.counts.failures++;
            throw error;
          }
        },
      });
      bridge.work.onQQOrigin=bridge.push.record;
    } else {
      store.drop('pushAddress');
      store.drop('pushPaused');
    }
    if (s.unavailableProjects?.length) this.log('部分项目目录不可用，请在「项目与权限」中检查。','error');
    if (s.autoDesktop && bridge.bound) this.startDesktop(bridge,codex);
  }

  private startDesktop(bridge: Bridge,codex: Codex) {
    if (!codex.desktop || !bridge.work) return;
    void codex.desktop.connect().then(async()=>{
      if (this.session?.bridge!==bridge || this.ending) return;
      this.log('Codex 桌面端已连接，原会话可直接接续','ok');
      // Older selections did not persist an originator. Recover it by ID from
      // the current account, without opening a tab or dispatching a task.
      const work=bridge.work;
      const target=work?.snapshot().selected;
      if (work && target) await work.sessions.catalog(true,target.id);
      this.notify();
    }).catch(e=>{
      if (this.session?.bridge===bridge && !this.ending) this.log(problem(e,'桌面端连接失败，请在 Codex 页重试。'),'error');
    });
  }

  private needSession() {
    if (!this.session) throw new PublicError(this.invalid || '请先检查设置并保存。');
    return this.session;
  }
  private needWork() {
    const work = this.needSession().bridge.work;
    if (!work) throw new PublicError('请先在「项目与权限」里打开「启用私聊任务」。');
    return work;
  }
  private isBusy() {
    const bridge = this.session?.bridge;
    return !!(this.localPending || bridge?.work?.busy || bridge?.pendingCount);
  }
  private requireIdle() {
    if (this.isBusy()) throw new PublicError('正在处理消息，请等待完成或先停止工作任务。');
  }

  private connect() {
    const { s, bridge } = this.needSession();
    if (this.socket) return;
    requireBot(s);
    const bot = this.makeBot(s);
    const socket: Socket = { bot, stop: new AbortController(), send: sender(bot, s.appId) };
    this.socket = socket;
    this.status = 'connecting';
    this.fault = '';
    this.log('正在连接 QQ · ' + (s.transport === 'webhook' ? 'Webhook' : 'WebSocket'));
    const online = () => {
      if (this.socket !== socket) return;
      this.status = 'online';
      bridge.push?.connection(true);
      this.fault = '';
      this.since = Date.now();
      if (!bridge.bound && !bridge.pair) bridge.issuePairCode();
      this.log(s.transport === 'webhook' ? '本地回调服务已启动' : 'QQ 网关已连接', 'ok');
    };
    bot.on('ready', online);
    bot.on('resumed', online);
    bot.on('disconnected', ev => {
      if (this.socket !== socket) return;
      this.status = ev.willReconnect ? 'reconnecting' : 'error';
      bridge.push?.connection(false);
      this.since = undefined;
      this.fault = 'QQ 连接中断（' + ev.code + '）' + (ev.willReconnect ? '，正在重连' : '');
      this.log(this.fault, 'error');
    });
    bot.on('error', error => {
      if (this.socket !== socket) return;
      this.fault = qqError(error);
      this.log(this.fault, 'error');
    });
    wire(bot, async m => {
      if (this.socket !== socket || this.ending || this.saving) return;
      this.counts.received++;
      this.counts.lastIn = Date.now();
      const wasBound = bridge.bound;
      this.log('收到私聊事件');
      await bridge.handle(m);
      bridge.push?.wake();
      if (!wasBound && bridge.bound) {
        this.log('已完成主人绑定', 'ok');
        if (s.autoDesktop && this.session?.bridge===bridge) this.startDesktop(bridge,this.session.codex);
      }
      this.notify();
    });
    socket.done = Promise.resolve().then(() => bot.start(socket.stop.signal)).catch(error => {
      if (socket.stop.signal.aborted || this.socket !== socket) return;
      this.fault = qqError(error);
      this.log(this.fault, 'error');
    }).finally(() => {
      bot.stop();
      if (this.socket !== socket) return;
      this.socket = undefined;
      bridge.push?.connection(false);
      this.since = undefined;
      this.status = 'error';
      if (!this.fault) this.fault = '连接已结束，请重新连接。';
      this.notify();
    });
  }

  private async disconnect() {
    this.session?.bridge.push?.connection(false);
    const socket = this.socket;
    this.socket = undefined;
    this.status = 'offline';
    this.fault = '';
    this.since = undefined;
    if (!socket) return;
    socket.stop.abort();
    socket.bot.stop();
    await Promise.race([socket.done, delay(2200, undefined, { ref: false })]);
    this.log('QQ 连接已断开');
  }
  private async dispose(keepStore = false) {
    await this.disconnect();
    const session = this.session;
    if (!session) return;
    await session.bridge.close();
    await this.localPending;
    session.codex.close();
    if (!keepStore) session.store.close();
    this.session = undefined;
  }
  async close() {
    if (this.ending) return;
    this.ending = true;
    await this.dispose();
  }

  state() {
    const session = this.session;
    const bridge = session?.bridge;
    return {
      version: VERSION, connected: !!this.socket, status: this.status, since: this.since, fault: this.fault, invalid: this.invalid,
      unavailableProjects:session?.s.unavailableProjects??[],
      bound: bridge?.bound ?? false, pair: this.status === 'online' ? bridge?.pair : undefined,
      busy: this.isBusy(), saving: this.saving,
      work: bridge?.work?.snapshot(), push:bridge?.push?.status(), counts: this.counts, logs: this.logs, tray: this.prefs.minimizeToTray !== false,
    };
  }
  info() {
    let binary = '';
    try { const bin = findCodex(this.prefs.codexBin); binary = bin.prefix[0] ?? bin.executable; } catch { /* Kept editable. */ }
    return { draft: publicDraft(this.prefs, this.keys), confirmReset: this.cannotRead || this.lockedVault,
      configDir, sampleDir, binary, program: desktopProgram,
      node: process.version, webhookPath: WEBHOOK_PATH, state: this.state() };
  }

  private async save(raw: Draft, confirm?: boolean) {
    this.requireIdle();
    if (this.inspecting) throw new PublicError('正在进行连接检查，请等待检查结束。');
    if ((this.cannotRead || this.lockedVault) && !confirm) throw new PublicError('无法读取原配置，请确认备份并重新配置。');
    const v = parseDraft(raw, this.prefs, this.keys);
    const same = this.session?.s.dataDir === v.settings.dataDir;
    const reconnect = !!this.socket || v.settings.autoConnect && (!this.prefs.autoConnect || !this.keys.secret || !same);
    const changedIdentity = this.prefs.appId !== v.prefs.appId || this.prefs.sandboxQQ !== v.prefs.sandboxQQ;
    const keep = same ? this.session!.store : new Store(v.settings.dataDir);
    try {
      if (v.keys.secret) v.prefs.vault = !v.changed && this.prefs.vault ? this.prefs.vault : seal(v.keys);
      if ((this.cannotRead || this.lockedVault) && existsSync(configPath)) {
        copyFileSync(configPath, configPath + '.bak-' + Date.now(), constants.COPYFILE_EXCL);
      }
      savePreferences(v.prefs);
    } catch (e) {
      if (!same) keep.close();
      throw new PublicError(problem(e, '无法保存配置。请检查当前用户的数据目录权限。'));
    }
    await this.dispose(same);
    this.keys = v.keys;
    this.prefs = v.prefs;
    this.invalid = '';
    this.cannotRead = this.lockedVault = false;
    this.startSession(v.settings, keep);
    if (changedIdentity) {
      this.counts = { received: 0, delivered: 0, failures: 0, lastIn: 0, lastOut: 0 };
      this.logs = [];
    }
    this.log('设置已保存并应用', 'ok');
    if (reconnect && v.settings.secret && v.settings.appId) this.connect();
    return this.info();
  }

  private async check(name?: string, draft?: Draft) {
    const s = !draft ? this.needSession().s : name==='qq'
      ? qqProbeSettings(draft,this.prefs,this.keys)
      : parseDraft({...draft,appId:'',secret:'',removeSecret:true,autoConnect:false,transport:'websocket',sandboxQQ:false,webhookPort:8787},
          {projects:this.prefs.projects}, {}).settings;
    this.inspecting++;
    try {
      if (name === 'qq') {
        requireBot(s);
        const bot = this.makeBot(s);
        try {
          await bot.api.getToken();
          if (s.transport === 'websocket') {
            const result = await bot.api.get<{ url: string }>('/gateway');
            if (!result?.url?.startsWith('wss://')) throw new PublicError('没有获得可用的 QQ 网关。');
          }
          this.log('QQ 凭据验证通过', 'ok');
          return 'QQ 凭据有效' + (s.transport === 'websocket' ? '，网关可用' : '') + '。未发送消息。';
        } catch (e) { throw new PublicError(qqError(e)); }
        finally { bot.stop(); }
      }
      const engine = new Codex(s);
      try {
        if (name!=='codex') throw new PublicError('不支持的检查项。');
        if (s.unavailableProjects?.length && !Object.keys(s.projects).length) {
          throw new PublicError('所有项目目录均不可用，请先在「项目与权限」选择一个有效目录。');
        }
        const cwd=Object.values(s.projects)[0] ?? sampleDir;
        const info=await engine.doctor(cwd,s.sandbox);
        this.log('Codex 连接检查通过','ok');
        return info;
      } finally { engine.close(); }
    } finally { this.inspecting--; }
  }

  private async action(name: string, arg = '') {
    const work = this.needWork();
    const allowed = ['/项目', '/新建', '/停止', '/补充', '/清队列', '/动态', '/修复续聊'];
    if (!allowed.includes(name)) throw new PublicError('未知的本机操作。');
    let answer = '';
    await work.handle(name, arg, name, async response => { answer = response; });
    this.notify();
    return answer;
  }

  private run(text: string, expected?: string, cwd?: string, fork = false, viaDesktop = false) {
    const work = this.needWork();
    this.requireIdle();
    const target = work.snapshot();
    if (target.needsProject) throw new PublicError('请先重新选择项目或会话。');
    if (!cwd || !samePath(cwd, target.cwd) || target.selected?.id !== (expected || undefined) ||
        !!target.selected?.fork !== fork || target.viaDesktop !== viaDesktop) {
      throw new PublicError('当前项目或会话已切换，请检查目标后再发送。');
    }
    const task = message(text);
    this.log('已从本机启动任务');
    this.localPending = work.handle('/任务', task, task, async () => {}).catch(() => {
      this.log('本机任务未完成，请查看任务结果。', 'error');
    }).finally(() => {
      this.localPending = undefined;
      this.log('本机任务已结束，可在会话中查看结果');
    });
    this.notify();
    return true;
  }

  async dispatch(method: string, p: Params = {}): Promise<unknown> {
    if (this.ending) throw new PublicError('应用正在退出。');
    if (method === 'state') return this.state();
    if (method === 'info') return this.info();
    if (this.saving) throw new PublicError('正在应用设置，请稍后再试。');
    if (['save', 'connect', 'disconnect', 'unbind'].includes(method)) {
      this.saving = true;
      try {
        if (method === 'save') return await this.save(p.draft!, p.confirm);
        if (method === 'connect') {
          if (this.status === 'error' && this.socket) { this.requireIdle(); await this.disconnect(); }
          this.connect();
        }
        if (method === 'disconnect') { this.requireIdle(); await this.disconnect(); }
        if (method === 'unbind') {
          if (!p.confirm) throw new PublicError('请先确认解除绑定。');
          this.requireIdle();
          const { s, store } = this.needSession();
          const wasRunning = !!this.socket;
          await this.dispose(true);
          store.unbind();
          this.startSession(s, store);
          if (wasRunning) this.connect();
          this.log('已解除原主人绑定');
        }
        return this.state();
      } finally { this.saving = false; this.notify(); }
    }
    switch (method) {
      case 'test': return this.check(p.name, p.draft);
      case 'pair': {
        const { bridge } = this.needSession();
        if (this.status !== 'online' || !this.socket) throw new PublicError('请等工作台显示「QQ 已连接」后再生成配对码。');
        if (bridge.bound) throw new PublicError('已绑定主人，无需再次配对。');
        bridge.issuePairCode();
        this.notify();
        return this.state();
      }
      case 'library': return this.needWork().sessions.catalog(!!p.refresh);
      case 'selectedEdited': {
        const session=this.needSession();
        const target=session.bridge.work?.snapshot();
        if (!session.bridge.bound || !session.s.localHistory || !target?.viaDesktop || target.busy ||
            !p.id || p.id!==target.selected?.id || target.desktopState!=='ready') return 0;
        const updated=await session.codex.lastEdited(target.cwd,p.id);
        const current=session===this.session && !this.ending ? session.bridge.work?.snapshot() : undefined;
        return current?.selected?.id===p.id && current.viaDesktop && samePath(target.cwd,current.cwd) ? updated : 0;
      }
      case 'detail': return this.needWork().sessions.read(message(p.id, 128), p.cursor === undefined ? undefined : message(p.cursor, 4096));
      case 'favorite': {
        if (typeof p.confirm!=='boolean') throw new PublicError('请选择收藏或取消收藏。');
        const response=await this.needWork().sessions.favorite(message(p.id,128),p.confirm,message(p.cwd,4096));
        this.notify();
        return response;
      }
      case 'select': {
        const response = await this.needWork().choose(message(p.id, 128), !!p.fork, p.cwd===undefined?undefined:message(p.cwd,4096));
        this.session?.bridge.push?.wake();
        this.log('已更新私聊会话', 'ok');
        return response;
      }
      case 'jobResult': return this.needWork().savedResult(message(p.id,12));
      case 'action': return this.action(message(p.name, 32), p.text ?? '');
      case 'connectDesktop': {
        const { codex, s }=this.needSession();
        if (!s.localHistory || !codex.desktop) throw new PublicError('请先启用历史会话。');
        this.requireIdle();
        await codex.desktop.connect(true);
        this.log('Codex 桌面端连接正常','ok');
        return 'Codex 桌面端已连接。';
      }
      case 'desktopLink': {
        if (!p.id || !p.cwd || typeof p.viaDesktop !== 'boolean' || (p.viaDesktop && p.confirm !== true)) {
          throw new PublicError('请先核对当前会话与桌面权限。');
        }
        this.requireIdle();
        const result = await this.needWork().setDesktop(p.id, p.cwd, p.viaDesktop);
        this.log(p.viaDesktop ? '当前会话已由 Codex 桌面端接续' : '已恢复工作台权限','ok');
        return result;
      }
      case 'task': return this.run(message(p.text), p.id, p.cwd, !!p.fork, !!p.viaDesktop);
      case 'clearLogs': this.logs = []; this.notify(); return true;
      default: throw new PublicError('不支持的桌面操作。');
    }
  }
}

if (import.meta.main) {
  // stdout is a dedicated message channel. Never copy SDK diagnostics to the WebView.
  console.log = console.info = console.warn = console.error = console.debug = () => {};
  const post = (data: unknown) => process.stdout.write(JSON.stringify(data) + '\n');
  let pulse: NodeJS.Timeout | undefined;
  let stopping = false;
  const app = new DesktopService(() => {
    pulse ??= setTimeout(() => { pulse = undefined; if (!stopping) post({ event: 'change' }); }, 120);
  });
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  async function shutdown(id?: number) {
    if (stopping) return;
    stopping = true;
    // Allow disconnect, a bounded turn interruption and the profile reset to finish.
    setTimeout(() => process.exit(0), 16000).unref();
    try { await app.close(); }
    finally {
      if (id !== undefined) process.stdout.write(JSON.stringify({ id, ok: true }) + '\n', () => process.exit(0));
      else process.exit(0);
    }
  }
  process.stdout.on('error', () => { void shutdown(); });
  process.once('SIGTERM', () => { void shutdown(); });
  input.on('close', () => { void shutdown(); });
  app.initialize();
  input.on('line', async line => {
    let id: number | undefined;
    try {
      if (line.length > 128_000 || stopping) return;
      const data = JSON.parse(line);
      if (!Number.isSafeInteger(data?.id) || typeof data.method !== 'string') return;
      id = data.id;
      if (data.method === 'shutdown') return await shutdown(id);
      post({ id, ok: true, result: await app.dispatch(data.method, data.params) });
    } catch (err) { post({ id, ok: false, error: problem(err, '本机操作未完成，请检查设置或重试。') }); }
  });
}
