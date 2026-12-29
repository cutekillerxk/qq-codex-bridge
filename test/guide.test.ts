import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { Bridge } from '../src/bridge.ts';
import { appDir, sampleDir, settingsFrom } from '../src/config.ts';
import { type Dialogue, type Engine, type Task, VERSION } from '../src/core.ts';
import { pushCommand, spoken } from '../src/private-language.ts';
import { Store } from '../src/store.ts';

const readDoc = (name: string) => readFileSync(join(appDir, name), 'utf8').replaceAll('\r\n', '\n');
const guide = readDoc('README.md');
const setup = readDoc('docs/qq-bot-setup.md');
const config = readDoc('docs/配置与排错.md');
const dev = readDoc('docs/开发与验收.md');
const messages = (text: string) => [...text.matchAll(/^```text\n([^\n]+)\n```$/gm)].map(m => m[1]);
const pairing = messages(setup.split('\n## 6 绑定账号\n')[1].split('\n## ')[0]);
const exercise = config.split('\n### 验证双向接续\n')[1].split('\n## ')[0];

test('首页、配置教程和排错指南的站内链接指向有效小节', () => {
  const docs = new Map([
    ['README.md', guide], ['docs/qq-bot-setup.md', setup],
    ['docs/配置与排错.md', config], ['docs/开发与验收.md', dev],
  ]);
  const sections = new Map([...docs].map(([path, text]) => [
    path, new Set([...text.matchAll(/^#{1,6} +(.+)$/gm)].map(m =>
      m[1].trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N} _-]/gu, '').replaceAll(' ', '-'))),
  ]));
  for (const [name, text] of docs) {
    const refs = [...text.matchAll(/\]\(([^:#()\s]*\.md)?#([^)]+)\)/g)];
    assert.ok(refs.length, name);
    for (const [, path, id] of refs) {
      const target = path ? posix.join(posix.dirname(name), decodeURIComponent(path)) : name;
      assert.ok(sections.get(target)?.has(decodeURIComponent(id)), name + ' → ' + target + '#' + id);
    }
  }
});

test('六步教程与工作台的步骤、官网入口和已验收的私聊示例保持一致', () => {
  const web = readFileSync(join(appDir, 'web/qq-guide.js'), 'utf8');
  const native = readFileSync(join(appDir, 'desktop/Window.cs'), 'utf8');
  const headings = [...setup.matchAll(/^## (\d) (\S+)$/gm)].map(m => m[1] + '-' + m[2]);
  assert.equal(headings.length, 6);
  assert.deepEqual(headings, [...web.matchAll(/name:'([^']+)', where:/g)].map((m,i) => (i+1)+'-'+m[1]));
  for (const id of headings) {
    assert.ok(setup.includes('](#'+id+')'), id);
    assert.ok(guide.includes('](docs/qq-bot-setup.md#'+id+')'), id);
  }
  assert.ok(guide.includes('](docs/qq-bot-setup.md)'));
  const urls = [
    'https://q.qq.com/#/apps',
    'https://q.qq.com/#/app/bot',
    'https://github.com/cutekillerxk/qq-codex-bridge/blob/main/docs/qq-bot-setup.md',
  ];
  for (const url of urls.slice(0,2)) assert.ok(setup.includes(']('+url+')'), url);
  assert.deepEqual([...web.matchAll(/'https:\/\/[^']+'/g)].map(m=>m[0].slice(1,-1)), urls);
  for (const url of urls) assert.ok(native.includes('return "'+url+'";'), url);
  for (const original of ['从零配好-qq-机器人','1-注册平台','3-获取凭据','4-设置私聊','6-绑定验证']) {
    assert.ok(setup.includes('<a name="'+original+'"></a>'), '旧版教程的书签仍然可用 '+original);
  }
  assert.equal(pairing.length, 3);
  for (const text of pairing) assert.ok(web.includes(text), text);
});

test('首次创建的手动连接入口和已有机器人的凭据入口分开说明', () => {
  const web = readDoc('web/qq-guide.js');
  const start = setup.split('## 2 创建机器人')[1].split('## 4 打开私聊')[0];
  const steps = web.split("name:'创建机器人'")[1].split("name:'打开私聊'")[0];
  for (const doc of [guide, start, steps]) {
    assert.ok(doc.includes('查看手动连接参数'));
    assert.ok(doc.indexOf('设置 AI 服务') >= 0 && doc.indexOf('设置 AI 服务') < doc.indexOf('查看手动连接参数'));
  }
  for (const doc of [start, steps]) {
    assert.ok(doc.includes('机器人资料不符合平台规范'));
    assert.match(doc, /官方机器人小助手.*可选|官方机器人小助手.*按需/);
    assert.match(doc, /查看手动连接参数[\s\S]*收起[\s\S]*再向下滚/);
    assert.ok(doc.indexOf('开发设置 → AppID 接入凭证') > doc.indexOf('查看手动连接参数'));
  }
});

test('第一次使用能分清编号、密钥和配对码，也能从已有机器人的入口开始', () => {
  const guidePart=setup.split('## 3 填编号和密钥')[1].split('## 4 打开私聊')[0];
  const step=readDoc('web/qq-guide.js').split("name:'填编号和密钥'")[1].split("name:'打开私聊'")[0];
  for (const text of [guidePart, step]) {
    assert.match(text,/刚创建[\s\S]*以前建过[\s\S]*开发设置 → AppID 接入凭证/);
    assert.match(text,/AppID.*编号/);
    assert.match(text,/AppSecret.*密钥/);
    assert.match(text,/不要把 AppSecret 发到 QQ/);
  }
  assert.match(setup,/一个空格.*12 位配对码/);
  assert.match(setup,/10 分钟内有效/);
  assert.ok(setup.indexOf('## 6 绑定账号') < setup.indexOf('## 双向同步与自动推送'));
});

test('新号能从创建通知找到私聊，区分连接、绑定和试聊', () => {
  const web = readDoc('web/qq-guide.js');
  const privateGuide = setup.split('\n## 4 打开私聊\n')[1].split('\n## 5 连接工作台\n')[0];
  const privateStep = web.split("name:'打开私聊'")[1].split("name:'连接工作台'")[0];
  for (const doc of [privateGuide, privateStep]) {
    const notice = doc.indexOf('机器人已成功创建');
    assert.ok(notice >= 0);
    const settings = doc.indexOf('事件订阅与回调地址');
    if (settings >= 0) assert.ok(notice < settings);
    assert.match(doc, /浏览器.*旧号/);
    assert.ok(doc.includes('去机器人管理页'));
    assert.ok(doc.includes('名片码'));
  }
  assert.ok(setup.indexOf('事件订阅与回调地址') > setup.indexOf('## 卡住了怎么查'));
  assert.doesNotMatch(privateGuide, /WebSocket|Webhook|IP 白名单|事件订阅与回调地址/);
  for (const doc of [setup, web]) {
    assert.match(doc, /检查通过.*知道了/);
    assert.match(doc, /12 位配对码/);
    assert.ok(doc.includes('绑定成功'));
  }
});

test('从 QQ 绑定到原会话双向同步，图文教程与工作台使用相同名称和控制语句', () => {
  const help=readDoc('web/settings.js');
  for (const text of [guide,setup,help]) {
    for (const label of ['原会话','当前 Codex 账号的本地会话','QQ 私聊推送','QQ 当前','推送中','暂停推送','恢复推送','推送状态']) {
      assert.ok(text.includes(label),label);
    }
  }
  for (const name of ['first-desktop','first-push']) {
    assert.ok(setup.includes('(images/'+name+'.png)'));
    for (const script of ['package.ps1','check-package.ps1']) {
      assert.ok(readDoc('scripts/'+script).includes('docs/images/'+name+'.png'));
    }
  }
});

test('首页下载、升级和校验教程指向本版的三份附件', () => {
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
  const tutorialLinks = [...setup.matchAll(/\]\(([^)]+\/releases\/download\/[^)]+)\)/g)].map(m => m[1]);
  assert.deepEqual(new Set(tutorialLinks), new Set([names[0],names[2]].map(name => repo + 'download/v' + VERSION + '/' + name)));
  assert.ok(setup.includes('`'+names[0]+'`'));
});

test('首页续聊、日常用语表和排错中的私聊例句能在本机识别', () => {
  const daily = guide.split('\n## 日常使用\n')[1].split('\n## ')[0];
  const rows = daily.match(/^\|.*\|$/gm) ?? [];
  assert.ok([...rows.join('\n').matchAll(/`([^`\n]+)`/g)].length >= 10);
  const chat = guide.split('\n## 桌面续聊\n')[1].split('\n## 升级和本机数据\n')[0];
  const examples = [...chat.matchAll(/`([^`\n]+)`/g)].map(m => m[1]);
  for (const text of examples) assert.ok(spoken(text) || pushCommand(text), text);
  assert.deepEqual(examples.map(pushCommand).filter(Boolean),['status','pause','resume']);
  for(const text of ['解释“暂停推送”','请给代码增加恢复推送','推送状态怎么显示','不要暂停推送']) {
    assert.equal(pushCommand(text),undefined);
  }
});

// Extract the actual copyable examples. Only transport and model responses are
// simulated. The bridge handles pairing, persistence, routing and history.
test('新手教程从空白绑定到只读示例，再按原文搜索、预览、切换和双向接续', async t => {
  const [help, read, recall] = pairing;
  const [opening] = messages(exercise);
  const sample = readFileSync(join(sampleDir, '验收.txt'), 'utf8');
  assert.match(sample, /Q7-LANTERN/);
  assert.match(read, /验收\.txt/);
  assert.doesNotMatch(read + recall, /Q7-LANTERN/);
  assert.match(opening, /蓝鲸练习.*松塔47/);
  const steps = exercise.match(/^\| (?:手机 QQ|电脑桌面端) \|.*$/gm) ?? [];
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
  assert.match(await send(help), /整行指令.*不要发送 AppSecret/);
  assert.match(await send('/绑定 ' + bridge.issuePairCode()), /绑定成功.*怎么用/);
  const firstHelp=await send(help);
  assert.match(firstHelp, /查看试聊方法[\s\S]*开启[\s\S]*查看历史会话/);
  assert.doesNotMatch(firstHelp, /切换到第三个/);
  assert.equal(await send('帮助'),firstHelp);
  assert.equal(local.length, 0);
  assert.match(await send(read), /^#1 完成 · [^\n]+\n+Q7-LANTERN$/);
  assert.match(await send(recall), /^#2 完成 · [^\n]+\n+Q7-LANTERN$/);
  assert.deepEqual(local.map(x => [x.cwd,x.sandbox,x.threadId]), [
    [sampleDir,'read-only',undefined], [sampleDir,'read-only','sample'],
  ]);

  await bridge.close();
  bridge = new Bridge({...settings, localHistory:true, historyScope:'projects', autoDesktop:true}, store, engine, deliver);
  assert.match(await send(help), /切换到第三个/);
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
