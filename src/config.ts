import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PublicError, type Sandbox, type Settings } from './core.ts';
import { childEnv, samePath } from './rpc.ts';

export const appDir = resolve(import.meta.dirname, '..');
export const sampleDir = join(appDir, 'sample-project');
export const configDir = resolve(process.env.QQ_CODEX_HOME || (process.platform === 'win32'
  ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'QQCodexBridge')
  : join(homedir(), '.qq-codex-bridge')));
export const configPath = join(configDir, 'settings.json');

export type Preferences = {
  appId?: string;
  vault?: string;
  sandboxQQ?: boolean;
  transport?: 'websocket' | 'webhook';
  webhookPort?: number;
  workEnabled?: boolean;
  projects?: Record<string, string>;
  sandbox?: Sandbox;
  localHistory?: boolean;
  historyScope?: 'all' | 'projects';
  autoConnect?: boolean;
  autoDesktop?: boolean;
  minimizeToTray?: boolean;
  codexBin?: string;
  model?: string;
  timeoutMinutes?: number;
};
export type Secrets = { secret?: string };

function dpapi(data: Buffer, protect: boolean): Buffer {
  if (process.platform !== 'win32') throw new PublicError('此设置使用 Windows DPAPI，请在原 Windows 用户下打开。');
  const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const method = protect ? 'Protect' : 'Unprotect';
  const program = [
    "$ErrorActionPreference='Stop'", 'Add-Type -AssemblyName System.Security',
    '$inputBytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$outputBytes=[System.Security.Cryptography.ProtectedData]::' + method + '($inputBytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($outputBytes))',
  ].join(';');
  const result = spawnSync(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', program], {
    input: data.toString('base64'), encoding: 'utf8', windowsHide: true, timeout: 12_000, env: childEnv(),
  });
  if (result.status !== 0 || !result.stdout) throw new PublicError('Windows 密钥保护操作失败，请使用原 Windows 账号或重新配置。');
  return Buffer.from(result.stdout, 'base64');
}
export function seal(secrets: Secrets) {
  return dpapi(Buffer.from(JSON.stringify(secrets)), true).toString('base64');
}
export function unlock(prefs: Preferences): Secrets {
  if (!prefs.vault) return {};
  const {secret} = JSON.parse(dpapi(Buffer.from(prefs.vault, 'base64'), false).toString('utf8'));
  return {secret};
}

export function preferences(file = configPath): Preferences {
  if (!existsSync(file)) return {};
  try {
    const prefs = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) throw new Error();
    return prefs;
  } catch { throw new PublicError('无法读取 settings.json，请核对 JSON 格式。'); }
}

export function savePreferences(prefs: Preferences) {
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const temp = configPath + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, JSON.stringify(prefs, null, 2) + '\n', { mode: 0o600, flag: 'wx', flush: true });
  renameSync(temp, configPath);
}

function integer(n: unknown, min: number, max: number, name: string): number {
  const value = Number(n);
  if (!Number.isInteger(value) || value < min || value > max) throw new PublicError(`${name} 应为 ${min} 到 ${max} 的整数。`);
  return value;
}
function flag(input: unknown, name: string, fallback = false) {
  if (input === undefined) return fallback;
  if (input === 'true' || input === '1' || input === true) return true;
  if (input === 'false' || input === '0' || input === false) return false;
  throw new PublicError(name + ' 只能设置 true 或 false。');
}
function within(root: string, child: string) {
  const diff = relative(root, child);
  return !isAbsolute(diff) && diff !== '..' && !diff.startsWith('..' + sep);
}
export function projectDirectory(raw: string, mode: Sandbox) {
  let dir: string;
  try {
    if (typeof raw !== 'string' || !isAbsolute(raw) || !statSync(raw).isDirectory()) throw new Error();
    dir = realpathSync.native(raw);
  } catch { throw new PublicError('项目必须是已存在的目录，请填写绝对路径。'); }
  const data = existsSync(configDir) ? realpathSync.native(configDir) : configDir;
  if (samePath(dir, parse(dir).root) || samePath(dir, homedir()) || within(dir, data) || within(data, dir)) {
    throw new PublicError('请选择具体项目目录，避开磁盘根目录、用户主目录和桥接配置目录。');
  }
  const program = realpathSync.native(appDir);
  if (mode === 'workspace-write' &&
      (within(dir, program) || (within(program, dir) && !within(join(program, 'sample-project'), dir)))) {
    throw new PublicError('写入项目会覆盖桥接程序本身，请选择独立项目子目录。');
  }
  return dir;
}

export function settingsFrom(p: Preferences, secrets: Secrets, env: NodeJS.ProcessEnv = process.env): Settings {
  const appId = String(env.QQBOT_APP_ID ?? p.appId ?? '').trim();
  if (appId && !/^\d{4,24}$/.test(appId)) throw new PublicError('请填写数字形式的机器人 AppID。');
  const sandbox = env.QQ_CODEX_SANDBOX ?? p.sandbox ?? 'read-only';
  if (sandbox !== 'read-only' && sandbox !== 'workspace-write') throw new PublicError('仅支持 read-only 或 workspace-write。');
  const sandboxQQ = flag(env.QQBOT_SANDBOX ?? p.sandboxQQ, 'sandboxQQ');
  const transport = env.QQBOT_TRANSPORT ?? p.transport ?? 'websocket';
  if (transport !== 'websocket' && transport !== 'webhook') throw new PublicError('QQ 接收方式应为 websocket 或 webhook。');
  const workEnabled = flag(env.QQ_CODEX_WORK ?? p.workEnabled, 'workEnabled', true);
  const localHistory = workEnabled && flag(env.QQ_CODEX_HISTORY ?? p.localHistory, 'localHistory');
  const historyScope = env.QQ_CODEX_HISTORY_SCOPE ?? p.historyScope ?? 'all';
  if (!['all', 'projects'].includes(historyScope)) throw new PublicError('会话范围应为 all 或 projects。');
  const raw = !workEnabled ? {} : env.QQ_CODEX_WORKSPACE ? { 默认: env.QQ_CODEX_WORKSPACE } : (p.projects ?? { 示例: sampleDir });
  const projects: Record<string, string> = Object.create(null);
  if (Array.isArray(raw) || !raw || typeof raw !== 'object' || (workEnabled && !Object.keys(raw).length) || Object.keys(raw).length > 20) {
    throw new PublicError('请设置 1 至 20 个项目。');
  }
  for (const [name, dir] of Object.entries(raw)) {
    if (!/^[\p{L}\d_.-]{1,24}$/u.test(name) || ['__proto__', 'constructor', 'prototype'].includes(name)) {
      throw new PublicError('项目名请用 1 至 24 个中文、字母、数字、点、横线或下划线。');
    }
    projects[name] = projectDirectory(dir, sandbox);
  }
  return {
    appId, secret: (env.QQBOT_APP_SECRET ?? (p.appId === appId ? secrets.secret : '') ?? '').trim(),
    sandboxQQ, transport, webhookPort: integer(env.QQBOT_WEBHOOK_PORT ?? p.webhookPort ?? 8787, 1, 65535, 'webhookPort'),
    dataDir: join(configDir, (appId || 'unconfigured') + (sandboxQQ ? '-sandbox' : '-live')),
    workEnabled, projects, sandbox, localHistory, autoDesktop: localHistory && flag(p.autoDesktop, 'autoDesktop', false),
    historyScope: historyScope as Settings['historyScope'], autoConnect: flag(p.autoConnect, 'autoConnect', true),
    minimizeToTray: flag(p.minimizeToTray, 'minimizeToTray', true),
    codexBin: env.QQ_CODEX_BIN ?? p.codexBin, model: env.QQ_CODEX_MODEL || p.model || undefined,
    timeoutMs: integer(env.QQ_CODEX_TIMEOUT_MINUTES ?? p.timeoutMinutes ?? 45, 1, 720, 'timeoutMinutes') * 60_000,
  };
}

export function loadSettings(): Settings {
  const p = preferences();
  return settingsFrom(p, unlock(p));
}
export function requireBot(s: Settings) {
  if (!s.appId || s.secret.length < 8 || /\s/.test(s.secret)) throw new PublicError('缺少有效的 QQ AppID / AppSecret，请运行配置向导。');
}
