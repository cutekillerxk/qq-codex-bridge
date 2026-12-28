import {test, type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {join,parse} from 'node:path';
import {mkdtempSync,rmSync,writeFileSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {Bridge} from '../src/bridge.ts';
import {Store} from '../src/store.ts';
import {appDir, preferences, sampleDir, settingsFrom} from '../src/config.ts';
import {parseDraft,publicDraft,qqProbeSettings} from '../src/desktop-config.ts';
import {Codex,runWorkspaceTurn} from '../src/codex.ts';
import {InvalidParams,type Transport} from '../src/rpc.ts';
import {type Engine,type Task,type Settings,type ThreadInfo} from '../src/core.ts';

const defaults=settingsFrom({localHistory:true,projects:{A:sampleDir,B:appDir}},{},{});
const barrier=()=>{
  const gate=Promise.withResolvers<void>(), entered=Promise.withResolvers<void>();
  return {async wait(){entered.resolve();await gate.promise;},entered:entered.promise,release:gate.resolve};
};
function simulate(t:TestContext,store=new Store()) {
  let bridge:Bridge, counter=0;
  const rows:ThreadInfo[]=Array.from({length:10},(_,i)=>({id:String(i+1),cwd:i===1?appDir:sampleDir,
    active:false,updated:100,title:'测试会话'+(i+1),bridgeSource:true}));
  const calls:Task[]=[], replies:string[]=[];
  const engine:Engine={list:async()=>rows,peek:async(_,id)=>'摘要'+id,work:async task=>{
    calls.push(task);task.onThread?.(task.threadId??'new');return '模拟完成';
  }};
  const mock={send:async(text:string)=>{replies.push(text);}};
  const open=(prefs:Partial<Settings>)=>{bridge=new Bridge({...defaults,...prefs},store,engine,async(_,text)=>mock.send(text));};
  open({});
  t.after(async()=>{await bridge.close();store.close();});
  const send=async(text:string)=>{
    await bridge.handle({kind:'c2c',sender:'example',id:String(++counter),text,time:Date.now()});
    return replies.at(-1)??'';
  };
  const start=async()=>{
    await send('/绑定 '+bridge.issuePairCode());await send('查看历史会话');await send('切换到第一个');
    assert.equal(bridge.work!.snapshot().selected?.id,'1');
  };
  return {store,start,send,calls,rows,engine,mock,state:()=>bridge.work!.snapshot(),
    reopen:async(prefs:Partial<Settings>={})=>{await bridge.close();open(prefs);}};
}

test('以目录恢复当前项目，改名和排序后仍续聊原会话，删掉、改指或缩小范围不会改投',async t=>{
  for (const change of ['rename','remove','reassign','restrict']) {
    const h=simulate(t);await h.start();await h.send('切换到第二个');
    const projects:Record<string,string>={A:sampleDir};
    if (change==='rename') projects.renamed=appDir;
    if (change==='reassign') projects.B=join(sampleDir,'other');
    if (change==='restrict') {
      await h.reopen({projects,historyScope:'all'});
      await h.send('查看历史会话');await h.send('切换到第二个');
    }
    await h.reopen({projects});
    await h.send('检查目标');
    if(change==='rename'){
      assert.equal(h.state().project,'renamed');
      assert.equal(h.calls[0].threadId,'2');
      assert.equal(h.calls[0].cwd,appDir);
    } else {
      assert.equal(h.state().selected,undefined);
      assert.equal(h.state().needsProject,true);
      await h.reopen({projects});
      await h.send('/任务 不应改投');
      assert.equal(h.calls.length,0);
      await h.send('/项目 A');await h.send('已选好');
      assert.equal(h.calls[0].threadId,'1');
    }
  }
});

test('旧版已启用历史且没有范围字段，升级保留范围、项目外会话和再次启动的续聊目标',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'qq-legacy-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'prefs.json');
  const read=(extra:Record<string,unknown>)=>{
    writeFileSync(file,JSON.stringify({appId:'1234567',vault:'local-test',localHistory:true,...extra}));
    return preferences(file);
  };
  for (const row of [{localHistory:false},{workEnabled:false},{vault:undefined},{historyScope:'projects'}]) {
    assert.equal(publicDraft(read(row),{}).historyScope,'projects');
  }
  const p=read({projects:{A:sampleDir}});
  assert.equal(publicDraft(p,{}).historyScope,'all');
  const s=settingsFrom(p,{},{});
  const h=simulate(t);await h.start();await h.reopen(s);
  await h.send('查看历史会话');await h.send('切换到第二个');
  h.store.drop('projectCwd'); // old schema persisted the alias only
  await h.reopen(s);
  assert.equal(h.state().selected?.id,'2');
  assert.equal(h.state().needsProject,false);
  await h.send('继续原会话');assert.equal(h.calls[0].threadId,'2');
  await h.reopen({...s,projects:{other:join(sampleDir,'other')}});
  assert.match(await h.send('/新建'),/目录|项目/);
  assert.equal(h.state().selected?.id,'2');
  assert.equal(h.calls.length,1);
});

test('翻页失败后不能按未展示的新页执行，过期短序号不会变成模型正文',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const h=simulate(t);await h.start();
  h.engine.list=async()=>{throw Error('failed fetch')};
  await h.send('下一页');
  h.engine.list=async()=>h.rows;
  await h.send('切换到第二个，不能使用第九条');
  assert.equal(h.calls.length,0);
  await h.send('查看历史会话');
  t.mock.timers.tick(123000);
  assert.match(await h.send('第二个'),/过期|先选/);
  assert.equal(h.calls.length,0);
  await h.send('切换到第二个，已选好');
  assert.equal(h.calls[0].threadId,'2');
});

test('首次请求不存在的页或直接输入没展示过的全局编号，都不能接手隐藏的目标',async t=>{
  const h=simulate(t);
  await h.start();
  await h.reopen();
  assert.match(await h.send('/历史 99'),/共 2 页/);
  await h.send('切换到第二个，禁止发送');
  assert.equal(h.calls.length,0);
  await h.send('/历史 1');
  assert.match(await h.send('/切换 9'),/列表中的序号/);
  await h.send('仍不能发送');
  assert.equal(h.calls.length,0);
  await h.send('下一页');await h.send('/切换 9');await h.send('已看到第九条');
  assert.equal(h.calls[0].threadId,'9');
});

test('手动模式按标题查找、分支和指令切换都先保护旧目标，未送达摘要不提交选择',async t=>{
  for(const command of ['/切换 测试会话2','/分支 2','/切换 2','/接续 2','切换到第二个']){
    const h=simulate(t);await h.start();
    const gate=barrier();
    h.mock.send=async text=>{
      if (/已切换到|选择分支起点/.test(text)) {await gate.wait();throw Error('synthetic reply failure');}
    };
    const change=h.send(command);
    const body=h.send('模拟后续文字');
    await gate.entered;
    assert.equal(h.state().selected?.id,'1');
    gate.release();await Promise.all([change,body]);
    await h.send('未重新选择');
    assert.equal(h.calls.length,0);
    assert.equal(h.state().selected?.id,'1');
  }
});

test('项目和新会话切换等待 QQ 受理，失败和重启时保留旧目标并提示重新选择',async t=>{
  for (const command of ['/项目 B','新建一个会话','/new']) {
    const h=simulate(t);await h.start();
    const gate=barrier(),before=h.mock.send;
    h.mock.send=async text=>{
      if (/^项目 /.test(text)) {await gate.wait();throw Error('delivery failed');}
      await before(text);
    };
    const selection=h.send(command);await gate.entered;
    const next=h.send('排在切换后');
    assert.equal(h.state().project,'A');assert.equal(h.state().selected?.id,'1');
    gate.release();await Promise.all([selection,next]);
    h.mock.send=before;await h.reopen();
    assert.equal(h.state().needsSelection,true);
    assert.match(await h.send('现在进度怎么样'),/等待选择/);
    await h.send('这条不能发送');assert.equal(h.calls.length,0);
    assert.equal(h.state().selected?.id,'1');
    await h.send(command);
    assert.equal(h.state().needsSelection,false);
    await h.send('明确选择后的正文');
    assert.equal(h.calls[0].cwd,command==='/项目 B'?appDir:sampleDir);
    assert.equal(h.calls[0].threadId,undefined);
  }
});

test('失败的项目名不吞掉正文，新建会话后的一条快消息只进入新会话',async t=>{
  const h=simulate(t);await h.start();
  assert.match(await h.send('/项目 无此项目'),/电脑端/);
  await h.send('不要发到旧目标');assert.equal(h.calls.length,0);
  const gate=barrier();
  h.mock.send=async text=>{if(text.includes('下条消息将创建')) await gate.wait();};
  const selection=h.send('新建一个会话');await gate.entered;
  const body=h.send('新内容');
  assert.equal(h.calls.length,0);gate.release();await Promise.all([selection,body]);
  assert.deepEqual(h.calls.map(c=>[c.threadId,c.text]),[[undefined,'新内容']]);
});

test('写入或回读结果出错只影响当前任务，清空队列且下一轮能正常执行',async t=>{
  for(const fault of ['write','read']) {
    class Disk extends Store {
      fail=true;
      override finish(...args:Parameters<Store['finish']>){
        if (this.fail && fault==='write') {this.fail=false;throw Error('temporary storage fault');}
        return super.finish(...args);
      }
      override job(scope:string,id?:number) {
        if(this.fail && fault==='read' && id) {this.fail=false;throw Error('temporary read fault');}
        return super.job(scope,id);
      }
    }
    const h=simulate(t,new Disk());await h.start();
    const gate=barrier();
    h.engine.work=async task=>{h.calls.push(task);await gate.wait();return '完成';};
    const job=h.send('第一条');await gate.entered;await h.send('/排队 不应执行');gate.release();
    assert.match(await job,/不要重复提交/);
    assert.ok(!h.state().busy && !h.state().queue);
    assert.notEqual(h.state().recent[0].status,'running');
    assert.match(await h.send('新消息'),/完成/);
    assert.deepEqual(h.calls.map(x=>x.text),['第一条','新消息']);
  }
});

test('失败结果在回传中不再接纳队列，失败回执和执行结果分开',async t=>{
  const h=simulate(t);await h.start();
  const gate=barrier();
  h.engine.work=async task=>{h.calls.push(task);throw Error('simulated')};
  const original=h.mock.send;
  h.mock.send=async text=>{if(text.startsWith('#1')){await gate.wait();throw Error('synthetic')}await original(text)};
  const job=h.send('失败的任务');await gate.entered;
  assert.match(await h.send('/排队 依赖任务'),/未加入/);
  gate.release();await job;
  assert.equal(h.calls.length,1);
  assert.equal(h.state().recent[0].delivery,'failed');
  assert.equal(h.state().recent[0].status,'failed');
});

test('回复窗口过期仍能按会话取回保存的结果，重启后保留未发出的状态',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const h=simulate(t);await h.start();
  h.engine.work=async()=>{t.mock.timers.tick(3600000);return '模拟长任务结束'};
  await h.send('运行长任务');await h.reopen();
  assert.equal(h.state().recent[0].delivery,'expired');
  assert.match(await h.send('查看结果'),/窗口已过[\s\S]*模拟长任务结束/);
});

test('桌面停止等待、已确认撤回和普通中止按各自证据展示',async t=>{
  for(const mode of ['waiting','withdrawn','stopped'] as const) {
    const h=simulate(t);await h.start();
    const run=barrier();
    const submit=async(task:Task)=>{
      await run.wait();
      if (mode!=='waiting')task.onStopConfirmed?.(mode);
      throw Error('stop');
    };
    if(mode!=='stopped'){
      h.rows[0].desktopSource=true;
      h.engine.desktop={available:true,check:async()=>{},submit};
      await h.reopen({autoDesktop:true});await h.send('查看历史会话');await h.send('切换到第一个');
    }else h.engine.work=submit;
    const job=h.send('测试任务');
    await run.entered;await h.send('/停止');run.release();await job;
    const expected=mode==='waiting'?/等待.*待核对/:mode==='withdrawn'?/已撤回/:/已确认中止/;
    assert.match(h.state().recent[0].state,expected);
    assert.match(await h.send('现在进度怎么样'),expected);
  }
});

test('执行完成但恢复续聊权限失败时保留成果、停止后续队列、保留 QQ 回执',async t=>{
  const h=simulate(t);await h.start();
  const gate=barrier();
  h.engine.work=async task=>{
    h.calls.push(task);await gate.wait();
    task.onRecoveryIssue?.('续聊权限需要检查');
    return '原始工作结果';
  };
  const job=h.send('本轮');await gate.entered;
  assert.match(await h.send('/排队 下一步'),/已经排在/);
  gate.release();
  const result=await job;
  assert.match(result,/完成.*修复续聊[\s\S]*原始工作结果[\s\S]*取消其余排队/);
  await h.reopen();
  const [record]=h.state().recent;
  assert.equal(record.status,'completed');assert.equal(record.delivery,'accepted');
  assert.equal(record.recovery,'续聊权限需要检查');
  assert.equal(h.calls.length,1);
});

test('本机任务记录关联失败时不启动模型，原会话仍恢复内置权限',async()=>{
  const calls:string[]=[];
  const fake={request:async (method:string)=>{calls.push(method);}} as unknown as Transport;
  await assert.rejects(runWorkspaceTurn(fake,'T',{text:'模拟',cwd:sampleDir,signal:new AbortController().signal,
    sandbox:'read-only',onThread:()=>{throw Error('disk');}}),/无法记录目标会话.*未提交/);
  assert.deepEqual(calls,['thread/settings/update']);
});

test('状态库初始化失败后立即释放进程锁，修复数据目录后本次进程可重新打开',t=>{
  const dir=mkdtempSync(join(tmpdir(),'qq-open-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const broken=join(dir,'state.sqlite');
  writeFileSync(broken,'not a sqlite database');
  assert.throws(()=>new Store(dir));
  unlinkSync(broken);
  const store=new Store(dir);
  try {assert.throws(()=>new Store(dir),/已在此电脑运行/);} finally {store.close();}
});

test('执行失败和权限恢复失败同时保留，告知修复方式且不重跑',async()=>{
  const calls:string[]=[];
  const fake={request:async(method:string)=>{
    calls.push(method);
    if(method==='turn/start')return {turn:{id:'T',status:'failed'}};
    throw Error('sensitive diagnostics');
  }} as unknown as Transport;
  let issue='';
  await assert.rejects(runWorkspaceTurn(fake,'T',{text:'模拟',cwd:sampleDir,signal:new AbortController().signal,
    sandbox:'read-only',onRecoveryIssue:msg=>{issue=msg;}}),/未完成[\s\S]*修复续聊/);
  assert.match(issue,/修复续聊/);
  assert.doesNotMatch(issue,/sensitive/);
  assert.deepEqual(calls,['turn/start','thread/settings/update']);
});

test('历史默认限项目，内置示例随程序迁移，失效目录与 QQ 探测相互独立',()=>{
  const draft=publicDraft({},{}), other=join(appDir,'not-installed-test','sample-project');
  assert.equal(draft.historyScope,'projects');
  assert.equal(settingsFrom({}, {}, {}).historyScope,'projects');
  assert.equal(publicDraft({historyScope:'all'},{}).historyScope,'all');
  assert.equal(parseDraft(draft,{},{}).prefs.bundledSample?.path,sampleDir);
  const prefs={projects:{练习:other,正常:sampleDir},historyScope:'all' as const};
  assert.equal(publicDraft(prefs,{}).projects[0].path,other);
  assert.equal(publicDraft({...prefs,bundledSample:{name:'练习',path:other}},{}).projects[0].path,sampleDir);
  const s=settingsFrom(prefs,{}, {}, {allowMissing:true});
  assert.deepEqual(s.unavailableProjects,['练习']);
  assert.deepEqual(Object.keys(s.projects),['正常']);
  assert.throws(()=>settingsFrom(prefs,{},{}),/项目/);
  const qq=qqProbeSettings({...draft,projects:[],appId:'9000000',secret:'placeholder',codexBin:'missing'}, {}, {});
  assert.equal(qq.workEnabled,false);
  assert.equal(qq.appId,'9000000');
  assert.equal(settingsFrom({projects:{旧目录:other}}, {}, {}, {allowMissing:true}).workEnabled,false);
  const regularFile=join(appDir,'package.json');
  const invalid=settingsFrom({projects:{A:sampleDir,B:regularFile}},{},{},{allowMissing:true});
  assert.deepEqual(invalid.unavailableProjects,['B']);
  assert.equal(invalid.projects.A,sampleDir);
  assert.throws(()=>settingsFrom({projects:{root:parse(appDir).root}},{},{},{allowMissing:true}),/根目录/);
});

test('10、100、1000 条历史，切换和续聊各按目标 ID 重新查一次，兼容忽略筛选的旧索引',async()=>{
  for (const size of [10,100,1000]) {
    for (const supportsFilter of [true,false]) {
      const data=Array.from({length:size},(_,i)=>({id:String(i+1),cwd:sampleDir,name:'历史 '+(i+1),updatedAt:size-i}));
      const codex=new Codex({});
      let requests=0;
      const rpc={request:async(method:string,p:{includedThreadIds?:string[];limit:number;cursor?:string})=>{
        assert.equal(method,'thread/list');requests++;
        const items=supportsFilter && p.includedThreadIds?data.filter(t=>p.includedThreadIds!.includes(t.id)):data;
        const from=Number(p.cursor??0),to=from+p.limit;
        return {data:items.slice(from,to),nextCursor:to<items.length?String(to):undefined};
      }};
      Object.assign(codex,{indexRequest:(fn:(r:typeof rpc)=>unknown)=>fn(rpc)});
      const pages=Math.ceil(size/100);
      assert.equal((await codex.library(sampleDir,true)).length,size);
      assert.equal(requests,2*pages);
      for (let i=0;i<2;i++) {
        requests=0;
        const target=await codex.library(sampleDir,true,String(size));
        assert.deepEqual(target.map(t=>t.id),[String(size)]);
        assert.equal(requests,supportsFilter?1:pages);
      }
      codex.close();
    }
  }
});

test('定向核查使用当前账号未归档索引，兼容旧接口且不会缓存发送授权',async()=>{
  for (const legacy of [false,true]){
    const instance=new Codex({});
    const pages:Record<string,unknown>[]=[];
    let archived=false;
    const rpc={request:async (method:string,p:Record<string,unknown>)=>{
      assert.equal(method,'thread/list');
      assert.equal(p.archived,false);
      assert.equal(p.currentAccountOnly,true);
      pages.push(p);
      if (legacy && p.includedThreadIds) throw new InvalidParams('unsupported');
      return {data:archived?[]:[{id:'wanted',name:'测试',cwd:sampleDir,updatedAt:1}]};
    }};
    Object.assign(instance,{indexRequest:(fn:(r:typeof rpc)=>unknown)=>fn(rpc)});
    await Promise.all([instance.library(sampleDir,true),instance.library(sampleDir,true)]);
    assert.equal(pages.length,2);
    assert.equal((await instance.library(sampleDir,true,'wanted'))[0].id,'wanted');
    assert.deepEqual(pages[2].includedThreadIds,['wanted']);
    assert.equal(pages.length,legacy?4:3);
    archived=true;
    assert.deepEqual(await instance.library(sampleDir,true,'wanted'),[]);
    instance.close();
  }
});
