import { randomBytes, timingSafeEqual } from 'node:crypto';
import { clean, command, digest, problem, trimTo, type Engine, type Message, type Reply, type Send, type Settings } from './core.ts';
import { Store } from './store.ts';
import { Work } from './work.ts';
import { pushCommand, quickHelp } from './private-language.ts';
import type { ReplyPush } from './reply-push.ts';

const HELP = [
  'QQ × Codex · 仅限已绑定私聊',
  '/历史 看会话标题，/搜索 关键词 查标题、开场提问或项目。/上一页、/下一页 翻页。',
  '说“查看收藏”“收藏当前会话”“回到上一个会话”快速找回原对话。',
  '/详情 2 预览第 2 条，不切换。/返回 回到原列表。/更早 看更早的记录。',
  '/切换 2 获取摘要，接着直接发文字。/上下文 看当前摘要，/分支 2 从副本继续。',
  '开启自动连接后，切换到桌面会话可直接续聊，使用原权限和工具。/退出接续 恢复工作台权限。',
  '工作台「Codex → QQ 私聊推送」可自动发送当前会话的新回复。说“推送状态”“暂停推送”“恢复推送”管理。',
  '/状态 查进度，/补充 内容 调整当前任务，/停止 请求停止并清空队列。桌面接续时只停止等待。',
  '/动态 看最近操作，/动态 12 看任务步骤。',
  '/排队 内容 追加下一轮，/队列 查看，/清队列 取消排队。',
  '“查看结果”看当前会话，/结果 取项目最近结果，/任务记录 查任务号，/结果 12 2 取第 12 号任务第 2 页。',
  '/新建 换新会话，/项目 列出可用目录，/项目 名称 切换。',
  '/修复续聊 检查当前会话的旧版 QQ 临时权限，不发送模型请求。',
].join('\n');

const windowMs = 10 * 60_000;

class RateLimit {
  private windows = new Map<string, { started: number; n: number }>();
  ok(key: string, count: number, interval: number) {
    const now = Date.now();
    let bucket = this.windows.get(key);
    if (!bucket || now - bucket.started >= interval) {
      if (this.windows.size >= 1500) {
        for (const [id, old] of this.windows) if (now - old.started >= 60_000) this.windows.delete(id);
        if (this.windows.size >= 1500 && !bucket) return false;
      }
      bucket = { started: now, n: 0 };
      this.windows.set(key, bucket);
    }
    return ++bucket.n <= count;
  }
}

function matchPair(actual: string, expected: string) {
  return /^[a-f0-9]{12}$/i.test(actual) && timingSafeEqual(Buffer.from(actual.toUpperCase()), Buffer.from(expected));
}

export class Bridge {
  private store: Store;
  private settings: Settings;
  private send: Send;
  private log?: Pick<Console,'log'|'warn'|'error'>;
  readonly work?: Work;
  push?:ReplyPush;
  private pairing?: { value: string; expires: number };
  private rate = new RateLimit();
  private closing = false;
  private pending = new Set<Promise<void>>();

  constructor(settings: Settings, store: Store, engine: Engine, send: Send, log?: Pick<Console,'log'|'warn'|'error'>) {
    this.store = store;
    this.settings = settings;
    if (settings.workEnabled) this.work = new Work(settings, store, engine);
    this.send = send;
    this.log = log;
  }
  get bound() { return !!this.store.get<string>('owner'); }
  private get pausedHint() {
    return this.settings.unavailableProjects?.length
      ? '项目目录不可用，任务已暂停。请在电脑端「项目与权限」中重新选择目录。'
      : '私聊任务已暂停。请在电脑端「项目与权限」中启用。';
  }
  get pendingCount() { return this.pending.size; }
  get pair() { return !this.bound && this.pairing && this.pairing.expires > Date.now() ? this.pairing : undefined; }
  issuePairCode(): string | undefined {
    if (this.bound) return;
    this.pairing = { value: randomBytes(6).toString('hex').toUpperCase(), expires: Date.now() + windowMs };
    return this.pairing.value;
  }

  private replyTo(m: Message): Reply {
    let n = 0;
    let failed = false;
    let delivery: ReturnType<NonNullable<Reply['delivery']>>='unknown';
    let chain = Promise.resolve();
    const reply:Reply = text => {
      if (this.closing || n >= 4) { failed=true; delivery='unknown'; return Promise.resolve(); }
      const seq = ++n;
      const safe = trimTo(clean(text, [this.settings.secret]), 1100);
      chain = chain.then(async () => {
        if (this.closing) { failed=true; delivery='unknown'; return; }
        if (Date.now() - m.time >= 59 * 60_000) { failed=true; delivery='expired'; return; }
        try { await this.send(m, safe || '（无文字）', seq); delivery='accepted'; }
        catch (error) { failed=true; delivery='failed'; this.log?.warn(problem(error, 'QQ 回复未送达，工作结果可用 /结果 取回。')); }
      });
      return chain;
    };
    reply.failed=()=>failed;
    reply.delivery=()=>delivery;
    return reply;
  }

  handle(m: Message): Promise<void> {
    if (this.closing || !m.id || !m.sender || !Number.isFinite(m.time) ||
        Date.now() - m.time > windowMs || m.time - Date.now() > 120_000) return Promise.resolve();
    // Reject non-private envelopes before pairing, de-duplication or constructing a reply.
    if (m.kind !== 'c2c' || m.group != null) return Promise.resolve();
    const reply = this.replyTo(m);
    const done = this.route(m, reply).catch(async error => {
      this.log?.error(problem(error, '消息处理失败，已隐藏内部错误详情。'));
      await reply(problem(error));
    });
    this.pending.add(done);
    void done.finally(() => this.pending.delete(done));
    return done;
  }

  private async route(m: Message, reply: Reply) {
    const raw = m.text.trim();
    const { name, arg } = command(raw);
    const user = digest(m.kind + '\0' + m.sender);
    if (!this.rate.ok(user, 18, 10_000)) return;
    const owner = this.store.get<string>('owner');
    if (!owner) {
      if (name !== '/绑定' && name !== '/pair') {
        if (this.rate.ok('welcome', 5, 60_000) && this.store.accept(m)) await reply('请在电脑打开「QQ 机器人 → 私聊绑定」，在这里发送以 /绑定 开头的整行指令，保留空格。不要发送 AppSecret。');
        return;
      }
      if (!this.rate.ok('pair', 12, 60_000) || !this.store.accept(m)) return;
      if (!this.pairing || Date.now() >= this.pairing.expires || !matchPair(arg, this.pairing.value)) {
        return reply('配对码不正确或已过期。打开电脑的「QQ 机器人 → 私聊绑定」，有旧码点「刷新配对码」，没有码点「生成配对码」。只在这里发送最新的整行指令，不要发送 AppSecret。');
      }
      this.store.put('owner', user);
      this.pairing = undefined;
      this.log?.log('主人私聊已绑定。');
      if (!this.work) return reply('绑定成功。'+this.pausedHint);
      return reply(this.settings.localHistory
        ? '绑定成功。直接说“查看历史会话”，或告诉我你想做什么。说“怎么用”看例子。'
        : '绑定成功。发“怎么用”查看试聊方法，或直接提问。试聊无需开启历史会话。');
    }
    if (user !== owner || !this.store.accept(m)) return;
    if (!raw) return reply('目前仅支持文字。');
    if (raw.length > 8000) return reply('这条消息过长，请拆成更短的文字。');
    const control=pushCommand(raw);
    this.push?.ownerMessage(m,control);
    if (control) {
      if (!this.push) return reply('工作台尚未开启推送。请先开启会话历史，再到电脑的「Codex」页打开“自动推送当前会话的新回复”并保存。');
      const status=this.push.status();
      const text=status.state==='paused'?'已暂停桌面推送。说“恢复推送”可重新开启。':
        (status.state==='starting'?'已开启桌面推送，正在核对当前会话。':
          '桌面推送 · '+status.label.replace(/[。！]$/u,'')+'。')+
        '\n只跟随“QQ 当前”，预览不会切换。说“暂停推送”可暂停。';
      return reply(text+(status.storageIssue?'\n收件地址未能加密保存，重启后请再发一次“推送状态”。':''));
    }
    if (name==='帮助' && !arg) return reply(this.work ? quickHelp(this.settings.localHistory) : this.pausedHint);
    switch (name) {
      case '/帮助': case '/help': return reply(HELP);
      case '/绑定': case '/pair': return reply('此私聊已绑定。');
    }
    if (!this.work) return reply(this.pausedHint);
    return this.work.privateMessage(name, arg, raw, reply);
  }

  async close() {
    this.closing = true;
    this.push?.close();
    this.work?.close();
    await Promise.allSettled(this.pending);
  }
}
