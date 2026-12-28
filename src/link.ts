import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Message, Send } from './core.ts';
import type { Store } from './store.ts';
import { qqError } from './qq.ts';

type State = 'starting' | 'ready' | 'disconnected' | 'resumed' | 'stopped';
const key = 'diagnostic:link';
const limit = 60 * 60_000;

/** Optional commissioning check. Persist counts only, never QQ IDs, messages or login credentials. */
export class LinkCheck {
  private store: Store;
  private data = {
    state: 'starting' as State, started: Date.now(), updated: Date.now(), bound: false,
    c2cIn: 0, c2cSent: 0, failedSends: 0, lastError: 0,
    workReplies: 0, samplePassed: false,
  };
  constructor(store: Store) {
    this.store = store;
    this.save();
  }
  private save() {
    // Diagnostics cannot interrupt the delivery path.
    try {
      this.data.updated = Date.now();
      if (this.data.updated - this.data.started >= limit) return;
      this.data.bound = !!this.store.get('owner');
      this.store.put(key, this.data);
    } catch { /* no diagnostic record if storage is unavailable */ }
  }
  state(value: State) { this.data.state = value; this.save(); }
  error(e: unknown) {
    const code = qqError(e).match(/（(\d{3,9})）/)?.[1];
    this.data.lastError = code ? Number(code) : -1;
    this.save();
  }
  inbound(m: Message) {
    if (m.kind === 'c2c') this.data.c2cIn++;
    else return;
    this.save();
  }
  observe(send: Send): Send {
    return async (m, text, seq) => {
      try { await send(m, text, seq); }
      catch (e) { this.data.failedSends++; this.error(e); throw e; }
      if (m.kind === 'c2c') {
        this.data.c2cSent++;
        if (/^#\d+ 完成 ·/.test(text)) {
          this.data.workReplies++;
          if (text.includes('Q7-LANTERN')) this.data.samplePassed = true;
        }
      }
      this.save();
    };
  }
}

export function linkReport(dir: string): string {
  const file = join(dir, 'state.sqlite');
  if (!existsSync(file)) return '尚未启动联调。';
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const row = db.prepare('SELECT value FROM kv WHERE key=?').get(key);
    if (!row) return '尚未启动联调。';
    const data = JSON.parse(String(row.value));
    if (Date.now() - data.started >= limit) return '上次联调的 60 分钟观察期已结束。';
    const states: Record<State, string> = { starting: '连接中', ready: '已就绪', disconnected: '已断线', resumed: '已重连', stopped: '已停止' };
    const counts = (a: unknown) => Number.isSafeInteger(a) ? a : 0;
    return [
      '最后事件  ' + new Date(data.updated).toISOString() + '  ' + (Object.hasOwn(states, data.state) ? states[data.state as State] : '未知'),
      '绑定  ' + (data.bound ? '完成' : '等待主人私聊'),
      '单聊  收到 ' + counts(data.c2cIn) + '  腾讯受理回复 ' + counts(data.c2cSent),
      'Codex  完成回复 ' + counts(data.workReplies) + '  示例呼号 ' + (data.samplePassed ? '通过' : '待验证'),
      '发送失败  ' + counts(data.failedSends) + '  最近异常码 ' + counts(data.lastError),
    ].join('\n');
  } finally { db.close(); }
}
