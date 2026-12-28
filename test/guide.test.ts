import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Bridge } from '../src/bridge.ts';
import { appDir, sampleDir, settingsFrom } from '../src/config.ts';
import { type Dialogue, type Engine, type Task, VERSION } from '../src/core.ts';
import { spoken } from '../src/private-language.ts';
import { Store } from '../src/store.ts';

const guide = readFileSync(join(appDir, 'README.md'), 'utf8').replaceAll('\r\n', '\n');
const setup = readFileSync(join(appDir, 'docs/qq-bot-setup.md'), 'utf8').replaceAll('\r\n', '\n');
const messages = [...guide.matchAll(/^```text\n([^\n]+)\n```$/gm)].map(m => m[1]);

test('从注册到绑定的目录与排错文档指向有效的 README 小节', () => {
  // The guide uses plain-text headings. Compare the links with their GitHub fragments.
  const sections = new Set([...guide.matchAll(/^#{1,6} +(.+)$/gm)].map(m =>
    m[1].trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N} _-]/gu, '').replaceAll(' ', '-')));
  for (const name of ['README.md', 'docs/qq-bot-setup.md', 'docs/配置与排错.md', 'docs/开发与验收.md']) {
    const doc = readFileSync(join(appDir, name), 'utf8');
    const refs = [...doc.matchAll(/\]\((\.\.\/README\.md)?#([^)]+)\)/g)]
      .filter(m => name === 'README.md' || m[1]);
    assert.ok(refs.length, name);
    for (const [, , id] of refs) assert.ok(sections.has(decodeURIComponent(id)), name + ' → #' + id);
  }
});

test('六步教程与工作台的步骤、官网入口和已验收的私聊示例保持一致', () => {
  const web = readFileSync(join(appDir, 'web/qq-guide.js'), 'utf8');
  const native = readFileSync(join(appDir, 'desktop/Window.cs'), 'utf8');
  const headings = [...setup.matchAll(/^## (\d) (\S+)$/gm)].map(m => m[1] + '-' + m[2]);
  assert.equal(headings.length, 6);
  assert.deepEqual(headings, [...web.matchAll(/name:'([^']+)', where:/g)].map((m,i) => (i+1)+'-'+m[1]));
  for (const id of headings) assert.ok(setup.includes('](#'+id+')'), id);
  assert.ok(guide.includes('](docs/qq-bot-setup.md)'));
  const urls = [
    'https://q.qq.com/#/apps',
    'https://q.qq.com/#/app/bot',
    'https://github.com/cutekillerxk/qq-codex-bridge/blob/main/docs/qq-bot-setup.md',
  ];
  for (const url of urls.slice(0,2)) assert.ok(setup.includes(']('+url+')'), url);
  assert.deepEqual([...web.matchAll(/'https:\/\/[^']+'/g)].map(m=>m[0].slice(1,-1)), urls);
  for (const url of urls) assert.ok(native.includes('return "'+url+'";'), url);
  assert.deepEqual([...setup.matchAll(/^```text\n([^\n]+)\n```$/gm)].map(m=>m[1]), messages.slice(0,2));
  for (const text of messages.slice(0,2)) assert.ok(web.includes(text), text);
});

test('首页下载、升级和校验教程指向本版的三份附件', () => {
  const dev = readFileSync(join(appDir, 'docs/开发与验收.md'), 'utf8');
  const repo = 'https://github.com/cutekillerxk/qq-codex-bridge/releases/';
  const names = ['QQ-Codex-Bridge-' + VERSION + '.zip', 'QQ-Codex-Bridge-' + VERSION + '-source.zip', 'SHA256SUMS.txt'];
  const urls = new Set(names.map(name => repo + 'download/v' + VERSION + '/' + name));
  assert.ok(guide.includes('下载 Windows x64 便携版 ' + VERSION));
  for (const doc of [guide, dev]) {
    assert.ok(doc.includes('](' + repo + 'tag/v' + VERSION + ')'));
    for (const name of names) assert.ok(doc.includes(name), name);
  }
  const links = [...guide.matchAll(/\]\(([^)]+\/releases\/download\/[^)]+)\)/g)].map(m => m[1]);
  assert.deepEqual(new Set(links), urls);
});

test('日常用语表中的例句都能在本机识别', () => {
  const rows = guide.split('\n## 日常使用\n')[1].split('\n## ')[0].match(/^\|.*\|$/gm) ?? [];
  const examples = [...rows.join('\n').matchAll(/`([^`\n]+)`/g)].map(m => m[1]);
  assert.ok(examples.length >= 10);
  for (const text of examples) assert.ok(spoken(text), text);
});

// Extract the actual copyable examples. Only transport and model responses are
// simulated. The bridge handles pairing, persistence, routing and history.
test('新手教程从空白绑定到只读示例，再按原文搜索、预览、切换和双向接续', async t => {
  const [help, read, recall, opening] = messages;
  const sample = readFileSync(join(sampleDir, '验收.txt'), 'utf8');
  assert.match(sample, /Q7-LANTERN/);
  assert.match(read, /验收\.txt/);
  assert.doesNotMatch(read + recall, /Q7-LANTERN/);
  assert.match(opening, /蓝鲸练习.*松塔47/);
  const steps = guide.split('\n### 7.3 ')[1].split('\n## ')[0].match(/^\| (?:手机 QQ|电脑桌面端) \|.*$/gm) ?? [];
  const examples = steps.flatMap(row => [...row.split('|')[2].matchAll(/`([^`]+)`/g)].map(m => m[1]));
  assert.equal(examples.length, 7);
  const [find, preview, switchTo, ask, desktopFollowUp, detail, result] = examples;
  assert.doesNotMatch(ask, /松塔47/);

  const store = new Store();
  const settings = settingsFrom({appId:'1000001'}, {secret:'offline-test-only'}, {});
  const local: Task[] = [], desktop: Task[] = [];
  const turns: Dialogue[] = [{user:opening, assistant:'记住了', at:Date.now()-5000, status:'completed'}];
  const engine: Engine = {
    async work(task) { local.push(task); task.onThread?.('sample'); return 'Q7-LANTERN'; },
    async list() {
      return [{id:'original', title:'代号练习', preview:opening, cwd:sampleDir, desktopSource:true, active:false, updated:Date.now()}];
    },
    async detail() { return {active:false, turns}; },
    async peek() { throw new Error('Unexpected preview fallback'); },
    desktop: {
      available:true, state:'ready', async check() {},
      async submit(task) {
        desktop.push(task);
        task.onThread?.(task.threadId!);
        turns.unshift({user:task.text, assistant:'松塔47', at:Date.now(), status:'completed'});
        return '松塔47';
      },
    },
  };
  let seq = 0, reply = '';
  const deliver = async (_: unknown, text: string) => { reply = text; };
  let bridge = new Bridge(settings, store, engine, deliver);
  t.after(async () => { await bridge.close(); store.close(); });
  const send = async (text: string) => {
    reply = '';
    await bridge.handle({id:String(++seq), time:Date.now(), kind:'c2c', sender:'demo-owner', text});
    return reply;
  };
  assert.match(await send('/绑定 ' + bridge.issuePairCode()), /绑定成功/);
  assert.match(await send(help), /查看历史会话/);
  assert.equal(local.length, 0);
  assert.match(await send(read), /Q7-LANTERN/);
  assert.match(await send(recall), /Q7-LANTERN/);
  assert.deepEqual(local.map(x => [x.cwd,x.sandbox,x.threadId]), [
    [sampleDir,'read-only',undefined], [sampleDir,'read-only','sample'],
  ]);

  await bridge.close();
  bridge = new Bridge({...settings, localHistory:true, historyScope:'projects', autoDesktop:true}, store, engine, deliver);
  assert.match(await send(find), /代号练习/);
  assert.match(await send(preview), /仅预览，未切换/);
  assert.equal(bridge.work?.snapshot().selected?.id, 'sample');
  assert.match(await send(switchTo), /已切换到[\s\S]*桌面端原权限[\s\S]*已自动接续/);
  assert.match(await send(ask), /松塔47/);
  assert.equal(turns[0].user, ask);
  // Simulate a later response in the same desktop thread, after the QQ turn.
  turns.unshift({user:desktopFollowUp, assistant:'松塔48', at:Date.now()+2000, status:'completed'});
  assert.match(await send(detail), /松塔48/);
  assert.match(await send(result), /松塔48/);
  assert.equal(local.length, 2);
  assert.deepEqual(desktop.map(x => [x.threadId,x.text]), [['original',ask]]);
});
