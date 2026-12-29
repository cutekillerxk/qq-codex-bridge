import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { Bridge } from '../src/bridge.ts';
import { appDir, sampleDir, settingsFrom } from '../src/config.ts';
import { digest, pages, type Engine, type Message, type Settings, type Task } from '../src/core.ts';
import { Store } from '../src/store.ts';

const defaults = settingsFrom({ appId: '98888888', projects: { 示例: sampleDir, 桥接: appDir } }, { secret: 'qqSECRET-123456789' }, {});
const owner = 'demo-open-owner';
const scope = digest(digest('c2c\0' + owner) + '\0' + sampleDir);

function harness(t: TestContext, engine: Partial<Engine> = {}, prefs: Partial<Settings> = {}) {
  const store = new Store();
  const work: Task[] = [];
  const sent: { text: string; id: string; seq: number; kind: string }[] = [];
  const fake = {
    list: async () => [{ id: 't1', title: '会话一', active: false, updated: Date.now() }],
    peek: async () => '查看会话一',
    ...engine,
    async work(task: Task) {
      work.push(task);
      if (engine.work) return engine.work(task);
      task.onThread?.(!task.fork && task.threadId ? task.threadId : 'generated-' + work.length);
      return '完成任务 ' + work.length;
    },
  };
  const bridge = new Bridge({ ...defaults, ...prefs }, store, fake, async (m, text, seq) => {
    sent.push({ text, id: m.id, seq, kind: m.kind });
  });
  t.after(async () => { await bridge.close(); store.close(); });
  let seq = 0;
  const send = (text: string, props: Partial<Message> = {}) => bridge.handle({
    id: String(++seq), sender: owner, kind: 'c2c', time: Date.now(), text, ...props,
  });
  const group = (text: string, id = 'group1', actor = 'guest') => send(text, { kind: 'group', group: id, sender: actor });
  const pair = async () => { await send('/绑定 ' + bridge.issuePairCode()); };
  const last = () => sent.at(-1)?.text ?? '';
  return { store, sent, work, bridge, send, group, pair, last };
}

test('先配对再工作，重发码使旧码失效，其他用户、群和过期事件不能绑定或借权', async t => {
  const h = harness(t);
  const old = h.bridge.issuePairCode();
  const code = h.bridge.issuePairCode()!;
  await h.send('/绑定 ' + old);
  assert.match(h.last(), /刷新配对码.*生成配对码.*不要发送 AppSecret/);
  assert.ok(!h.last().includes(code) && !h.last().includes(old!));
  await h.group('/绑定 ' + code, 'group1', owner);
  await h.send('/绑定 ' + code, { time: Date.now() - 700_000 });
  await h.send('/绑定 ' + code, { time: Date.now() + 300_000 });
  await h.send('请改代码');
  assert.equal(h.bridge.bound, false);
  await h.send('/绑定 ' + code.toLowerCase());
  assert.equal(h.bridge.issuePairCode(), undefined);
  assert.equal(h.bridge.bound, true);
  const count = h.sent.length;
  await h.send('/状态', { sender: 'visitor' });
  await h.send('/任务 偷看', { sender: 'visitor' });
  await h.send('/绑定 ' + code, { sender: 'visitor' });
  await h.send('/任务 偷看', { kind: 'c2c', group: 'g' });
  await h.send('空', { sender: '' });
  assert.equal(h.sent.length, count);
  assert.equal(h.work.length, 0);
});

test('当前与完成的动态按项目隔离，只保留最近八步并过滤凭据', async t => {
  const gate = Promise.withResolvers<string>();
  const h = harness(t, { work: async task => {
    for (let i = 1; i <= 10; i++) task.onProgress?.('步骤' + i + ' qqSECRET-123456789');
    return gate.promise;
  } });
  await h.pair();
  const job = h.send('模拟任务');
  await h.send('/动态');
  assert.equal(h.last().split('\n').length, 9);
  assert.match(h.last(), /步骤3 /);
  assert.doesNotMatch(h.last(), /SECRET|步骤2 /);
  gate.resolve('完成');
  await job;
  await h.send('/动态 #1');
  assert.match(h.last(), /步骤10 /);
  assert.doesNotMatch(h.last(), /SECRET/);
  await h.send('/项目 桥接');
  await h.send('/动态 1');
  assert.match(h.last(), /没有这项/);
});

test('修复续聊只允许主人操作当前闲置会话，不接受自填路径或从群聊调用', async t => {
  const ids: string[] = [];
  const gate = Promise.withResolvers<boolean>();
  const h = harness(t, { repair: async (cwd, id) => {
    assert.equal(cwd, sampleDir);
    ids.push(id);
    return gate.promise;
  } });
  await h.pair();
  await h.send('/修复续聊');
  assert.match(h.last(), /选中/);
  await h.send('运行一次');
  await h.send('/修复续聊 other');
  assert.match(h.last(), /不接受/);
  await h.group('/修复续聊', 'group1', owner);
  await h.send('/修复续聊', { sender: 'guest' });
  assert.deepEqual(ids, []);
  const pending = h.send('/修复续聊');
  await h.send('/新建');
  assert.match(h.last(), /正在检查/);
  gate.resolve(true);
  await pending;
  assert.deepEqual(ids, ['generated-1']);
  assert.match(h.last(), /已修复/);
  assert.equal(h.work.length, 1);
});

test('暂停私聊任务保留绑定，但不会转交项目或历史会话',async t=>{
  const h=harness(t,{},{workEnabled:false});
  await h.pair();
  assert.ok(h.bridge.bound);
  assert.equal(h.bridge.work,undefined);
  for (const text of ['查看历史会话','请检查代码','/任务 继续']) {
    await h.send(text);
    assert.match(h.last(),/已暂停/);
  }
  assert.deepEqual(h.work,[]);
});

test('长任务只额外播报一次进度，队列任务也能保留结果的回复名额', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const first = Promise.withResolvers<string>();
  const next = Promise.withResolvers<string>();
  const ready = Promise.withResolvers<void>();
  const h = harness(t, { work: async task => {
    if (task.text === '第一条') return first.promise;
    task.onProgress?.('正在处理第二条任务的单元测试，第一批已经通过。');
    ready.resolve();
    return next.promise;
  } });
  await h.pair();
  const job = h.send('第一条', { id: 'a' });
  await h.send('/排队 第二条', { id: 'b' });
  first.resolve('第一条完成');
  await ready.promise;
  t.mock.timers.tick(200_000);
  next.resolve('第二条完成');
  await job;
  const out = h.sent.filter(x => x.id === 'b');
  assert.deepEqual(out.map(x => x.seq), [1, 2, 3, 4]);
  assert.match(out[2].text, /第一批已经通过/);
  assert.match(out[3].text, /第二条完成/);
});

test('群消息全程静默，旧授权和同名主人都不能触发回复或调用模型',async t=>{
  const h=harness(t);
  await h.pair();
  h.store.put('groups',[digest('group\0group1').slice(0,16).toUpperCase()]);
  const n=h.sent.length;
  for(const text of ['/群码','/绑定 123','/帮助','查看历史会话','/任务 运行','/状态','普通聊天']){
    await h.group(text,'group1',owner);
    await h.group(text);
  }
  assert.equal(h.sent.length,n);
  assert.equal(h.work.length,0);
  await h.send('继续原来的会话');
  assert.equal(h.work[0].text,'继续原来的会话');
});

test('会话按工作区独立，隐私开关、按序号选择、分支与新建', async t => {
  const h = harness(t, {}, { localHistory: true });
  await h.pair();
  await h.send('/接续 1');
  assert.match(h.last(), /先发/);
  await h.send('/会话');
  await h.send('/回看 1');
  assert.equal(h.last(), '查看会话一');
  await h.send('/接续 1');
  await h.send('调查 一下项目');
  await h.send('/分支 1');
  await h.send('在副本中讨论');
  await h.send('/项目 桥接');
  await h.send('另一个目录');
  await h.send('/结果 1');
  assert.match(h.last(), /未找到/);
  await h.send('/项目 ../outside');
  assert.match(h.last(), /电脑端/);
  await h.send('/项目 示例');
  await h.send('回来继续');
  await h.send('/新建 一次新任务');
  assert.equal(h.work[0].threadId, 't1');
  assert.equal(h.work[1].fork, true);
  assert.equal(h.work[2].threadId, undefined);
  assert.equal(h.work[2].cwd, appDir);
  assert.equal(h.work[3].threadId, 'generated-2');
  assert.equal(h.work[4].threadId, undefined);
  assert.equal(h.work[4].text, '一次新任务');
  const hidden = harness(t);
  await hidden.pair();
  await hidden.send('/会话');
  assert.match(hidden.last(), /尚未允许/);
});

test('长任务期间即时查进度、补充输入、阻止切目录，停止同时清空队列', async t => {
  let extra = '';
  const h = harness(t, { work: async task => {
    task.onThread?.('busy-id');
    task.onSteer?.(async text => { extra = text; });
    task.onProgress?.('检查实施进度');
    return new Promise<string>((_, reject) => task.signal.addEventListener('abort', () => reject(new Error('cancel'))));
  } });
  await h.pair();
  const running = h.send('开始');
  await h.send('/进度');
  assert.match(h.last(), /检查实施进度/);
  await h.send('/补充 先看日志');
  assert.equal(extra, '先看日志');
  await h.send('是否结束');
  assert.match(h.last(), /本条未执行/);
  await h.send('/排队 然后写代码');
  await h.send('/队列');
  assert.match(h.last(), /写代码/);
  await h.send('/项目 桥接');
  assert.match(h.last(), /不能切换/);
  await h.send('/停止');
  await running;
  assert.equal(h.work.length, 1);
  assert.equal(h.work[0].signal.aborted, true);
  assert.equal(h.store.job(scope)?.state, 'cancelled');
  await h.send('/队列');
  assert.match(h.last(), /为空/);
});

test('排队任务串行接续，重复 msg_id 不重跑，未知斜杠指令不转给模型', async t => {
  const gate = Promise.withResolvers<string>();
  let step = 0;
  const h = harness(t, { work: async task => {
    task.onThread?.('t-chain');
    return ++step === 1 ? gate.promise : '后续回复';
  } });
  await h.pair();
  const first = h.send('一', { id: 'repeat' });
  await h.send('一', { id: 'repeat' });
  await h.send('/排队 二');
  await h.send('/排队 三');
  await h.send('/排队 四');
  await h.send('/排队 五');
  assert.match(h.last(), /已满/);
  gate.resolve('首轮回复');
  await first;
  await h.send('/unknown');
  assert.deepEqual(h.work.map(task => task.text), ['一', '二', '三', '四']);
  assert.equal(h.work.at(-1)?.threadId, 't-chain');
});

test('结果分页不切断字符，过滤常见凭据和群体提及，结果不能跨项目查看', async t => {
  const long = '🌊'.repeat(851) + '尾页';
  assert.equal(pages(long).join(''), long);
  const h = harness(t, { work: async () => defaults.secret + ' sk-qqtestingkey_1234567890 <qqbot-at-everyone /> ' + long });
  await h.pair();
  await h.send('启动');
  assert.match(h.last(), /下一页/);
  assert.doesNotMatch(h.last(), /SECRET|sk-qq|<qqbot/);
  assert.doesNotMatch(h.store.job(scope)!.result, /SECRET|sk-qq|<qqbot/);
  await h.send('/结果 1 2');
  assert.match(h.last(), /尾页/);
  await h.send('/结果 1 3');
  assert.match(h.last(), /共 2 页/);
  await h.send('/结果 1 -2');
  assert.match(h.last(), /用法/);
});

test('回复、结果库、桌面结果与步骤统一隐藏常见访问令牌、认证链接和密钥段',async t=>{
  const token='ghp_'+'token'.repeat(8);
  const link='https://test:dummy-pass@example.com/file';
  const key='-----BEGIN '+'PRIVATE KEY-----\nsynthetic-sensitive-text\n-----END '+'PRIVATE KEY-----';
  const plain=[token,link,key,'refresh_token=synthetic-refresh','普通链接 https://example.com/a'].join('\n');
  const h=harness(t,{work:async task=>{task.onProgress?.(token,'step');return plain;}});
  await h.pair();
  await h.send('测试结果');
  for (const view of [h.last(),h.store.job(scope)!.result,h.bridge.work!.savedResult('1')]) {
    assert.doesNotMatch(view,/ghp_|dummy-pass|synthetic-/);
    assert.match(view,/已隐藏私钥/);
    assert.match(view,/普通链接 https:\/\/example.com\/a/);
  }
  assert.doesNotMatch(h.store.job(scope)!.activity,/ghp_/);
});

test('升级后旧房间记录不能截走主人的普通私聊',async t=>{
  const h=harness(t); await h.pair();
  h.store.put('room:private:'+digest('c2c\0'+owner),{kind:'adventure',players:[]});
  await h.send('1');
  assert.equal(h.work[0].text,'1');
  await h.send('/游戏');
  assert.match(h.last(),/未知指令/);
  assert.equal(h.work.length,1);
});

test('迁移旧版任务表时不猜测会话归属，不删除绑定、旧结果和不再使用的数据',()=>{
  const dir=mkdtempSync(join(tmpdir(),'qq-old-state-'));
  try {
    const old=new DatabaseSync(join(dir,'state.sqlite'));
    try {
      old.exec(`CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL);
        CREATE TABLE jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, state TEXT NOT NULL,
        created INTEGER NOT NULL, finished INTEGER, result TEXT NOT NULL DEFAULT '');`);
      const row=old.prepare('INSERT INTO kv VALUES(?,?,?)');
      row.run('owner',JSON.stringify('synthetic-owner'),Date.now());
      row.run('legacy:unrelated',JSON.stringify({preserved:true}),Date.now()-30*86400000);
      old.prepare("INSERT INTO jobs(scope,state,created,finished,result) VALUES(?,'completed',?,?,'旧版结果')")
        .run(scope,Date.now()-70,Date.now());
    } finally { old.close(); }
    for (let n=0;n<2;n++) {
      const store=new Store(dir);
      try {
        assert.equal(store.get('owner'),'synthetic-owner');
        assert.deepEqual(store.get('legacy:unrelated'),{preserved:true});
        assert.equal(store.job(scope,1)?.result,'旧版结果');
        assert.equal(store.job(scope,1)?.activity,'');
        assert.equal(store.threadJob(scope,'different'),undefined);
        if (!n) {
          assert.equal(store.threadJob(scope,'real'),undefined);
          const id=store.begin(scope,'real');
          store.finish(id,'completed','已绑定的结果','已核对');
        }
        assert.equal(store.threadJob(scope,'real')?.result,'已绑定的结果');
        assert.equal(store.threadJob(scope,'real')?.activity,'已核对');
      } finally { store.close(); }
    }
  } finally {
    for (const file of readdirSync(dir)) if (['instance.sqlite','state.sqlite'].includes(file)) unlinkSync(join(dir,file));
    rmdirSync(dir);
  }
});

test('本地 SQLite 跨重启保持去重和会话，拒绝重复实例，不自动重跑未结束任务', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qq-store-test-'));
  const m: Message = { id: 'one', kind: 'c2c', sender: owner, time: Date.now(), text: 'test' };
  const db = new Store(dir);
  try {
    assert.throws(() => new Store(dir), /被占用/);
    db.put('thread', 'abc');
    db.begin(scope);
    assert.equal(db.accept(m), true);
  } finally { db.close(); }
  const reopened = new Store(dir);
  try {
    assert.equal(reopened.accept(m), false);
    assert.equal(reopened.get('thread'), 'abc');
    assert.equal(reopened.job(scope)?.state, 'interrupted');
    assert.equal(reopened.recent(scope).length, 1);
  } finally {
    reopened.close();
    for (const file of readdirSync(dir)) if (['instance.sqlite', 'state.sqlite'].includes(file)) unlinkSync(join(dir, file));
    rmdirSync(dir);
  }
});
