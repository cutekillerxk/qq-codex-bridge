import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Bridge } from '../src/bridge.ts';
import { appDir, sampleDir, settingsFrom } from '../src/config.ts';
import { stamp, type Conversation, type Engine, type Message, type Settings, type Task, type ThreadInfo } from '../src/core.ts';
import { dialogue, displayTitle, listText, outline } from '../src/history.ts';
import { Store } from '../src/store.ts';
import { ActiveWriter } from '../src/rpc.ts';
import { withinPeriod } from '../src/sessions.ts';

const a = 'synthetic-12345678';
const settings = settingsFrom({ appId: '1000001', projects: { 示例: sampleDir }, sandbox: 'workspace-write', localHistory: true, historyScope:'all' }, { secret: a }, {});
function fixture(t: TestContext, options: Partial<Settings> = {}, source?: Engine['detail']) {
  const rows: ThreadInfo[] = Array.from({ length: 16 }, (_, i) => ({
    id: 'id'+(i+1), title: '测试会话 '+(i+1), cwd: i === 1 ? appDir : sampleDir, preview: '学习会话切换',
    active: i===3, updated: Date.now()-1000*i,
  }));
  const store = new Store();
  const tasks: Task[]=[];
  const details: string[]=[];
  const replies: string[]=[];
  const engine: Engine = {
    async list() { return rows; },
    async library() { return [...rows]; },
    async work(task) { tasks.push(task); task.onThread?.(task.threadId || 'new'); return '接续成功'; },
    async peek() { throw new Error('no peek fallback expected'); },
    async detail(cwd,id,cursor) {
      details.push(id);
      if (source) return source(cwd,id,cursor);
      return { turns: [{ user: '之前的提问 '+id, assistant: cursor?'最早的回答':'回答 '+id+' '+a, at: 1700011110000, status: 'completed' }],
        active:false, next:cursor?undefined:'next-page' };
    },
  };
  let bridge: Bridge;
  let n=0;
  let failNext=false;
  const start=()=>bridge=new Bridge({ ...settings,...options },store,engine,async (_,text)=>{
    if (failNext) { failNext=false;throw Error('simulated QQ acknowledgement loss'); }
    replies.push(text);
  });
  start();
  const send=async(text:string, props:Partial<Message>={})=>{
    await bridge.handle({ id:'evt-'+ ++n, text, sender:'owner',kind:'c2c',time:Date.now(),...props });
    return replies.at(-1) || '';
  };
  const pair=()=>send('/绑定 '+bridge.issuePairCode());
  const reopen=async()=>{await bridge.close();start();};
  t.after(async()=>{await bridge.close();store.close();});
  return { bridge:()=>bridge,store,engine,rows,tasks,details,replies,send,pair,reopen,failSend:()=>{failNext=true;} };
}

test('私聊历史首页解释项目范围，只显示简称，不公开磁盘目录或误导全账号用户',async t=>{
  const h=fixture(t,{historyScope:'projects'});await h.pair();
  const list=await h.send('查看历史会话');
  assert.match(list,/仅显示已配置项目「示例」.*项目与权限/);
  assert.ok(!list.includes(sampleDir) && !list.includes(appDir));
  assert.doesNotMatch(await h.send('下一页'),/仅显示已配置项目/);
  const all=fixture(t);await all.pair();
  assert.doesNotMatch(await all.send('查看历史会话'),/仅显示已配置项目/);
});

test('新建后旧编号失效，按提示重新查列表可以选回原会话',async t=>{
  const h=fixture(t);
  await h.pair();
  await h.send('查看历史会话');
  await h.send('切换到第一个');
  assert.match(await h.send('新建一个会话'),/旧会话保留.*查看历史会话/);
  assert.match(await h.send('切换到第一个'),/没有有效的会话列表.*查看历史会话/);
  assert.match(await h.send('这条不能发到别处'),/先选会话/);
  assert.equal(h.tasks.length,0);
  assert.match(await h.send('查看历史会话'),/测试会话 1/);
  assert.match(await h.send('切换到第一个'),/已切换到[\s\S]*测试会话 1/);
  await h.send('接着上一轮聊');
  assert.deepEqual(h.tasks.map(task=>task.threadId),['id1']);
});

test('切换摘要未获 QQ 确认时，合并的任务或紧跟的正文都不发送',async t=>{
  for (const combined of [true,false]) {
    const h=fixture(t,{autoDesktop:true});await h.pair();
    await h.send('查看历史会话');
    h.failSend();
    const switching=h.send('切换到第三个'+(combined?'，正文不应执行':''));
    const follow=combined ? undefined : h.send('紧随其后的问题');
    await Promise.all([switching,follow]);
    assert.equal(h.tasks.length,0);
    assert.match(await h.send('这条也不应转给原会话'),/先选会话/);
    assert.match(await h.send('切换到第三个'),/测试会话 3/);
    await h.send('现在可以了');
    assert.deepEqual(h.tasks.map(t=>[t.threadId,t.text]),[['id3','现在可以了']]);
  }
});

test('新列表回传失败时旧编号失效，重启仍拦截正文，重新选择后只执行新提问',async t=>{
  const h=fixture(t);await h.pair();
  await h.send('查看历史会话');await h.send('切换到第一个');
  h.failSend();
  await h.send('找测试会话3的会话');
  assert.match(await h.send('1'),/先选会话/);
  assert.match(await h.send('切换到第一个'),/还没有有效的会话列表/);
  await h.reopen();
  assert.match(await h.send('不要发送原来的文字'),/先选会话/);
  assert.equal(h.tasks.length,0);
  assert.equal(h.bridge().work!.snapshot().selected?.id,'id1');
  await h.send('查看历史会话');await h.send('3');
  await h.send('已确认目标');
  assert.deepEqual(h.tasks.map(r=>[r.threadId,r.text]),[['id3','已确认目标']]);
});

test('列表加载时的抢先编号不当作正文，也不使用尚未送达的列表',async t=>{
  const h=fixture(t);await h.pair();
  await h.send('查看历史会话');await h.send('切换到第一个');
  const gate=Promise.withResolvers<ThreadInfo[]>();
  h.engine.library=async()=>gate.promise;
  const loading=h.send('查看历史会话');
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(await h.send('３'),/没有执行/);
  assert.match(await h.send('切换到第三个，禁止执行'),/没有执行/);
  gate.resolve(h.rows);
  await loading;
  assert.equal(h.tasks.length,0);
  assert.match(await h.send('3'),/已切换到「测试会话 3」/);
});

test('同名候选未选定前不把正文误投旧会话，可选编号或留在当前会话',async t=>{
  const h=fixture(t);await h.pair();
  h.rows[1].title=h.rows[2].title='实验日志';
  await h.send('查看历史会话');await h.send('切换到第一个');
  assert.match(await h.send('继续上次的实验日志，记录结果'),/附带的任务未发送/);
  assert.match(await h.send('再补充点别的'),/没有发给 Codex/);
  assert.equal(h.tasks.length,0);
  await h.send('2');
  await h.send('发给第三条会话');
  await h.send('继续上次的实验日志');
  await h.send('留在当前会话');
  await h.send('继续原会话');
  assert.deepEqual(h.tasks.map(t=>[t.threadId,t.text]),[['id3','发给第三条会话'],['id3','继续原会话']]);
});

test('错误序号、失效的预览及归档后切换不可让下一条正文落到旧会话',async t=>{
  const h=fixture(t);await h.pair();
  await h.send('查看历史会话');await h.send('切换到第一个');
  for (const bad of ['切换到第八个','接着这条聊','切换到第四个']) {
    await h.send(bad);
    assert.match(await h.send('正文不应投递'),/先选会话/);
    assert.match(await h.send('留在当前会话'),/没有切换/);
  }
  h.rows.splice(2,1);
  await h.send('切换到第三个，不能提交');
  assert.match(await h.send('后续的私聊正文'),/先选会话/);
  assert.equal(h.bridge().work!.snapshot().selected?.id,'id1');
  assert.equal(h.tasks.length,0);
  await h.send('切换到第一个');
  await h.send('重新选好之后');
  assert.deepEqual(h.tasks.map(t=>t.text),['重新选好之后']);
});

test('中文取消在读取过程中阻止切换和附带任务',async t=>{
  const waiting=Promise.withResolvers<Conversation>();
  const h=fixture(t,{},async(_,id)=>id==='id3'?waiting.promise:{active:false,turns:[]});
  await h.pair();await h.send('查看历史会话');await h.send('切换到第一个');
  const switching=h.send('切换到第三个，开始任务');
  await new Promise(resolve=>setImmediate(resolve));
  await h.send('取消切换');
  waiting.resolve({active:false,turns:[]});
  await switching;
  assert.equal(h.bridge().work!.snapshot().selected?.id,'id1');
  assert.equal(h.tasks.length,0);
});

test('收藏和电脑端共享，保留当时的序号，重启和切换项目后仍能找回',async t=>{
  const h=fixture(t);await h.pair();
  const sessions=h.bridge().work!.sessions;
  assert.equal(h.bridge().work!.snapshot().favoriteRevision,0);
  await h.send('查看历史会话');
  await sessions.favorite('id1',true,sampleDir);
  await sessions.favorite('id1',true,sampleDir);
  assert.equal(h.bridge().work!.snapshot().favoriteRevision,1);
  assert.match(await h.send('切换到第三个'),/测试会话 3/);
  assert.match(await h.send('收藏当前会话'),/已收藏「测试会话 3」/);
  assert.equal((await sessions.catalog()).filter(r=>r.favorite).length,2);
  assert.equal(h.bridge().work!.snapshot().selected?.id,'id3');
  assert.equal(h.tasks.length,0);
  await h.reopen();
  const saved=await h.send('查看我收藏的会话');
  assert.match(saved,/2 条[\s\S]*★ 测试会话 1[\s\S]*★ 测试会话 3/);
  assert.match(await h.send('取消收藏第一个'),/已取消收藏「测试会话 1」/);
  assert.match(await h.send('查看收藏'),/^我的收藏.*1 条[\s\S]*★ 测试会话 3/);
  await h.send('看看第一个');await h.send('取消收藏这条');
  assert.match(await h.send('看看收藏'),/收藏夹里还没有/);
  assert.equal(h.tasks.length,0);
});

test('收藏只显示允许访问的会话，归档、目录变化、新主人均不可复用旧目标',async t=>{
  const h=fixture(t);await h.pair();
  await h.send('查看历史会话');await h.send('把第三个加入收藏');
  await assert.rejects(h.bridge().work!.sessions.favorite('id3',false,appDir),/目录已改变/);
  const previous=h.store.get('owner');
  h.store.put('owner','other');
  assert.equal((await h.bridge().work!.sessions.catalog()).some(r=>r.favorite),false);
  h.store.put('owner',previous);
  h.rows.splice(2,1);
  assert.match(await h.send('查看收藏'),/收藏夹里还没有/);
  assert.equal(h.tasks.length,0);
});

test('回到上一个会话依据真实切换顺序，跨目录重启仍可切回，目标消失后禁止附带任务',async t=>{
  const h=fixture(t);await h.pair();
  assert.match(await h.send('回到上一个会话'),/还没有可切回/);
  await h.send('查看历史会话');await h.send('切换到第三个');await h.send('切换到第二个');
  await h.send('切换到第二个');await h.send('看看第一个');
  h.rows.reverse();await h.reopen();
  assert.match(await h.send('回到上一个会话'),/测试会话 3/);
  assert.match(await h.send('切回上个会话，只回一句'),/接续成功/);
  assert.deepEqual(h.tasks.map(t=>[t.threadId,t.text]),[['id2','只回一句']]);
  h.rows.splice(h.rows.findIndex(r=>r.id==='id3'),1);
  assert.match(await h.send('切回上个会话，不该执行'),/已归档/);
  assert.equal(h.tasks.length,1);assert.equal(h.bridge().work!.snapshot().selected?.id,'id2');
});

test('按本地日期及项目查找会话，跨年与周一边界正确，按日期缩小重名范围',async t=>{
  const local=new Date(2026,0,5,12,1);
  assert.equal(withinPeriod(new Date(2026,0,4,23,59).getTime(),'本周',local),false);
  assert.equal(withinPeriod(new Date(2026,0,5,0,0).getTime(),'本周',local),true);
  assert.equal(withinPeriod(new Date(2025,11,30).getTime(),'最近7天',local),true);
  assert.equal(withinPeriod(new Date(2025,11,29,23,59).getTime(),'最近7天',local),false);
  t.mock.timers.enable({apis:['Date'],now:local.getTime()});
  const h=fixture(t);await h.pair();
  h.rows[0].title=h.rows[2].title='论文修改';
  h.rows[2].updated=new Date(2026,0,4,0,0).getTime();
  assert.match(await h.send('能帮我找昨天的会话吗'),/^昨天的会话.*1 条[\s\S]*论文修改/);
  assert.match(await h.send('查看示例项目的会话'),/15 条/);
  assert.match(await h.send('看看前天的会话'),/没找到/);
  assert.match(await h.send('继续昨天的论文修改，先核对摘要'),/接续成功/);
  assert.deepEqual(h.tasks.map(t=>[t.threadId,t.text]),[['id3','先核对摘要']]);
});

test('中文私聊从查看历史会话到切换到第三个，沿用展示时的编号并在原会话续聊',async t=>{
  const h=fixture(t,{autoDesktop:true});await h.pair();
  const tasks:Task[]=[];
  h.rows[2].desktopSource=true;
  h.engine.desktop={available:true,check:async()=>{},submit:async task=>{
    tasks.push(task);task.onThread?.(task.threadId!);return '返回正文';
  }};
  const page=await h.send('查看历史会话');
  assert.match(page,/3\. 测试会话 3/);
  assert.doesNotMatch(page,/\/详情|\/切换/);
  h.rows.reverse();
  assert.match(await h.send('看看第三个'),/仅预览，未切换[\s\S]*回答 id3/);
  assert.equal(h.bridge().work?.snapshot().selected,undefined);
  const changed=await h.send('切换到第三个');
  assert.match(changed,/已切换到「测试会话 3」[\s\S]*回答 id3[\s\S]*已自动接续/);
  assert.doesNotMatch(changed,/\/切换|\/详情|确认/);
  assert.equal(tasks.length,0);
  assert.match(await h.send('3'),/返回正文/);
  assert.deepEqual(tasks.map(t=>[t.threadId,t.text]),[['id3','3']]);
  assert.match(await h.send('上次聊到哪了？'),/测试会话 3.*桌面端原权限/);
  assert.equal(tasks.length,1);assert.equal(h.tasks.length,0);
});

test('话题明确时自动续聊，附带正文只发送到匹配的会话，保留原有排版及大小写',async t=>{
  const h=fixture(t);await h.pair();
  h.rows[2].title='修改毕业论文第三章';
  assert.match(await h.send('继续上次的论文修改'),/已切换到「修改毕业论文第三章」[\s\S]*回答 id3/);
  assert.equal(h.tasks.length,0);
  await h.send('查看历史会话');
  await h.send('第一个');
  assert.equal(h.bridge().work?.snapshot().selected?.id,'id1');
  const body='先检查 Abstract-1，保留 Title Case。\n不要修改文件。';
  const prompt='继续上次的论文修改，'+body;
  const id='same-delivery';
  await h.send(prompt,{id});await h.send(prompt,{id});
  assert.deepEqual(h.tasks.map(v=>[v.threadId,v.text]),[['id3',body]]);
  assert.match(h.replies.at(-2)!,/已切换到「修改毕业论文第三章」/);
  await h.send('继续上次的论文修改，/新建');
  assert.equal(h.tasks[1].text,'/新建');
  assert.equal(h.tasks[1].threadId,'id3');
});

test('合并提问用摘要确认收件，不再重复回执，长任务仍能报告进展',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:Date.now()});
  const h=fixture(t);await h.pair();
  const started=Promise.withResolvers<void>(),answer=Promise.withResolvers<string>();
  h.engine.work=async task=>{started.resolve();task.onProgress?.('整理中');return answer.promise;};
  await h.send('查看历史会话');
  const before=h.replies.length;
  const job=h.send('切换到第三个，接着整理');
  try {
    await started.promise;
    t.mock.timers.tick(20_000);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.replies.length,before+1);
    assert.match(h.replies.at(-1)!,/已切换.*测试会话 3[\s\S]*收到你的要求/);
    t.mock.timers.tick(71_000);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.replies.length,before+2);
    assert.match(h.replies.at(-1)!,/已运行.*[\s\S]*整理中/);
  } finally {
    answer.resolve('整理完毕');
    await job;
  }
  assert.equal(h.replies.length,before+3);
  assert.match(h.replies.at(-1)!,/整理完毕/);
});

test('取消、过时编号或已离开的预览不能带走下一条私聊正文',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const h=fixture(t);await h.pair();
  await h.send('查看历史会话');
  await h.send('切换到第一个');
  assert.match(await h.send('第三个的摘要'),/仅预览[\s\S]*回答 id3[\s\S]*接着这条聊/);
  assert.match(await h.send('算了'),/没有切换/);
  assert.match(await h.send('接着这条聊'),/没有可接续的预览/);
  assert.match(await h.send('切换到第三个，取消切换'),/没有切换/);
  await h.send('看看第三个');
  await h.send('请回答我之前的问题');
  assert.match(await h.send('接着这条聊'),/没有可接续的预览/);
  await h.send('返回列表');
  t.mock.timers.tick(121_000);
  assert.match(await h.send('3'),/先选会话/);
  assert.match(await h.send('留在当前会话'),/测试会话 1/);
  await h.send('3');
  t.mock.timers.tick(900_000);
  assert.match(await h.send('切换到第三个，帮忙整理'),/没有有效的会话列表/);
  assert.deepEqual(h.tasks.map(task=>[task.text,task.threadId]),[['请回答我之前的问题','id1'],['3','id1']]);
});

test('用上一页和下一页翻长回复，展示新列表后翻页跟随会话列表',async t=>{
  const h=fixture(t);await h.pair();
  h.engine.work=async()=> '第一页正文'+'啊'.repeat(930)+'最后一页正文';
  await h.send('查看历史会话');await h.send('选第一个');
  assert.match(await h.send('给我一份长回复'),/第一页正文[\s\S]*下一页/);
  assert.match(await h.send('下一页'),/最后一页正文[\s\S]*上一页/);
  const work=h.bridge().work!;
  assert.match(work.savedResult('1'),/第一页正文[\s\S]*最后一页正文/);
  assert.throws(()=>work.savedResult('1 2'),/无效/);
  assert.throws(()=>work.savedResult('2'),/没有这条/);
  assert.match(await h.send('下一页'),/结果的最后一页/);
  assert.match(await h.send('上一页'),/第一页正文/);
  assert.match(await h.send('查看历史会话'),/1\. ● 测试会话 1/);
  assert.match(await h.send('下一页'),/8\. 测试会话 8/);
  assert.match(await h.send('查看结果'),/第一页正文/);
  assert.match(await h.send('下一页'),/最后一页正文/);
});

test('同一项目不同会话的结果和步骤隔离，重启保留归属，桌面更新优先',async t=>{
  let newer=false;
  const h=fixture(t,{},async(_,id)=>({active:false,turns:[{
    at:newer?Date.now()+1000:1000,status:'completed',user:'问',assistant:(newer?'新桌面回复':'旧桌面回复')+id
  }]}));
  h.engine.work=async task=>{
    task.onThread?.(task.threadId!);
    task.onProgress?.('专属步骤'+task.threadId,'step');
    return '私聊结果'+task.threadId;
  };
  await h.pair();await h.send('查看历史会话');await h.send('切换到第一个');
  await h.send('这是一次任务');
  await h.send('切换到第三个');
  assert.match(await h.send('查看结果'),/旧桌面回复id3/);
  assert.doesNotMatch(await h.send('现在进度怎么样'),/最近 #1/);
  assert.doesNotMatch(await h.send('查看执行步骤'),/专属步骤id1/);
  await h.send('另一个任务');await h.send('切换到第一个');
  await h.reopen();
  assert.match(await h.send('查看结果'),/私聊结果id1/);
  assert.match(await h.send('查看执行步骤'),/专属步骤id1/);
  newer=true;
  assert.match(await h.send('查看结果'),/新桌面回复id1/);
  await h.send('新建一个会话');
  assert.match(await h.send('查看结果'),/还没有新回复/);
});

test('同秒旧答复不覆盖 QQ 结果；桌面最新一轮失败或没有可见文字时不重复过期结果',async t=>{
  const now=1770000012500;
  t.mock.timers.enable({apis:['Date'],now});
  const turn={user:'问',assistant:'过去的内容',at:now-500,status:'completed'};
  const h=fixture(t,{},async()=>({active:false,turns:[turn]}));
  await h.pair();await h.send('查看历史会话');await h.send('切换到第一个');
  await h.send('请回答');
  assert.match(await h.send('查看结果'),/接续成功/);
  turn.at=now+1500;
  turn.status='failed';
  assert.match(await h.send('查看结果'),/最近一轮失败/);
  turn.status='interrupted';
  assert.match(await h.send('查看结果'),/已中止/);
  turn.assistant='';turn.status='completed';
  assert.match(await h.send('查看结果'),/没有可显示的文字/);
});

test('相似标题需要选择，找不到、已归档或越界时不派发附带任务，不误用上一份编号',async t=>{
  const h=fixture(t);await h.pair();
  h.rows[1].title='硕士论文修改';h.rows[2].title='毕业论文修改';
  await h.send('查看历史会话');await h.send('选第一个');
  const choices=await h.send('继续上次的论文修改，先检查摘要');
  assert.match(choices,/附带的任务未发送[\s\S]*1\. 硕士论文修改[\s\S]*2\. 毕业论文修改/);
  assert.equal(h.tasks.length,0);
  assert.equal(h.bridge().work!.snapshot().selected?.id,'id1');
  assert.match(await h.send('第二个'),/已切换到「毕业论文修改」/);
  assert.equal(h.tasks.length,0);
  assert.match(await h.send('继续上次的图书馆设计，先检查提纲'),/没有切换会话[\s\S]*没找到/);
  assert.match(await h.send('切换到第一个，检查提纲'),/没有有效的会话列表/);
  assert.equal(h.bridge().work!.snapshot().selected?.id,'id3');
  assert.equal(h.tasks.length,0);
  await h.send('找论文相关的会话');
  h.rows.splice(1,1);
  assert.match(await h.send('切换到第一个，检查提纲'),/已移出/);
  assert.equal(h.tasks.length,0);
  const scope=fixture(t,{historyScope:'projects'});await scope.pair();
  scope.rows[1].title='未开放项目论文修改';
  assert.doesNotMatch(await scope.send('继续上次的论文修改'),/已切换|未开放项目/);
  assert.equal(scope.tasks.length,0);
});

test('翻页后第三个指当前页第三条，纯数字按展示编号，查看详情后可直接接着这条聊',async t=>{
  const h=fixture(t);await h.pair();
  await h.send('帮我查看历史会话');
  assert.match(await h.send('下一页'),/8\. 测试会话 8/);
  assert.match(await h.send('看看第三个'),/会话 10 .*测试会话 10[\s\S]*接着这条聊/);
  assert.match(await h.send('接着这条聊'),/已切换到「测试会话 10」/);
  await h.send('返回列表');
  assert.match(await h.send('8'),/已切换到「测试会话 8」/);
  await h.send('返回列表');
  assert.match(await h.send('切换到第十二个'),/已切换到「测试会话 12」/);
  await h.send('返回列表');await h.send('下一页');
  assert.match(await h.send('切换到第三个'),/这一页没有[\s\S]*留在当前会话/);
  assert.match(await h.send('这条不能发出去'),/先选会话/);
  assert.equal(h.tasks.length,0);
  assert.match(await h.send('留在当前会话'),/测试会话 12/);
  await h.send('继续正常聊天');
  await h.send('第二个');
  assert.deepEqual(h.tasks.map(t=>t.text),['继续正常聊天','第二个']);
});

test('口语命令受主人和工作开关限制，未匹配的消息原样交给现有会话',async t=>{
  const h=fixture(t);await h.pair();
  const n=h.replies.length;
  for (const phrase of ['查看历史会话','切换到第三个','继续上次的论文修改']){
    await h.send(phrase,{sender:'another'});
    await h.send(phrase,{kind:'group',group:'a-group'});
  }
  assert.equal(h.replies.length,n);assert.equal(h.details.length,0);
  const original='“切换到第三个”这个按钮的文案怎么写？';
  await h.send(original);await h.send('/任务 查看历史会话');
  assert.deepEqual(h.tasks.map(t=>t.text),[original,'查看历史会话']);
  const locked=fixture(t,{localHistory:false});await locked.pair();
  assert.match(await locked.send('查看历史会话'),/未允许/);
  assert.match(await locked.send('继续上次的论文修改，直接回答'),/未允许/);
  assert.equal(locked.tasks.length,0);
  assert.match(await h.send('怎么用'),/查看历史会话.*论文相关的会话[\s\S]*继续上次的论文修改/);
});

test('有正文的中文切换在等待中可取消，不因重复或并发多派发一次',async t=>{
  for(const cancel of [true,false]){
    const h=fixture(t,{autoDesktop:true});await h.pair();
    const wait=Promise.withResolvers<void>(),tasks:Task[]=[];
    h.rows[2].desktopSource=true;
    h.engine.desktop={available:true,check:async()=>wait.promise,
      submit:async t=>{tasks.push(t);return '已答复';}};
    await h.send('查看历史会话');
    const moving=h.send('切换到第三个，检查摘要');
    assert.match(await h.send('多余的一条正文'),/已有一条/);
    if(cancel) await h.send('/停止');
    wait.resolve();await moving;
    assert.deepEqual(tasks.map(t=>[t.threadId,t.text]),cancel?[]:[['id3','检查摘要']]);
    assert.equal(h.tasks.length,0);
  }
});

test('本机摘要只采集用户文字和最终答复，剔除内部上下文、工具、推理与常见凭据',()=>{
  const row=dialogue({ status:'completed',startedAt:100,items:[
    { type:'userMessage',content:[{type:'text',text:'# Files mentioned by the user:\nprivate.png\n## My request:\n分析本次验收'},
      {type:'image',text:'secret image'}] },
    { type:'agentMessage',phase:'commentary',text:'不应外发的中间进展' },
    { type:'reasoning',text:'private thoughts' },{type:'commandExecution',text:'private command'},
    { type:'agentMessage',phase:'final_answer',text:'<environment_context>private path</environment_context>测试通过。api_key=secretpass' },
  ]});
  assert.equal(row.user,'分析本次验收');
  assert.match(row.assistant,/通过/);
  assert.doesNotMatch(JSON.stringify(row),/secret|不应外发|private/);
  assert.equal(displayTitle('','## My request:\n开始工作'),'开始工作');
  const summary=outline({ title:'验收记录',id:'a',updated:0,active:false },{ turns:[row],active:false });
  assert.match(summary,/最近提问.*分析本次验收[\s\S]*进展.*测试通过/);
});

test('QQ 浏览与桌面预览相互独立，列表更新后按原序号选择同一个 ID',async t=>{
  const h=fixture(t);await h.pair();
  assert.match(await h.send('/历史'),/1\/3 · 16 条[\s\S]*测试会话 7/);
  assert.match(await h.send('/下一页'),/8\. 测试会话 8/);
  assert.match(await h.send('/详情 8'),/之前的提问 id8[\s\S]*回答 id8/);
  assert.doesNotMatch(h.replies.at(-1)!,new RegExp(a));
  assert.equal(h.bridge().work!.snapshot().selected,undefined);
  assert.match(await h.send('/更早'),/最早的回答/);
  assert.match(await h.send('/上一页'),/回答 id8/);
  assert.match(await h.send('/返回'),/2\/3/);
  h.rows.reverse();
  await h.bridge().work!.sessions.catalog(true);
  await h.bridge().work!.sessions.read('id6');
  assert.match(await h.send('切换 8'),/已切换到「测试会话 8」[\s\S]*回答 id8/);
  assert.equal(h.tasks.length,0);
  await h.send('继续');
  assert.equal(h.tasks[0].threadId,'id8');
  assert.equal(h.tasks[0].chatOnly,false);
  assert.equal(h.tasks[0].sandbox,'workspace-write');
  assert.match(await h.send('/任务记录'),/#1/);
  assert.match(await h.send('/状态'),/测试会话 8/);
});

test('保留手工标题；无标题会话选取主题，摘要避免重复标题及同一条开场提问',()=>{
  const request='灯塔练习甲。为纸船取一个短编号，请只用文字回答。';
  assert.equal(displayTitle('手工标题。不要裁剪',request),'手工标题。不要裁剪');
  const title=displayTitle(undefined,request);
  assert.equal(title,'灯塔练习甲');
  const item={ title,id:'one',updated:1000,active:false,preview:request };
  const content={ turns:[{user:request,assistant:'SHIP8235',status:'completed',at:0}],active:false };
  const brief=outline(item,content);
  assert.match(brief,/最近提问  为纸船[\s\S]*进展  SHIP8235/);
  assert.doesNotMatch(brief,/目标|灯塔练习甲/);
  assert.doesNotMatch(outline({...item,title:request},content),/为纸船/);
  const long='甲'.repeat(160);
  assert.equal((outline({...item,preview:long},{turns:[{...content.turns[0],user:long}],active:false}).match(/甲{20,}/g)??[]).length,1);
});

test('摘要只从最新完成的真实答复提取标明的后续事项，忽略代码、已中止及历史的建议',()=>{
  const item={title:'记录',id:'one',updated:1000,active:false};
  const next='结果已核对。\n**下一步：** 补全对照图。';
  const turn={user:'请汇总',assistant:next,at:1000,status:'completed'};
  const detail=(assistant:string,status='completed')=>outline(item,{turns:[{...turn,assistant,status}],active:false});
  assert.match(detail(next),/进展  结果已核对。\n下一步  补全对照图。/);
  assert.match(detail('版本已生成。\n### 待确认\n- 接口名称是否保留？'),/待确认  接口名称是否保留？/);
  assert.doesNotMatch(detail('示例\n```md\n下一步：忽略这行\n```\n完成。'),/忽略这行/);
  assert.doesNotMatch(detail('已结束。\n```\n待办：不可见'),/不可见/);
  assert.doesNotMatch(detail(next,'failed'),/\n下一步  |进展  /);
  const stale=outline(item,{turns:[{...turn,user:'新问题',assistant:'',status:'interrupted'},turn],active:false});
  assert.match(stale,/上次答复[\s\S]*上轮已中止/);
  assert.doesNotMatch(stale,/\n下一步  /);
});

test('切换摘要精简早期背景和格式要求，保留最新限制、后续事项与完整详情',async t=>{
  const latest='请核对前一轮的结果。只回这一行，不调用工具，不读写文件。';
  const answer='首轮核对通过。'+('这是已经验收的一段数据。'.repeat(18))+'下一步需要复核编号。';
  const h=fixture(t,{},async()=>({active:false,turns:[{user:latest,assistant:answer,at:0,status:'completed'}]}));
  h.rows[0].preview='请为今年的活动设计一套入场票号，并核对每一轮的结果。只回复一行。这里是很早之前的背景资料。';
  await h.pair();
  const summary=await h.send('/切换 测试会话 1');
  assert.match(summary,/目标  请为今年.*核对每一轮的结果/);
  assert.match(summary,/最近提问  请核对前一轮的结果。不调用工具，不读写文件。/);
  assert.match(summary,/进展  首轮核对通过.*下一步需要复核编号。/);
  assert.doesNotMatch(summary,/只回这一行|只回复一行|很早之前的背景资料/);
  const detail=await h.send('/详情');
  assert.ok(detail.includes(latest)&&detail.includes(answer));
  assert.equal(h.tasks.length,0);
});

test('普通项目中的历史会话在切换后归档或移动，下一轮和分支都不能再提交',async t=>{
  for (const fork of [false,true]) {
    for (const moved of [false,true]) {
      const h=fixture(t);await h.pair();h.rows[0].bridgeSource=true;
      await h.send('查看历史会话');
      await h.send(fork?'/分支 1':'切换到第一个');
      if (moved) h.rows[0].cwd=appDir;
      else h.rows.shift();
      assert.match(await h.send('这条不能提交'),/已移出|已归档|目录已改变/);
      assert.equal(h.tasks.length,0);
    }
  }
});

test('关掉历史后不再将普通正文转往此前选中的历史或分支，仍可继续自己新建的私聊',async t=>{
  for (const fork of [false,true]) {
    const options={localHistory:true};
    const h=fixture(t,options);await h.pair();h.rows[0].bridgeSource=true;
    await h.send('查看历史会话');
    await h.send(fork?'/分支 1':'切换到第一个');
    assert.equal(h.bridge().work!.snapshot().selected?.id,'id1');
    options.localHistory=false;await h.reopen();
    assert.equal(h.bridge().work!.snapshot().selected,undefined);
    assert.doesNotMatch(await h.send('现在进度怎么样'),/测试会话 1/);
    await h.send('只在新会话中发送');await h.reopen();await h.send('接着说');
    assert.deepEqual(h.tasks.map(t=>[t.threadId,!!t.fork]),[[undefined,false],['new',false]]);
  }
});

test('用开场问题中的关键词搜索，按简写序号切换后接到原线程',async t=>{
  const h=fixture(t);await h.pair();
  h.rows[0].preview='为了发布之前先确认数据完整性';
  assert.match(await h.send('/搜索 数据完整性'),/1 条[\s\S]*测试会话 1/);
  assert.match(await h.send('/切换1'),/已切换到「测试会话 1」/);
  await h.send('继续原任务');
  assert.equal(h.tasks[0].threadId,'id1');
});

test('开启自动连接，预览不唤起会话，切换桌面后普通消息直达，重启、退出和重新选择行为一致',async t=>{
  const h=fixture(t,{autoDesktop:true});await h.pair();
  const opened:string[]=[], sent:Task[]=[];
  h.rows[1].desktopSource=true;
  h.engine.desktop={available:true,state:'ready',check:async id=>{opened.push(id);},
    submit:async task=>{sent.push(task);task.onThread?.(task.threadId!);return '本轮原文';}};
  assert.match(await h.send('/搜索 测试会话 2'),/桌面自动接续/);
  assert.match(await h.send('/详情 1'),/仅预览，未切换.*切换后用桌面权限/);
  assert.deepEqual(opened,[]);
  const switched=await h.send('/切换 1');
  assert.match(switched,/桌面端原权限[\s\S]*回答 id2[\s\S]*已自动接续/);
  assert.doesNotMatch(switched,/确认|仅对话/);
  assert.deepEqual(opened,['id2']);
  assert.equal(sent.length,0);
  assert.match(await h.send('第一次直接续聊'),/本轮原文/);
  assert.equal(h.tasks.length,0);
  await h.reopen();
  assert.match(await h.send('/状态'),/桌面端原权限/);
  await h.send('重启直接续聊');
  assert.deepEqual(sent.map(x=>[x.threadId,x.text]),[['id2','第一次直接续聊'],['id2','重启直接续聊']]);
  await h.send('/退出接续');
  await h.reopen();
  await h.send('明确使用工作台');
  assert.equal(h.tasks[0].chatOnly,true);
  assert.equal(sent.length,2);
  await h.send('/切换 测试会话 2');
  assert.equal(h.bridge().work!.snapshot().viaDesktop,true);
  await h.send('/切换 测试会话 1');
  assert.equal(h.bridge().work!.snapshot().viaDesktop,false);
  await h.send('/分支 测试会话 2');
  assert.equal(h.bridge().work!.snapshot().viaDesktop,false);
  assert.equal(opened.length,2);
});

test('手机快速连发切换和正文时仅等待一条，成功后发到新会话，失败、再次切换、停止均不误投',async t=>{
  for (const what of ['ok','fail','cancel','change','double']){
    const h=fixture(t,{autoDesktop:true});await h.pair();
    const wait=Promise.withResolvers<void>();
    const sent:string[]=[];
    h.rows[1].desktopSource=true;
    h.engine.desktop={available:true,check:async()=>{
      await wait.promise;
      if(what==='fail')throw Error('private error');
    },submit:async task=>{sent.push(task.threadId+' '+task.text);return '收到正文';}};
    await h.send('/历史');
    await h.send('/切换 1');
    const switching=h.send('/切换 2');
    const following=h.send('紧随其后的提问');
    if(what==='double') assert.match(await h.send('重复的正文'),/已有一条/);
    if(what==='cancel') assert.match(await h.send('/停止'),/已取消/);
    if(what==='change') assert.match(await h.send('/切换 3'),/未执行/);
    assert.equal(sent.length,0);
    wait.resolve();
    await Promise.all([switching,following]);
    assert.equal(h.tasks.length,0);
    if(what==='ok'||what==='double'){
      assert.deepEqual(sent,['id2 紧随其后的提问']);
      assert.match(h.replies.at(-1)!,/收到正文/);
    } else {
      assert.deepEqual(sent,[]);
      assert.ok(h.replies.some(l=>l.includes('正文未发送')));
    }
  }
});

test('自动接续也受主人、目录、账号和切换互斥约束，不会把失败的切换算为已连接',async t=>{
  const h=fixture(t,{autoDesktop:true});await h.pair();
  const opened:string[]=[],sent:string[]=[];
  h.rows[1].desktopSource=true;
  h.engine.desktop={available:true,check:async id=>{opened.push(id);throw new Error('private error');},
    submit:async task=>{sent.push(task.text);return '回复';}};
  await h.send('/历史');await h.send('/切换 1');
  await h.send('/切换 2',{sender:'outsider'});
  await h.send('/切换 2',{kind:'group',group:'group'});
  assert.equal(opened.length,0);
  assert.doesNotMatch(await h.send('/切换 2'),/已自动接续|private error/);
  assert.equal(h.bridge().work!.snapshot().selected?.id,'id1');
  h.engine.desktop.check=async id=>{opened.push(id);};
  await h.send('/切换 2');h.rows[1].cwd=sampleDir;
  assert.match(await h.send('目录变化后不要发'),/目录已改变/);
  assert.equal(sent.length,0);assert.equal(h.tasks.length,0);
  const scoped=fixture(t,{autoDesktop:true,historyScope:'projects'});await scoped.pair();
  scoped.engine.desktop=h.engine.desktop;scoped.rows[1].desktopSource=true;
  assert.match(await scoped.send('/搜索 测试会话 2'),/没有找到/);
  assert.doesNotMatch(await scoped.send('/切换 测试会话 2'),/自动接续/);
  assert.equal(opened.length,2);
});

test('QQ 创建的原会话被桌面占用时仅在明确未提交后自动接续，普通错误或手动退出均不改路重发',async t=>{
  for (const scenario of ['owner','unknown','after','error','exit','fork','otherId','wrongStage','rejected']){
    const h=fixture(t,{autoDesktop:true});await h.pair();
    const native:Task[]=[];
    h.rows[0].bridgeSource=scenario!=='unknown';
    h.engine.desktop={available:true,check:async()=>{},submit:async task=>{
      native.push(task);
      if (scenario==='rejected') throw Error('declined');
      task.onThread?.(task.threadId!);
      return '同一原会话';
    }};
    let ordinary=0;
    h.engine.work=async task=>{
      ordinary++;
      if(scenario==='after')task.onThread?.(task.threadId!);
      if(scenario==='error')throw Error('unknown');
      throw new ActiveWriter(scenario==='otherId'?'id2':'id1',scenario==='wrongStage'?undefined:'anchor');
    };
    await h.send('/历史');await h.send(scenario==='fork'?'/分支 1':'/切换 1');
    if(scenario==='exit')await h.send('/退出接续');
    const result=await h.send('只发送一次');
    assert.equal(ordinary,1);
    if(scenario==='owner'){
      assert.match(result,/同一原会话/);assert.equal(native.length,1);
      assert.equal(native[0].threadId,'id1');assert.equal(native[0].text,'只发送一次');
      assert.equal(native[0].expectedLastTurn,'anchor');
      assert.equal(h.bridge().work!.snapshot().viaDesktop,true);
      await h.reopen();
      assert.equal(h.bridge().work!.snapshot().viaDesktop,true);
      await h.send('再次发言');assert.equal(ordinary,1);assert.equal(native.length,2);
      assert.equal(native[1].expectedLastTurn,undefined);
      await h.send('/退出接续');await h.reopen();
      assert.equal(h.bridge().work!.snapshot().viaDesktop,false);
      await h.send('退出后不再代发');
      assert.equal(native.length,2);
    }else if(scenario==='rejected'){
      assert.equal(native.length,1);
      assert.equal(h.bridge().work!.snapshot().viaDesktop,false);
      await h.reopen();
      assert.equal(h.bridge().work!.snapshot().viaDesktop,false);
    }else{
      assert.equal(native.length,0);
      assert.equal(h.bridge().work!.snapshot().viaDesktop,false);
    }
  }
});

test('按来源回到原会话，同名、归档、跨目录、循环来源或切换回执失败都不能误送',async t=>{
  for (const scenario of ['ok','archived','moved','missing','self','lost','busy']) {
    const h=fixture(t,{autoDesktop:true,historyScope:'projects'});
    await h.pair();
    const [copy,,original]=h.rows;
    copy.bridgeSource=original.bridgeSource=true;
    copy.title='副本 · 同一标题';
    original.title=h.rows[4].title='同一标题';
    copy.forkedFromId=scenario==='missing'?undefined:scenario==='self'?copy.id:original.id;
    original.forkedFromId=null;
    await h.send('查看历史会话');
    await h.send('切换到第一个');
    if (scenario==='archived') h.rows.splice(2,1);
    if (scenario==='moved') original.cwd=appDir;
    if (scenario==='busy') original.active=true;
    if (scenario==='lost') h.failSend();
    const message=await h.send('回到原会话，告诉我最新进展');
    if (scenario==='ok') {
      assert.equal(h.bridge().work!.snapshot().selected?.id,original.id);
      assert.ok(h.replies.some(t=>t.includes('已切换到「同一标题」') && t.includes('回答 id3')));
      assert.deepEqual(h.tasks.map(t=>[t.threadId,!!t.fork,t.text]),[['id3',false,'告诉我最新进展']]);
      assert.match(await h.send('回到原会话'),/已切换到「同一标题」/);
      assert.equal(h.tasks.length,1);
    } else {
      assert.equal(h.bridge().work!.snapshot().selected?.id,copy.id);
      assert.equal(h.tasks.length,0,message);
      assert.match(await h.send('后面的消息也应被阻止'),/先选会话/);
      assert.equal(h.tasks.length,0);
    }
  }
});

test('未获历史权限时只提示怎样在本机开启，不重放旧问题、不自动创建副本',async t=>{
  const h=fixture(t,{localHistory:false,autoDesktop:false});
  await h.pair();
  await h.send('起点');
  let sends=0;
  h.engine.desktop={available:true,check:async()=>{},submit:async()=>{sends++;return '错误';}};
  h.engine.work=async task=>{
    assert.equal(task.threadId,'new');assert.ok(!task.fork);
    sends++;
    throw new ActiveWriter('new','anchor');
  };
  assert.match(await h.send('一个问题'),/原会话.*未提交[\s\S]*项目与权限.*自动连接/);
  assert.match(await h.send('用副本继续'),/没有创建副本/);
  assert.equal(sends,1);
  assert.equal(h.bridge().work!.snapshot().selected?.id,'new');
});

test('原会话接续成功后，重复选择和重启保留通道，关闭自动接续后不沿用桌面权限',async t=>{
  const prefs={autoDesktop:true};
  const h=fixture(t,prefs);
  await h.pair();
  const native:Task[]=[];
  h.rows[0].bridgeSource=true;
  h.rows[0].forkedFromId=null;
  h.engine.desktop={available:true,check:async()=>{},submit:async task=>{native.push(task);task.onThread?.(task.threadId!);return '桌面答复';}};
  h.engine.work=async()=>{throw new ActiveWriter('id1','anchor');};
  await h.send('查看历史会话');await h.send('切换到第一个');await h.send('第一次');
  assert.match(await h.send('回到原会话'),/桌面端原权限/);
  await h.reopen();
  assert.match(await h.send('第二次'),/桌面答复/);
  assert.deepEqual(native.map(t=>[t.threadId,t.expectedLastTurn]),[['id1','anchor'],['id1',undefined]]);
  prefs.autoDesktop=false;await h.reopen();
  assert.equal(h.bridge().work!.snapshot().viaDesktop,false);
  await h.send('第三次');
  assert.equal(native.length,2);
});

test('首句已用作标题时，保留后面的限制条件，不把它当成任务目标',()=>{
  const title='请只读示例文件，只回复代号';
  const preview=title+'。不要修改文件。';
  const content={turns:[{user:'继续核对',assistant:'通过',status:'completed',at:1}],active:false};
  const summary=outline({title,id:'t',updated:1,active:false,preview},content);
  assert.match(summary,/限制  不要修改文件。/);
  assert.doesNotMatch(summary,/目标  不要/);
});

test('客户端独占时不自动越过工作台的仅对话限制，主人确认只接续本次选择',async t=>{
  const h=fixture(t);await h.pair();
  const native:Task[]=[];
  const inspected:string[]=[];
  h.engine.desktop={available:true,check:async id=>{inspected.push(id);},submit:async task=>{
    native.push(task);return '来自桌面原会话';
  }};
  h.engine.work=async()=>{throw new ActiveWriter('id2','anchor');};
  await h.send('/历史');
  await h.send('/切换 2');
  assert.match(await h.send('第一条'),/本条消息未提交[\s\S]*原会话的权限/);
  assert.equal(native.length,0);
  await h.send('/桌面接续 确认',{sender:'outsider'});
  assert.equal(inspected.length,0);
  assert.match(await h.send('/桌面接续 确认'),/已连接 Codex 桌面端/);
  assert.equal(h.bridge().work!.snapshot().viaDesktop,true);
  const listed=await h.send('/返回');
  assert.match(listed,/2\. ● 测试会话 2\n.*桌面端原权限/);
  assert.doesNotMatch(listed,/2\. ● 测试会话 2\n.*仅对话/);
  assert.match(await h.send('/详情'),/桌面端原权限/);
  assert.match(await h.send('/上下文'),/桌面端原权限/);
  assert.doesNotMatch(await h.send('/详情 3'),/桌面端原权限/);
  assert.match(await h.send('下一条'),/来自桌面原会话/);
  assert.equal(native.length,1);
  assert.equal(native[0].threadId,'id2');assert.equal(native[0].cwd,appDir);
  await h.send('/退出接续');
  assert.match(await h.send('/返回'),/2\. ● 测试会话 2\n.*仅对话/);
  assert.doesNotMatch(await h.send('/上下文'),/桌面端原权限/);
  await h.send('/桌面接续');await h.send('/桌面接续 确认');
  await h.send('/切换 1');
  assert.equal(h.bridge().work!.snapshot().viaDesktop,false);
  assert.match(await h.send('/桌面接续 确认'),/可能读写文件/);
  assert.deepEqual(inspected,['id2','id2']);
  await h.send('/桌面接续 确认');
  assert.equal(h.bridge().work!.snapshot().viaDesktop,true);
  await h.reopen();
  assert.equal(h.bridge().work!.snapshot().selected?.id,'id1');
  assert.equal(h.bridge().work!.snapshot().viaDesktop,false);
  await h.send('/桌面接续');await h.send('/桌面接续 确认');
  h.rows.shift();
  assert.match(await h.send('移出范围后'),/已归档/);
  assert.equal(native.length,1);
});

test('返回原搜索页时编号固定，时间、当前标记与标题按照同一个线程更新',async t=>{
  const h=fixture(t);await h.pair();
  h.rows.splice(2);
  const [a,b]=h.rows;
  a.title='星桥甲'; b.title='星桥乙';
  const next=Date.now()+180_000;
  const first=await h.send('/搜索 星桥');
  assert.match(first,/1\. 星桥甲[\s\S]*2\. 星桥乙/);
  await h.send('/切换 2');
  await h.send('继续');
  b.updated=next;b.title='星桥乙更新';
  h.rows.reverse();
  assert.match(await h.send('/详情 1'),/会话 1 · 星桥甲.*仅预览，未切换[\s\S]*\/切换 1/);
  const page=await h.send('/返回');
  assert.match(page,/搜索「星桥」[\s\S]*1\. 星桥甲[\s\S]*2\. ● 星桥乙更新/);
  assert.ok(page.includes(stamp(next)));
  assert.match(await h.send('/详情 2'),/会话 2 · 星桥乙更新.*QQ 当前/);
  assert.doesNotMatch(h.replies.at(-1)!,/\/切换 2/);
  assert.match(await h.send('/上下文 1'),/仅预览，未切换/);
  assert.match(await h.send('/详情 星桥甲'),/会话预览.*仅预览，未切换/);
  assert.equal(h.bridge().work!.snapshot().selected?.id,b.id);
  assert.match(await h.send('/搜索 星桥'),/1\. ● 星桥乙更新[\s\S]*2\. 星桥甲/);
});

test('原列表中已归档和换目录的记录不泄露原文，也不会把旧序号派给其他会话',async t=>{
  const h=fixture(t);await h.pair();
  await h.send('/历史');
  await h.send('/详情 1');
  h.rows.shift();
  h.rows[0].cwd=sampleDir;
  assert.match(await h.send('/更早'),/已归档/);
  const list=await h.send('/返回');
  assert.match(list,/1\. 已移出会话范围[\s\S]*2\. 已移出会话范围[\s\S]*3\. 测试会话 3/);
  assert.doesNotMatch(list,/测试会话 [12]\n/);
  assert.match(await h.send('/详情 1'),/已归档/);
  assert.match(await h.send('/上下文 2'),/目录已改变/);
  assert.match(await h.send('/切换 2'),/目录已改变/);
  assert.equal(h.bridge().work!.snapshot().selected,undefined);
  assert.deepEqual(h.details,['id1']);
  assert.match(await h.send('/切换 3'),/测试会话 3/);
});

test('正在运行的桥接任务暂时未写完时不误报中止，其他轮次的真实中止仍保留',async t=>{
  const h=fixture(t,{},async()=>({active:false,turns:[
    {user:'本次提问',assistant:'',status:'interrupted',at:Math.floor(Date.now()/1000)*1000},
    {user:'之前提问',assistant:'',status:'interrupted',at:1},
  ]}));
  await h.pair();
  await h.send('/历史');
  await h.send('/切换 1');
  let finish!: (v:string)=>void;
  const pending = new Promise<string>(resolve=>{finish=resolve;});
  h.engine.work=async task=>{
    task.onThread?.(task.threadId!);
    task.onSteer?.(async()=>{});
    return pending;
  };
  const task=h.send('本次提问');
  try {
    await new Promise(resolve=>setImmediate(resolve));
    assert.match(await h.send('/详情'),/最近.*进行中[\s\S]*较早.*已中止/);
    assert.match(await h.send('/上下文'),/还在运行/);
    assert.match(await h.send('/详情 3'),/最近.*已中止/);
    assert.match(await h.send('/返回'),/1\. ● 测试会话 1\n.*运行中/);
  } finally { finish('完成'); await task; }
  assert.match(await h.send('/详情'),/最近.*已中止/);
});

test('恢复会话至保存本轮之间，预览说明已有答复来自上一轮，分支不占用原会话',async t=>{
  const h=fixture(t);await h.pair();await h.send('/历史');
  for (const fork of [false,true]) {
    await h.send(fork?'/分支 1':'/切换 1');
    let finish!: (v:string)=>void;
    const pending=new Promise<string>(resolve=>{finish=resolve;});
    h.engine.work=async()=>pending;
    const task=h.send('开始这一轮');
    try {
      await new Promise(resolve=>setImmediate(resolve));
      const detail=await h.send('/详情 1');
      if (fork) assert.doesNotMatch(detail,/任务执行中/);
      else {
        assert.match(detail,/任务执行中，以下为已保存的对话。发 \/进度/);
        assert.match(await h.send('/上下文'),/上次答复.*回答 id1[\s\S]*还在运行/);
      }
    } finally { finish('完成'); await task; }
    assert.doesNotMatch(await h.send('/详情 1'),/任务执行中/);
  }
});

test('桌面接续只等待当前一轮，拒绝排队、补充和运行中切换，停止后仍可核对原会话',async t=>{
  const h=fixture(t);await h.pair();h.rows[1].desktopSource=true;
  let began!:()=>void;
  const started=new Promise<void>(resolve=>{began=resolve;});
  const delivered:string[]=[];
  h.engine.desktop={available:true,check:async()=>{},submit:async task=>{
    delivered.push(task.text);began();
    return new Promise<string>(resolve=>task.signal.addEventListener('abort',()=>resolve('迟到的回复'),{once:true}));
  }};
  await h.send('/搜索 测试会话 2');
  assert.match(await h.send('/切换 1'),/桌面接续 确认.*可能读写文件/);
  assert.match(await h.send('/桌面接续 确认'),/已连接/);
  const task=h.send('接续中的一轮');
  try {
    await started;
    assert.match(await h.send('/排队 不该执行'),/不排队/);
    assert.match(await h.send('另一条'),/本条未发送/);
    assert.match(await h.send('/补充 也不该执行'),/没有可补充/);
    assert.match(await h.send('/退出接续'),/当前任务结束/);
    assert.match(await h.send('/切换 1'),/不能更换/);
    assert.equal(h.bridge().work!.snapshot().queue,0);
  } finally {await h.send('/停止');await task;}
  assert.deepEqual(delivered,['接续中的一轮']);
  assert.equal(h.tasks.length,0);
  assert.match(await h.send('/结果'),/桌面端的任务可能仍在执行/);
  assert.doesNotMatch(h.replies.join(' '),/迟到的回复/);
  assert.match(await h.send('/详情'),/测试会话 2.*桌面端原权限/);
  assert.match(await h.send('/退出接续'),/恢复|工作台权限/);
  assert.equal(h.bridge().work!.snapshot().viaDesktop,false);
});

test('跨目录续聊持久化，禁止越权新建，切回项目恢复原会话',async t=>{
  const h=fixture(t);await h.pair();
  await h.send('原项目新会话');
  assert.match(await h.send('/搜索 测试会话 2'),/1 条[\s\S]*仅对话/);
  assert.match(await h.send('/切换 1'),/仅对话[\s\S]*进展/);
  assert.match(await h.send('/上下文'),/回答 id2/);
  await h.reopen();
  await h.send('继续讨论');
  assert.equal(h.tasks[1].chatOnly,true);
  assert.equal(h.tasks[1].sandbox,'read-only');
  assert.equal(h.tasks[1].threadId,'id2');
  assert.equal(h.tasks[1].cwd,appDir);
  assert.match(await h.send('/新建 直接修改'),/未执行/);
  assert.equal(h.tasks.length,2);
  await h.send('/项目 示例');
  await h.send('原项目继续');
  assert.equal(h.tasks[2].threadId,'new');
  assert.equal(h.tasks[2].cwd,sampleDir);
});

test('主人权限和会话范围在搜索、预览、选中和执行时均有效',async t=>{
  const h=fixture(t,{historyScope:'projects'});await h.pair();
  await h.send('/详情 1',{sender:'other'});
  assert.equal(h.replies.length,1);
  await h.send('/历史',{kind:'group',group:'group'});
  assert.equal(h.replies.length,1);
  assert.match(await h.send('/历史'),/15 条/);
  assert.match(await h.send('/搜索 测试会话 2'),/没有找到/);
  await assert.rejects(h.bridge().work!.choose('id2'),/移出/);
  assert.equal(h.details.length,0);
  assert.match(await h.send('/切换 测试会话 4'),/仍在运行/);
  assert.equal(h.bridge().work!.snapshot().selected,undefined);
  await h.send('/搜索 测试会话 3');
  h.rows.splice(2,1);
  assert.match(await h.send('/切换 1'),/已归档/);
  assert.equal(h.tasks.length,0);
});

test('切换期间的消息不会误投上一会话，摘要失败时原目标不变',async t=>{
  let end!: (c:Conversation)=>void;
  const waiting=new Promise<Conversation>(r=>{end=r;});
  const h=fixture(t,{},async(_,id)=>{
    if (id==='id3') throw new Error('private error');
    return waiting;
  });
  await h.pair();
  await h.send('/历史');
  const choosing=h.send('/切换 1');
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(await h.send('不要误发'),/未执行/);
  end({active:false,turns:[]});await choosing;
  assert.doesNotMatch(await h.send('/切换 3'),/private error/);
  assert.match(await h.send('不要误发到上一条'),/先选会话/);
  assert.equal(h.tasks.length,0);
  assert.match(await h.send('留在当前会话'),/测试会话 1/);
  await h.send('继续原会话');
  assert.equal(h.tasks.length,1);
  assert.equal(h.tasks[0].threadId,'id1');
});

test('长标题和多页回复保留操作入口，详情翻页不丢失末尾文字',async t=>{
  const h=fixture(t,{},async()=>({ active:false,turns:[{ user:'问题',assistant:'🍀'.repeat(900)+'最后一行',at:0,status:'completed' }] }));
  await h.pair();
  for(const row of h.rows) row.title='很长的标题'.repeat(60);
  const text=listText(h.rows,1);
  assert.ok(Array.from(text).length<1000);
  assert.match(text,/下一页/);
  await h.send('历史会话');
  assert.match(await h.send('详情 1'),/下一页/);
  const last=await h.send('下一页');
  assert.match(last,/最后一行/);
  assert.doesNotMatch(last,/\ufffd/);
});
