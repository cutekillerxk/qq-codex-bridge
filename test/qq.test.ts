import { test } from 'node:test';
import { mkdtempSync, rmdirSync, unlinkSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { appId, appSecret, token, group, c2c, until, fakeQQ } from './fixtures/qq.ts';
import { WebSocketServer, type WebSocket } from 'ws';
import { QQBot, ApiError, type QQBotInboundMessage } from '@tencent-connect/qqbot-nodejs';
import { signValidationResponse } from '@tencent-connect/qqbot-nodejs/protocol';
import { LoopbackWebhook, normalize, qqError, qqTime, sender, wire, WEBHOOK_PATH } from '../src/qq.ts';
import { Bridge } from '../src/bridge.ts';
import { settingsFrom } from '../src/config.ts';
import { Store } from '../src/store.ts';
import { LinkCheck, linkReport } from '../src/link.ts';
import { PublicError } from '../src/core.ts';
import type { Message, Task } from '../src/core.ts';

const msg: Message = { kind: 'c2c', sender: 'owner', id: 'message123', text: 'ok', time: Date.now() };

test('联调面板只读、无身份和正文、仅统计腾讯受理的答复，1 小时后失效', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const dir = mkdtempSync(join(tmpdir(), 'qq-link-test-'));
  assert.match(linkReport(dir), /尚未/);
  const store = new Store(dir);
  try {
    assert.match(linkReport(dir), /尚未/);
    const link = new LinkCheck(store);
    const a = { ...msg, text: '/绑定 DEMOCODE', sender: 'test-user-888' };
    const b: Message = { ...msg, kind: 'group', group: 'test-group-666' };
    const deliver = link.observe(async (_m, _text, seq) => {
      if (seq === 3) throw new PublicError('QQ 接口错误（40011027）测试错误，含私人信息');
    });
    link.state('ready');
    link.inbound(a);
    store.put('owner', 'test-owner-hash');
    await deliver(a, '绑定成功', 1);
    await deliver(a, '#1 完成 · 1 秒\nQ7-LANTERN private text', 2);
    link.inbound(b);
    await deliver(b, 'private room code', 1);
    await assert.rejects(deliver(b, 'private failed', 3));
    const report = linkReport(dir);
    assert.match(report, /绑定  完成/);
    assert.match(report, /单聊  收到 1  腾讯受理回复 2/);
    assert.doesNotMatch(report, /群聊/);
    assert.match(report, /示例呼号 通过/);
    assert.match(report, /发送失败  1  最近异常码 40011027/);
    const raw = JSON.stringify(store.get('diagnostic:link'));
    assert.doesNotMatch(report + raw, /test-owner|test-user|test-group|DEMOCODE|Q7-LANTERN|private|私人信息/);
    link.state('stopped');
    assert.match(linkReport(dir), /已停止/);
    t.mock.timers.tick(3_600_100);
    link.state('ready');
    assert.match(linkReport(dir), /已结束/);
  } finally {
    store.close();
    for (const file of readdirSync(dir)) if (/^(instance|state)\.sqlite(?:-journal)?$/.test(file)) unlinkSync(join(dir, file));
    rmdirSync(dir);
  }
});

test('腾讯 SDK 走本地 WebSocket，鉴权、配对、私聊、忽略群事件、断线恢复和重发去重', { timeout: 15_000 }, async () => {
  const mock = await fakeQQ();
  const wss = new WebSocketServer({ server: mock.server, path: '/gateway/socket' });
  let socket: WebSocket | undefined;
  const identify: { op: number; d: { token: string; intents: number; session_id: string } }[] = [];
  let sequence = 0;
  const send = (payload: object) => socket!.send(JSON.stringify({ ...payload, s: ++sequence }));
  wss.on('connection', ws => {
    socket = ws;
    ws.on('message', data => {
      const req = JSON.parse(data.toString());
      if (req.op === 2 || req.op === 6) {
        identify.push(req);
        send({ op: 0, t: req.op === 2 ? 'READY' : 'RESUMED', d: { session_id: 'local-session', user: { id: 'bot' } } });
      } else if (req.op === 1) ws.send(JSON.stringify({ op: 11 }));
    });
    ws.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 45_000 } }));
  });
  const bot = new QQBot(mock.options);
  const store = new Store();
  const tasks: string[] = [];
  const model = { work: async (task: Task) => { tasks.push(task.text); return '已完成测试'; }, list: async () => [], peek: async () => '' };
  const settings = settingsFrom({ appId }, { secret: appSecret }, {});
  const bridge = new Bridge(settings, store, model, sender(bot, appId));
  wire(bot, m => bridge.handle(m));
  const running = bot.start();
  try {
    await until(() => bot.connectionState === 'connected');
    assert.deepEqual(mock.credentials(), { appId, clientSecret: appSecret });
    assert.equal(mock.gatewayAuth(), 'QQBot ' + token);
    assert.equal(identify[0].d.token, 'QQBot ' + token);
    assert.equal(identify[0].d.intents, 1 << 25);
    send(c2c('c1', '/绑定 ' + bridge.issuePairCode()));
    await until(() => mock.sent.length >= 1);
    assert.match(mock.sent[0].content, /绑定成功/);
    const task = c2c('c2', '测试任务');
    send(task);
    await until(() => mock.sent.length >= 2);
    assert.deepEqual(tasks, ['测试任务']);
    assert.equal(mock.sent[1].route, '/v2/users/owner/messages');
    assert.equal(mock.sent[1].msg_id, 'c2');
    assert.equal(mock.sent[1].msg_seq, 1);
    assert.equal(mock.sent[1].msg_type, 0);
    assert.equal(mock.sent[1].auth, 'QQBot ' + token);
    socket!.terminate();
    await until(() => identify.length === 2 && bot.connectionState === 'connected');
    assert.equal(identify[1].op, 6);
    assert.equal(identify[1].d.session_id, 'local-session');
    send(task);
    send(group('g1','<@!12345> /群码'));
    send({ ...group('g2', '查看历史会话'), t: 'GROUP_MESSAGE_CREATE' });
    send(group('g3','/任务 不应执行'));
    send(c2c('c3','怎么用'));
    await until(()=>mock.sent.length>=3);
    assert.deepEqual(mock.sent.map(m=>m.msg_id),['c1','c2','c3']);
    assert.ok(mock.sent.every(m=>m.route==='/v2/users/owner/messages'));
    await assert.rejects(sender(bot,appId)({...msg,kind:'group',group:'group1'},'blocked',1),/只允许/);
    assert.equal(mock.sent.length,3);
    assert.deepEqual(tasks, ['测试任务']);
  } finally {
    bot.stop();
    await running;
    await bridge.close();
    store.close();
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    mock.close();
  }
});

test('腾讯 SDK Webhook 本地验签、回调校验、ACK 及无效消息拒绝', { timeout: 10_000 }, async () => {
  const mock = await fakeQQ();
  const webhook = new LoopbackWebhook(appId);
  const bot = new QQBot({ ...mock.options, transport: 'webhook', webhook: { path: WEBHOOK_PATH, port: 0, server: webhook } });
  const received: Message[] = [];
  wire(bot, async m => { received.push(m); });
  const running = bot.start();
  try {
    await until(() => bot.connectionState === 'connected');
    const path = 'http://127.0.0.1:' + webhook.port + WEBHOOK_PATH;
    const post = (body: string, headers: Record<string, string> = {}) => fetch(path, { method: 'POST', body, headers: { 'X-Bot-Appid': appId, ...headers } });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const validation = await post(JSON.stringify({ op: 13, d: { plain_token: 'challenge', event_ts: timestamp } }));
    assert.equal(validation.status, 200);
    assert.deepEqual(await validation.json(), signValidationResponse({ plainToken: 'challenge', eventTs: timestamp, botSecret: appSecret }));
    const body = JSON.stringify(c2c('c3', '你好，机器人'));
    const sign = (ts: string) => ({ 'x-signature-timestamp': ts,
      'x-signature-ed25519': signValidationResponse({ plainToken: body, eventTs: ts, botSecret: appSecret }).signature });
    assert.equal((await post(body)).status, 401);
    assert.equal((await post(body, sign('1234567890'))).status, 401);
    assert.equal((await post(body, { ...sign(timestamp), 'X-Bot-Appid': 'other' })).status, 403);
    assert.equal((await post(body + ' ', sign(timestamp))).status, 401);
    assert.equal((await post(JSON.stringify({ op: 13, d: { plain_token: body, event_ts: timestamp } }))).status, 400);
    assert.equal(received.length, 0);
    const res = await post(body, sign(timestamp));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { op: 12, d: 0 });
    await until(() => received.length === 1);
    assert.equal(received[0].text, '你好，机器人');
  } finally { bot.stop(); await running; webhook.close(); mock.close(); }
});

test('只有可重试状态才重试，同一 msg_id 和 msg_seq 不变', async () => {
  const calls: object[] = [];
  const bot = new QQBot({ appId, appSecret });
  let cleared = 0;
  bot.tokenManager.clearCache = () => { cleared++; };
  bot.send = async params => {
    calls.push(structuredClone(params));
    if (calls.length === 1) throw new ApiError('retry', 401, '', 40011027);
    if (calls.length === 2) throw new ApiError('retry', 502, '', 50010000);
    return { id: 'ok', timestamp: Date.now() };
  };
  const deliver = sender(bot, appId, async () => {});
  await deliver(msg, '测试', 2);
  assert.equal(cleared, 1);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[0], calls[2]);
  let n = 0;
  bot.send = async () => { n++; return { id: '', timestamp: 0, err_code: 40034005 }; };
  await assert.rejects(deliver(msg, '失败', 1), /40034005/);
  assert.equal(n, 1);
  await assert.rejects(deliver({ ...msg, id: '' }, '失败', 1), /未发送/);
  assert.equal(n, 1);
});

test('只接收 C2C，即使群里 @ 也不回复，不使用昵称授权', () => {
  const m = { rawEventType: 'C2C_MESSAGE_CREATE', kind: 'c2c', author: { id: 'a', name: 'owner' }, messageId: 'm', content: ' 你好 ', timestamp: '2026-01-01T00:00:00Z' } as QQBotInboundMessage;
  assert.equal(normalize(m)?.sender, 'a');
  assert.equal(normalize(m)?.text, '你好');
  assert.equal(qqTime('1767225600'), normalize(m)?.time);
  assert.equal(normalize({ ...m, kind: 'dm' }), undefined);
  assert.equal(normalize({ ...m, kind: 'group', rawEventType:'GROUP_AT_MESSAGE_CREATE', groupOpenid:'g' }), undefined);
  assert.equal(normalize({ ...m, author: { id: 'a', isBot: true } }), undefined);
  assert.equal(normalize({ ...m, groupOpenid: 'g' }), undefined);
  assert.equal(normalize({ ...m, kind: 'group', rawEventType: 'GROUP_MESSAGE_CREATE', groupOpenid: 'g' }), undefined);
  assert.equal(normalize({ ...m, author: { id: 'bad/target' } }), undefined);
  assert.doesNotMatch(qqError(new Error('private trace including ' + appSecret)), new RegExp(appSecret));
});
