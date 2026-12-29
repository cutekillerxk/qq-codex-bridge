import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, realpathSync } from 'node:fs';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { PublicError, VERSION } from './core.ts';

export type Launch = { executable: string; prefix: string[] };
const win = process.platform === 'win32';

/** Never run a .cmd through a shell. Prefer the native binary so cancellation owns the right PID. */
export function findCodex(configured?: string): Launch {
  if (configured) {
    if (!isAbsolute(configured) || !existsSync(configured) || (win && !/\.(exe|m?js)$/i.test(configured))) {
      throw new PublicError('codexBin 必须指向可用的 Codex 可执行文件或官方 codex.js 的绝对路径。');
    }
    return /\.(m?js)$/i.test(configured) ? { executable: process.execPath, prefix: [configured] }
      : { executable: configured, prefix: [] };
  }
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  const triplet = arch + '-pc-windows-msvc';
  const dirs = (process.env.PATH ?? '').split(delimiter).map(d => d.replace(/^"|"$/g, '')).filter(isAbsolute);
  if (win && process.env.APPDATA) dirs.push(join(process.env.APPDATA, 'npm'));
  for (const dir of dirs) {
    const direct = join(dir, win ? 'codex.exe' : 'codex');
    if (existsSync(direct)) return { executable: realpathSync(direct), prefix: [] };
    if (!win) continue;
    const pkg = join(dir, 'node_modules', '@openai', 'codex');
    for (const base of [join(pkg, 'node_modules', '@openai', 'codex-win32-' + process.arch), pkg]) {
      for (const bin of ['bin', 'codex']) {
        const exe = join(base, 'vendor', triplet, bin, 'codex.exe');
        if (existsSync(exe)) return { executable: exe, prefix: [] };
      }
    }
    const js = join(pkg, 'bin', 'codex.js');
    if (existsSync(js)) return { executable: process.execPath, prefix: [js] };
  }
  throw new PublicError('未找到 Codex CLI。请安装 @openai/codex 并运行 codex login。');
}

export function childEnv(env = process.env): NodeJS.ProcessEnv {
  const keep = /^(PATH|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|SYSTEMROOT|TEMP|TMP|TMPDIR|COMSPEC|PATHEXT|WINDIR|PROGRAMFILES(?:\(X86\))?|PROGRAMW6432|PSMODULEPATH|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY|USERNAME|USER|PROGRAMDATA|LANG|LC_ALL|CODEX_HOME|SSL_CERT_FILE|SSL_CERT_DIR)$/i;
  return Object.fromEntries(Object.entries(env).filter(([key]) => keep.test(key)));
}

export function samePath(a: string, b: string): boolean {
  const normalize = (p: string) => {
    const abs = resolve(p.replace(/^\\\\\?\\/, ''));
    return win ? abs.toLowerCase() : abs;
  };
  return !!a && !!b && normalize(a) === normalize(b);
}

type RpcId = number | string;
export class MissingBridgeProfile extends PublicError {
  constructor() { super('会话使用了旧版 QQ 临时权限，请私聊使用 /修复续聊。'); }
}
export class ActiveWriter extends PublicError {
  readonly threadId?:string;
  readonly resumeAfter?:string;
  constructor(threadId?:string, resumeAfter?:string) {
    super('其他客户端正在使用原会话。请先在 Codex 桌面端核对进度。');
    this.threadId=threadId;
    // Only the thread/resume call site can attest that no turn was sent.
    this.resumeAfter=resumeAfter;
  }
}
export class InvalidParams extends PublicError {}
export function rpcFailure(code: number, message?: string) {
  if (code === -32602) return new InvalidParams('Codex 不支持这组参数，请检查 CLI 版本。');
  const writer=code===-32600 && typeof message==='string' &&
    /\bthread\s+([a-f0-9-]+)\s+already has an active writer\b/i.exec(message);
  if (writer) return new ActiveWriter(writer[1].toLowerCase());
  // Only a missing profile owned by this bridge is eligible for recovery.
  // Do not copy raw RPC diagnostics (which can contain private paths) to QQ.
  if (code === -32600 && typeof message === 'string' &&
      /Could not load saved permission profile [\x60'"]qqbridge[0-9a-f]{16}[\x60'"]/.test(message)) {
    return new MissingBridgeProfile();
  }
  return new PublicError(`Codex 拒绝了请求（${code}）。请检查会话、权限与 CLI 版本。`);
}
type Incoming = { id?: RpcId; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { code: number; message?: string } };
type Pending = { resolve: (r: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };
export interface Transport {
  request<T>(method: string, params: object, timeoutMs?: number): Promise<T>;
  onEvent?: (name: string, params: Record<string, unknown>) => void;
  onBroken?: (e: Error) => void;
  close(): void;
}

function deny(method: string, id: RpcId) {
  switch (method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval': return { id, result: { decision: 'decline' } };
    case 'item/permissions/requestApproval': return { id, result: { permissions: {}, scope: 'turn' } };
    case 'applyPatchApproval':
    case 'execCommandApproval': return { id, result: { decision: 'denied' } };
    case 'item/tool/requestUserInput': return { id, result: { answers: {} } };
    case 'mcpServer/elicitation/request': return { id, result: { action: 'decline', content: null, _meta: null } };
    default: return { id, error: { code: -32601, message: 'Client capability disabled' } };
  }
}

export class Rpc implements Transport {
  private proc: ChildProcessWithoutNullStreams;
  private pending = new Map<number, Pending>();
  private seq = 1;
  private closed = false;
  get disconnected() { return this.closed; }
  onEvent?: Transport['onEvent'];
  onBroken?: Transport['onBroken'];

  constructor(launch: Launch, cwd: string, overrides: string[]) {
    const args = [...launch.prefix, 'app-server', '--listen', 'stdio://', ...overrides.flatMap(x => ['-c', x])];
    this.proc = spawn(launch.executable, args, { cwd, windowsHide: true, shell: false, env: childEnv(), stdio: 'pipe' });
    const failed = () => this.fail(new PublicError('Codex 子进程中断，请在电脑上运行环境检查。'));
    this.proc.on('error', failed);
    this.proc.on('close', failed);
    this.proc.stdin.on('error', failed);
    this.proc.stdout.on('error', failed);
    this.proc.stderr.on('error', failed);
    // Tool arguments, message text and paths can appear on stderr. Do not log them.
    this.proc.stderr.resume();
    const lines = createInterface({ input: this.proc.stdout, crlfDelay: Infinity });
    lines.on('line', line => {
      if (!line.trim() || this.closed) return;
      try { this.receive(JSON.parse(line) as Incoming); }
      catch { this.fail(new PublicError('无法解析 Codex 的响应，请检查 CLI 版本。')); }
    });
  }

  async initialize(): Promise<string> {
    const result = await this.request<{ userAgent: string }>('initialize', {
      clientInfo: { name: 'qq_codex_bridge', title: 'QQ Codex', version: VERSION },
      capabilities: { experimentalApi: true },
    });
    this.write({ method: 'initialized', params: {} });
    return result.userAgent?.split(' ')[0] ?? 'Codex';
  }

  private write(data: object) {
    if (!this.closed) this.proc.stdin.write(JSON.stringify(data) + '\n');
  }

  private receive(msg: Incoming) {
    if (msg.method) {
      if (msg.id !== undefined) {
        this.write(deny(msg.method, msg.id));
        this.onEvent?.('bridge/declined', {});
      } else this.onEvent?.(msg.method, msg.params ?? {});
      return;
    }
    if (typeof msg.id !== 'number') return;
    const req = this.pending.get(msg.id);
    if (!req) return;
    this.pending.delete(msg.id);
    clearTimeout(req.timer);
    if (msg.error) {
      req.reject(rpcFailure(Number(msg.error.code), msg.error.message));
    } else req.resolve(msg.result);
  }

  request<T>(method: string, params: object, timeoutMs = 25_000): Promise<T> {
    if (this.closed) return Promise.reject(new PublicError('Codex 已断开。'));
    const id = this.seq++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new PublicError(`Codex 的 ${method} 等待超时。请检查本机状态。`));
      }, timeoutMs);
      this.pending.set(id, { resolve: value => resolve(value as T), reject, timer });
      this.write({ method, id, params });
    });
  }

  private fail(e: Error) {
    if (this.closed) return;
    this.close();
    this.onBroken?.(e);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const req of this.pending.values()) {
      clearTimeout(req.timer);
      req.reject(new PublicError('Codex 连接已关闭。'));
    }
    this.pending.clear();
    this.proc.stdin.end();
    const timer = setTimeout(() => {
      if (this.proc.exitCode === null && this.proc.signalCode === null) this.proc.kill();
    }, 3000);
    timer.unref();
    this.proc.once('close', () => clearTimeout(timer));
  }
}
