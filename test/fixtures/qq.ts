import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';

export const appId = '123456789';
export const appSecret = 'fixture-'.repeat(4);
export const token = 'loopback-access-token';
export const c2c = (id: string, content: string) => ({
  op: 0, t: 'C2C_MESSAGE_CREATE', d: { id, timestamp: new Date().toISOString(), content, author: { user_openid: 'owner' } },
});
export const group = (id: string, content: string) => ({
  op: 0, t: 'GROUP_AT_MESSAGE_CREATE', d: { id, timestamp: new Date().toISOString(), content, group_openid: 'group1',
    author: { member_openid: 'player' } },
});
export async function until(predicate: () => boolean, timeout = 6000) {
  for (let i = 0; i < timeout / 20; i++) {
    if (predicate()) return;
    await wait(20);
  }
  assert.fail('Timed out waiting for local QQ fixture');
}

type Post = { route?: string; auth?: string; content: string; msg_id: string; msg_seq: number; msg_type: number };

export async function fakeQQ() {
  const sent: Post[] = [];
  let credentials: unknown;
  let gatewayAuth: unknown;
  const server = createServer(async (req, res) => {
    let content = '';
    for await (const chunk of req) content += chunk;
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/app/getAppAccessToken') {
      credentials = JSON.parse(content);
      res.end(JSON.stringify({ access_token: token, expires_in: '7200' }));
    } else if (req.url === '/gateway') {
      gatewayAuth = req.headers.authorization;
      res.end(JSON.stringify({ url: 'ws://127.0.0.1:' + port + '/gateway/socket' }));
    } else {
      sent.push({ ...JSON.parse(content), route: req.url, auth: req.headers.authorization });
      res.end(JSON.stringify({ id: 'post-' + sent.length, timestamp: Date.now() }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const port = addr.port;
  const url = 'http://127.0.0.1:' + port;
  const options = { appId, appSecret, baseUrl: url, tokenBaseUrl: url, intents: 1 << 25, reconnect: { maxAttempts: 3, delays: [10] } };
  return { server, options, sent, credentials: () => credentials, gatewayAuth: () => gatewayAuth,
    close() { server.close(); server.closeAllConnections(); } };
}
