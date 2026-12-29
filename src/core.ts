import { createHash } from 'node:crypto';
export const VERSION = '2.4.6';

export type Sandbox = 'read-only' | 'workspace-write';
export type Settings = {
  appId: string;
  secret: string;
  sandboxQQ: boolean;
  transport: 'websocket' | 'webhook';
  webhookPort: number;
  dataDir: string;
  workEnabled: boolean;
  projects: Record<string, string>;
  unavailableProjects?: string[];
  sandbox: Sandbox;
  codexBin?: string;
  model?: string;
  timeoutMs: number;
  localHistory: boolean;
  historyScope: 'all' | 'projects';
  autoConnect: boolean;
  autoDesktop: boolean;
  pushReplies?: boolean;
  minimizeToTray: boolean;
};

export type Message = {
  kind: 'group' | 'c2c';
  id: string;
  sender: string;
  group?: string;
  text: string;
  time: number;
};
export type Send = (message: Message, text: string, sequence: number) => Promise<void>;
export type Receipt = 'accepted'|'failed'|'expired'|'unknown';
export type Reply = ((text: string) => Promise<void>) & { failed?: () => boolean; delivery?: () => Receipt };
export type ThreadInfo = {
  id: string; title: string; updated: number; active: boolean; cwd?: string;
  created?: number; model?: string; preview?: string; project?: string; chatOnly?: boolean; desktopSource?: boolean;
  bridgeSource?: boolean; forkedFromId?: string|null; autoResume?: boolean; favorite?: boolean;
};
export type Dialogue = { user: string; assistant: string; status: string; at: number };
export type Conversation = { turns: Dialogue[]; next?: string; active: boolean };
export type ReplyTurn = {
  id:string; status:string; completedAt?:number|null; clientIds?:string[]; answer?:string;
};
export type Task = {
  cwd: string;
  sandbox: Sandbox;
  text: string;
  threadId?: string;
  fork?: boolean;
  // Pin failover to the exact completed turn seen before thread/resume.
  expectedLastTurn?: string;
  chatOnly?: boolean;
  signal: AbortSignal;
  onThread?: (id: string) => void;
  onQQOrigin?: (thread:string, kind:'turn'|'client', id:string)=>void;
  onProgress?: (text: string, kind?: 'step' | 'comment') => void;
  onSteer?: (steer: (text: string) => Promise<void>) => void;
  onRecoveryIssue?: (message:string) => void;
  onStopConfirmed?: (state:'withdrawn'|'stopped') => void;
};
export interface Engine {
  desktop?: DesktopLink;
  work(task: Task): Promise<string>;
  list(cwd: string): Promise<ThreadInfo[]>;
  library?(cwd: string, refresh?: boolean, onlyId?: string): Promise<ThreadInfo[]>;
  detail?(cwd: string, id: string, cursor?: string): Promise<Conversation>;
  replyTurns?(cwd:string, id:string, full?:number): Promise<ReplyTurn[]>;
  peek(cwd: string, id: string): Promise<string>;
  repair?(cwd: string, id: string): Promise<boolean>;
}
/** The native app owns these turns and enforces the original desktop permissions. */
export interface DesktopLink {
  available: boolean;
  state?: 'offline' | 'connecting' | 'ready' | 'error';
  issue?: string;
  connect?(): Promise<void>;
  check(id: string, cwd: string): Promise<void>;
  submit(task: Task): Promise<string>;
}

/** Only deliberately written messages of this class may be shown to QQ users. */
export class PublicError extends Error {}

export function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
export function trimTo(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : text;
}
export function clean(text: string, secrets: (string | undefined)[] = []): string {
  for (const secret of secrets) if (secret) text = text.replaceAll(secret, '[已隐藏]');
  return text.replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0B-\x1F\x7F\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/-----BEGIN (?:[\w -]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[\w -]+ )?PRIVATE KEY-----|$)/g, '[已隐藏私钥]')
    .replace(/\b(?:gh[pousr]_|github_pat_|xox[bpar]-)[\w-]{15,}/gi, '[已隐藏]')
    .replace(/(\bhttps?:\/\/)[^\s/:@]+:[^\s/@]+@/gi, '$1[已隐藏]@')
    .replace(/\bsk-[\w-]{15,}/g, '[已隐藏]')
    .replace(/\b(Bearer|QQBot)\s+[a-z\d._~+\/=-]{12,}/gi, '$1 [已隐藏]')
    .replace(/((?:api[_-]?key|client[_-]?secret|app[_-]?secret|access[_-]?token|refresh[_-]?token|password)["']?\s*[:=]\s*["']?)[^ \t\n"',}]{5,}/gi, '$1[已隐藏]')
    .replace(/<(?=\/?qqbot[-\s]|@!?[\w-]+>)/gi, '＜').trim();
}
export function pages(text: string, size = 850): string[] {
  const chars = Array.from(text);
  const out: string[] = [];
  for (let pos = 0; pos < chars.length;) {
    let end = Math.min(pos + size, chars.length);
    if (end < chars.length) {
      for (let i = end - 1; i > pos + size * 0.65; i--) {
        if (chars[i] === '\n') { end = i + 1; break; }
      }
    }
    out.push(chars.slice(pos, end).join(''));
    pos = end;
  }
  return out.length ? out : ['（无文字）'];
}
export function command(text: string) {
  const [name, arg = ''] = text.trim().replace(/^／/, '/').split(/\s(.*)/s);
  return { name: name.toLowerCase(), arg: arg.trim() };
}
export function duration(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s} 秒`;
}
export function stamp(ms: number) {
  const time = new Date(ms);
  const now = new Date();
  const num = (value: number) => String(value).padStart(2, '0');
  const day = time.toDateString() === now.toDateString() ? '今天' :
    (time.getFullYear() !== now.getFullYear() ? time.getFullYear() + '年' : '') +
    (time.getMonth() + 1) + '月' + time.getDate() + '日';
  return day + ' ' + num(time.getHours()) + ':' + num(time.getMinutes());
}
export function problem(error: unknown, fallback = '操作失败，请查看电脑端的诊断信息。'): string {
  return error instanceof PublicError ? error.message : fallback;
}
