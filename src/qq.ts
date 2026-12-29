import { createServer, type Server } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import {
  ApiError, GatewayError, QQBot, type QQBotInboundMessage, type SendMessageOptions,
  type WebhookRequestHandler, type WebhookServerAdapter,
} from '@tencent-connect/qqbot-nodejs';
import { digest, PublicError, type Message, type Settings, type Send } from './core.ts';

export const WEBHOOK_PATH = '/qqbot/webhook';
const official = 'https://api.bot.qq.com';
const sandbox = 'https://sandbox.api.sgroup.qq.com';
const validId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,160}$/.test(id);

export function qqTime(value: unknown) {
  if (typeof value === 'string' && !/^\d+$/.test(value)) return Date.parse(value);
  const n = Number(value);
  return n < 1e12 ? n * 1000 : n;
}

export function normalize(msg: QQBotInboundMessage): Message | undefined {
  if (msg.author?.isBot || !validId(msg.author?.id) || !msg.messageId || typeof msg.messageId !== 'string') return;
  if (msg.kind !== 'c2c' || msg.rawEventType !== 'C2C_MESSAGE_CREATE' || msg.groupOpenid != null) return;
  const time = qqTime(msg.timestamp);
  if (!Number.isFinite(time)) return;
  const text = typeof msg.content === 'string' ? msg.content.trim() : '';
  return { kind: 'c2c', sender: msg.author.id, id: msg.messageId, time, text };
}

export function qqError(error: unknown): string {
  if (error instanceof PublicError) return error.message;
  if (error instanceof GatewayError) {
    if (error.closeCode === 4914) return 'QQ 连接被拒绝（4914），请核对机器人是否仅允许沙箱、是否已上线。';
    if (error.closeCode === 4915) return 'QQ 连接被拒绝（4915），请核对机器人状态。';
    return 'QQ 网关连接失败，请检查网络与机器人权限。';
  }
  if (error instanceof ApiError) {
    const code = Number(error.bizCode) || Number(error.httpStatus) || 0;
    return `QQ 接口错误（${code}），请检查机器人权限、沙箱设置、IP 白名单及回复时效。`;
  }
  const message = error instanceof Error ? error.message : '';
  if (/100016|100007|10004\b/.test(message)) return 'QQ 验证失败，请核对机器人 AppID、AppSecret 和应用状态。';
  if (/100001/.test(message)) return '请求凭证过于频繁，请稍后重试。';
  if (/EADDRINUSE/.test(message)) return 'Webhook 本地端口已被占用。';
  return 'QQ 连接异常，请检查网络及应用配置。';
}

export function sender(bot: Pick<QQBot, 'send' | 'tokenManager'>, appId: string, pause = (ms: number) => delay(ms)): Send {
  return async (m, content, seq) => {
    if (m.kind !== 'c2c' || m.group != null) throw new PublicError('只允许回复机器人私聊。');
    const targetId = m.sender;
    if (!m.id || !validId(targetId)) throw new PublicError('缺少 QQ 回复标识，未发送。');
    const payload: SendMessageOptions = { target: { scope: 'c2c', targetId, msgId: m.id },
      msgType: 0, content, extra: { msg_seq: seq } };
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await bot.send(payload);
        const code = Number(res.err_code ?? res.code);
        if (code) throw new ApiError('QQ business error', 200, '', code);
        return;
      } catch (e) {
        const code = e instanceof ApiError ? Number(e.bizCode) : 0;
        if (attempt < 2 && code === 40011027 && !refreshed) {
          bot.tokenManager.clearCache(appId);
          refreshed = true;
        } else if (attempt < 2 && code >= 50000000 && code < 60000000) {
          await pause(1000 * 2 ** attempt + Math.floor(Math.random() * 250));
        } else throw new PublicError(qqError(e) + ' 私聊结果可发 /结果 取回。');
        // Retain the exact same passive msg_id and msg_seq on every retry.
      }
    }
  };
}

/** A one-shot active C2C message. It never borrows a previous msg_id, uses
 * a recall slot or retries a POST whose acceptance is uncertain. */
export async function sendOwnerUpdate(bot:Pick<QQBot,'send'>, targetId:string, owner:string, content:string) {
  if (!validId(targetId) || digest('c2c\0'+targetId)!==owner || !content.trim()) {
    throw new PublicError('推送目标未通过主人校验。');
  }
  try {
    const res=await bot.send({target:{scope:'c2c',targetId},msgType:0,content});
    const code=Number(res.err_code)||Number(res.code);
    if (code) throw new ApiError('Active C2C rejected',200,'',code);
    if (typeof res.id!=='string' || !res.id) throw new PublicError('未确认 QQ 主动消息回执，本轮不重复发送。');
  } catch (e) {
    if (e instanceof PublicError) throw e;
    const code=e instanceof ApiError ? Number(e.bizCode)||Number(e.httpStatus)||0 : 0;
    if (code===40034105) throw new PublicError('QQ 拒绝主动消息（40034105）。请检查机器人权限和 QQ 的“允许主动发送”。');
    if (code===40034100) throw new PublicError('QQ 主动消息达到频率或额度上限（40034100）。');
    throw new PublicError(code?'QQ 主动消息发送失败（'+code+'）。':'未确认 QQ 主动消息回执，本轮不重复发送。');
  }
}

/** Limit size and lifetime before invoking the Tencent SDK's signature verifier on the original bytes. */
export class LoopbackWebhook implements WebhookServerAdapter {
  private server?: Server;
  private appId: string;
  constructor(appId: string) { this.appId = appId; }
  get port() {
    const address = this.server?.address();
    return typeof address === 'object' && address ? address.port : undefined;
  }
  async listen(port: number, path: string, handler: WebhookRequestHandler) {
    const server = createServer({ requestTimeout: 10_000, headersTimeout: 10_000 }, async (req, res) => {
      const reject = (status: number) => { res.writeHead(status, { Connection: 'close' }); res.end(); };
      if (req.method !== 'POST' || req.url !== path) return reject(404);
      if (req.headers['x-bot-appid'] && req.headers['x-bot-appid'] !== this.appId) return reject(403);
      try {
        let size = 0;
        const parts: Buffer[] = [];
        for await (const part of req) {
          size += part.length;
          if (size > 1024 * 1024) return reject(413);
          parts.push(part);
        }
        const body = Buffer.concat(parts);
        const event = JSON.parse(body.toString('utf8'));
        if (event?.op === 13) {
          const token = event.d?.plain_token;
          if (typeof token !== 'string' || !/^[A-Za-z0-9._:+=/-]{1,256}$/.test(token) ||
              !/^\d{10,13}$/.test(String(event.d?.event_ts))) return reject(400);
        } else {
          const ts = req.headers['x-signature-timestamp'];
          if (typeof ts !== 'string' || !/^\d{10,13}$/.test(ts) || Math.abs(Date.now() - qqTime(ts)) > 300_000) return reject(401);
        }
        const out = await handler({ body, headers: req.headers });
        res.writeHead(out.status, { 'Content-Type': 'application/json', ...out.headers });
        res.end(out.body);
      } catch { reject(400); }
    });
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve());
    });
  }
  close() { this.server?.close(); this.server?.closeAllConnections(); }
}

export function createQQ(settings: Settings): QQBot {
  return new QQBot({
    appId: settings.appId, appSecret: settings.secret,
    // SDK 1.1.0 predates the unified API origin. Set both origins explicitly.
    tokenBaseUrl: official, baseUrl: settings.sandboxQQ ? sandbox : official,
    intents: 1 << 25, transport: settings.transport,
    webhook: { port: settings.webhookPort, path: WEBHOOK_PATH, server: new LoopbackWebhook(settings.appId) },
  });
}

export function wire(bot: QQBot, handle: (m: Message) => Promise<void>) {
  bot.on('message', async (_ctx, msg) => {
    const m = normalize(msg);
    if (m) await handle(m);
  });
  bot.on('error', error => console.warn(qqError(error)));
  bot.on('disconnected', ev => console.warn(`QQ 连接已断开（${ev.code}）${ev.willReconnect ? '，正在自动重连。' : '。'}`));
  bot.on('resumed', () => console.log('QQ 网关已恢复。'));
}
