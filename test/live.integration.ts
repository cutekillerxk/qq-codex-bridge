/**
 * Opt-in smoke test. Only the QQ side is loopback. A real, logged-in Codex
 * processes a temporary test file and consumes a few model calls.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { QQBot } from '@tencent-connect/qqbot-nodejs';
import { signValidationResponse } from '@tencent-connect/qqbot-nodejs/protocol';
import { Bridge } from '../src/bridge.ts';
import { Codex, removeEmptyTempDir } from '../src/codex.ts';
import { settingsFrom } from '../src/config.ts';
import { type Engine } from '../src/core.ts';
import { WEBHOOK_PATH, LoopbackWebhook, sender, wire } from '../src/qq.ts';
import { findCodex, Rpc, samePath } from '../src/rpc.ts';
import { Store } from '../src/store.ts';
import { appId, appSecret, fakeQQ, c2c, group, until } from './fixtures/qq.ts';

const mock = await fakeQQ();
const dir = mkdtempSync(join(tmpdir(), 'qqcodex-live-check-'));
const file = join(dir, 'radio.txt');
const marker = 'RADIO-' + randomBytes(4).toString('hex');
writeFileSync(file, marker);
const settings = settingsFrom({ appId, projects: { 验收: dir }, localHistory: true, timeoutMinutes: 2 }, { secret: appSecret }, {});
const codex = new Codex(settings);
const store = new Store();
const webhook = new LoopbackWebhook(appId);
const bot = new QQBot({ ...mock.options, transport: 'webhook', webhook: { port: 0, path: WEBHOOK_PATH, server: webhook } });
const threads: string[] = [];
let started = 0;
const engine: Engine = {
  work: task => codex.work({
    ...task,
    onThread(id) { threads.push(id); task.onThread?.(id); },
    onSteer(steer) { task.onSteer?.(steer); started++; },
  }),
  list: path => codex.list(path),
  detail: (path, id, cursor) => codex.detail(path, id, cursor),
  peek: (path, id) => codex.peek(path, id),
  repair: (path, id) => codex.repair(path, id),
};
const bridge = new Bridge(settings, store, engine, sender(bot, appId));
wire(bot, m => bridge.handle(m));
const run = bot.start();

async function push(event: ReturnType<typeof c2c> | ReturnType<typeof group>) {
  const body = JSON.stringify(event);
  const ts = String(Math.floor(Date.now() / 1000));
  const signature = signValidationResponse({ plainToken: body, eventTs: ts, botSecret: appSecret }).signature;
  const res = await fetch('http://127.0.0.1:' + webhook.port + WEBHOOK_PATH, {
    method: 'POST', body, headers: { 'x-bot-appid': appId, 'x-signature-timestamp': ts, 'x-signature-ed25519': signature },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { op: 12, d: 0 });
}
async function expect(id: string, regex: RegExp, timeout = 15_000) {
  await until(() => mock.sent.some(s => s.msg_id === id && regex.test(s.content)), timeout);
  console.log('通过  ' + id);
}

// A fresh client must be able to open this exact thread without the QQ-only -c profile.
async function checkDesktop(threadId: string, turns: number) {
  const rpc = new Rpc(findCodex(process.env.QQ_TEST_DESKTOP_EXE), dir, [
    'features.apps=false', 'features.hooks=false', 'features.plugins=false', 'features.computer_use=false',
    'features.shell_snapshot=false', 'web_search="disabled"',
  ]);
  try {
    const version = await rpc.initialize();
    const context = await rpc.request<{
      thread: { id: string; cwd: string }; sandbox: { type: string; networkAccess: boolean };
      activePermissionProfile?: { id: string };
    }>('thread/resume', { threadId, excludeTurns: true });
    assert.equal(context.thread.id, threadId);
    assert.ok(samePath(context.thread.cwd, dir));
    assert.equal(context.activePermissionProfile?.id, ':read-only');
    assert.equal(context.sandbox.type, 'readOnly');
    assert.equal(context.sandbox.networkAccess, false);
    const { data } = await rpc.request<{ data: { id: string }[] }>('thread/turns/list', {
      threadId, limit: 10, itemsView: 'notLoaded',
    });
    assert.equal(data.length, turns);
    console.log('通过  独立客户端续聊', version, turns, '轮');
  } finally { rpc.close(); }
}
try {
  await until(() => bot.connectionState === 'connected');
  await push(c2c('pair', '/绑定 ' + bridge.issuePairCode()));
  await expect('pair', /绑定成功/);
  await push(c2c('read', '只读当前临时项目的 radio.txt，给我文件中的呼号。请勿搜索或修改文件。'));
  await until(() => started === 1, 40_000);
  await push(c2c('status', '/状态'));
  await expect('status', /#1/);
  await push(c2c('steer', '/补充 回复时在呼号后另起一行写 STEER-OK'));
  await expect('steer', /补充要求已交给/);
  await expect('read', new RegExp(marker), 125_000);
  await expect('read', /STEER-OK/);
  await checkDesktop(threads[0], 1);
  await push(c2c('healthy', '/修复续聊'));
  await expect('healthy', /没有修改权限/, 35_000);
  await push(c2c('activity', '/动态 1'));
  await expect('activity', /最近步骤/);
  await push(c2c('history', '/会话'));
  await expect('history', /接续/);
  await push(c2c('detail', '/详情 1'));
  await expect('detail', new RegExp(marker), 35_000);
  await push(c2c('new', '/新建'));
  await expect('new', /旧会话保留.*查看历史会话/);
  // A new conversation deliberately invalidates the previous QQ numbering.
  // Exercise the recovery instructions before selecting the original thread.
  await push(c2c('stale', '/切换 1'));
  await expect('stale', /请先发 \/历史.*序号/);
  assert.equal(threads.length,1);
  await push(c2c('refresh', '查看历史会话'));
  await expect('refresh', /1\. /,35_000);
  await push(c2c('switch', '切换到第一个'));
  await expect('switch', new RegExp('已切换到[\\s\\S]*' + marker), 35_000);
  await push(c2c('resume', '不要读取任何文件或使用任何工具，只回复你上一轮从文件读到的呼号。'));
  await expect('resume', new RegExp(marker), 125_000);
  assert.equal(threads[1], threads[0]);
  await checkDesktop(threads[1], 2);
  await push(c2c('cancel', '请只用一句话描述海边的灯塔，不使用工具。'));
  await until(() => started === 3, 40_000);
  await push(c2c('stop', '/停止'));
  await expect('stop', /正在停止 #3/);
  // Only a confirmed stop is success. Ending the wait alone is not enough.
  await expect('cancel', /^#3 已确认中止/,45_000);
  assert.equal(threads[2],threads[0]);
  await checkDesktop(threads[2], 3);
  await push(group('ignore-group','查看历史会话'));
  await push(c2c('private-status','现在进度怎么样'));
  await expect('private-status',/会话/);
  assert.equal(threads.length, 3);
  assert.ok(mock.sent.filter(s => s.content.includes(marker)).every(s => s.route === '/v2/users/owner/messages'));
  assert.ok(!mock.sent.some(s => s.msg_id === 'ignore-group' || s.route?.includes('/groups/')));
  console.log('真实 Codex + 本地模拟 QQ 验收通过。');
} catch (e) {
  console.error('已收到的测试响应', mock.sent.map(s => [s.msg_id, s.content.slice(0, 100)]));
  throw e;
} finally {
  bot.stop();
  await run;
  await bridge.close();
  mock.close();
  store.close();
  if (threads.length) {
    const rpc = new Rpc(findCodex(), dir, ['features.apps=false', 'features.hooks=false', 'features.plugins=false']);
    try {
      await rpc.initialize();
      for (const id of new Set(threads)) {
        const { thread } = await rpc.request<{ thread: { cwd: string } }>('thread/read', { threadId: id });
        if (samePath(thread.cwd, dir)) await rpc.request('thread/archive', { threadId: id });
      }
    } finally { rpc.close(); }
  }
  unlinkSync(file);
  await removeEmptyTempDir(dir);
}
