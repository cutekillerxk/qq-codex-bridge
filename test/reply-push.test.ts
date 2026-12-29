import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { ApiError } from '@tencent-connect/qqbot-nodejs';
import { Bridge } from '../src/bridge.ts';
import { appDir, sampleDir, settingsFrom } from '../src/config.ts';
import { Codex } from '../src/codex.ts';
import { digest, type Engine, type Message, type ReplyTurn } from '../src/core.ts';
import { ReplyPush } from '../src/reply-push.ts';
import { sendOwnerUpdate } from '../src/qq.ts';
import { Store } from '../src/store.ts';

const sender='test-owner';
const owner=digest('c2c\0'+sender);
const base={kind:'c2c',sender,id:'private-test',time:Date.now(),text:'推送状态'} satisfies Message;
const settings=settingsFrom({appId:'1000001',projects:{示例:sampleDir},localHistory:true,pushReplies:true},
  {secret:'synthetic-private-key'},{});
const turn=(id:string,answer='答复 '+id,status='completed'):ReplyTurn=>({id,status,answer});
function fixture(t:TestContext) {
  const store=new Store();
  store.put('owner',owner);
  const a={id:'a',cwd:sampleDir,revision:1};
  let selected:typeof a|undefined=a;
  const work={busy:false,pushTarget:()=>selected};
  const bodies:ReplyTurn[]=[turn('historic')];
  const reads:string[]=[];
  const sent:string[]=[];
  const logs:string[]=[];
  let encrypted='';
  const effects:{beforeRead?:(full:number)=>Promise<void>;afterPost?:()=>void|Promise<void>}={};
  const read=async(cwd:string,id:string,full=0)=>{
    assert.equal(cwd,sampleDir);
    reads.push(id);
    await effects.beforeRead?.(full);
    return full ? bodies.slice(0,full) : bodies.map(({id,status,completedAt})=>({id,status,completedAt}));
  };
  const make=()=>{
    const p=new ReplyPush(settings,store,work,read,{
      send:async (to,who,text)=>{
        assert.equal(to,sender);assert.equal(who,owner);
        sent.push(text);await effects.afterPost?.();
      },
      changed(){},log:text=>logs.push(text),
    },{spacingMs:0,intervalMs:0,protect:(text)=>{encrypted=text;return 'opaque';},reveal:()=>encrypted});
    p.connection(true);
    return p;
  };
  const p=make();
  t.after(()=>{p.close();store.close();});
  return {p,work,bodies,sent,reads,logs,store,effects,make,
    select:(id?:string)=>{selected=id?{id,cwd:sampleDir,revision:++a.revision}:undefined;}};
}

test('仅主人单聊可登记加密收件人；旧记录、草稿、过程和中断不推送，跨重启不重发',async t=>{
  const {p,reads,sent,bodies,store,logs,make}=fixture(t);
  for(const m of [{...base,kind:'group' as const},{...base,group:'g'},{...base,sender:'outsider'}]){
    p.ownerMessage(m);await p.poll();
  }
  assert.equal(reads.length,0);
  p.ownerMessage(base);await p.poll();
  assert.equal(store.get('pushAddress'),'opaque');
  assert.equal(p.status().state,'ready');
  assert.equal(sent.length,0);
  bodies.unshift(turn('progress','过程','inProgress'),turn('failed','异常','failed'),turn('aborted','中止','interrupted'));
  await p.poll();assert.equal(sent.length,0);
  bodies[0]=turn('progress','处理完成 '+settings.secret+' '+settings.appId);
  await Promise.all([p.poll(),p.poll(),p.poll()]);
  assert.equal(sent.length,1);
  assert.match(sent[0],/桌面新回复.*\n处理完成/);
  assert.ok(!sent[0].includes(settings.secret) && !sent[0].includes(settings.appId));
  assert.doesNotMatch(JSON.stringify([logs,p.status()]),/test-owner|处理完成|synthetic|opaque/);
  p.close();
  const next=make();
  await next.poll();assert.equal(sent.length,1);
  bodies.unshift(turn('after-restart','再次答复'));
  await next.poll();assert.equal(sent.length,2);
  store.unbind();assert.equal(store.get('pushAddress'),undefined);
  bodies.unshift(turn('post-unbind'));
  await next.poll();assert.equal(sent.length,2);next.close();
});

test('桌面占用期间临时标为 interrupted 的同一轮完成后只发一次，不发送确实已中止的轮次',async t=>{
  for(const beforeConnect of [true,false]) {
    const {p,bodies,sent}=fixture(t);
    p.ownerMessage(base);
    if (!beforeConnect) await p.poll();
    bodies.unshift({...turn('writer','','interrupted'),completedAt:null},
      {...turn('cancelled','不发','interrupted'),completedAt:410});
    await p.poll();await p.poll();
    assert.equal(sent.length,0);
    bodies[0]={...turn('writer','桌面最终答复'),completedAt:415};
    await p.poll();await p.poll();
    assert.deepEqual(sent,['Codex · 桌面新回复\n桌面最终答复']);
  }
});

test('撤回最近一轮后露出的旧记录、目录失效期间和重新授权前的回复都不会被补发',async t=>{
  const {p,sent,bodies,effects}=fixture(t);
  bodies.unshift(...Array.from({length:15},(_,i)=>turn('old-'+i)));
  p.ownerMessage(base);await p.poll();
  bodies.shift();
  bodies.push(turn('previous-page'));
  await p.poll();
  bodies.unshift(turn('new-normal'));await p.poll();
  effects.beforeRead=async()=>{throw Error('archive');};
  await p.poll();
  assert.equal(p.status().state,'error');
  bodies.unshift(turn('not-authorized'));effects.beforeRead=undefined;
  await p.poll();assert.equal(p.status().state,'ready');
  bodies.unshift(turn('after'));await p.poll();
  assert.deepEqual(sent.map(s=>s.split('\n').at(-1)),['答复 new-normal','答复 after']);
});

test('完整换页须验证较新的完成时间，长消息在会话内撤回也停止发送其余部分',async t=>{
  const {p,sent,bodies,effects}=fixture(t);
  bodies[0].completedAt=500;
  p.ownerMessage(base);await p.poll();
  bodies[0]={...turn('undo'),completedAt:400};await p.poll();
  bodies[0]={...turn('later','新'.repeat(1800)),completedAt:525};
  effects.afterPost=()=>{bodies.shift();};
  await p.poll();
  assert.equal(sent.length,1);
  assert.match(sent[0],/1\/3\n新/);
});

test('按轮次、客户端标识去重，相同文字的独立桌面回复仍按时间顺序送达',async t=>{
  const {p,sent,bodies,work}=fixture(t);
  p.ownerMessage(base);await p.poll();
  work.busy=true;
  bodies.unshift(turn('local','重复文字'),{...turn('queue','重复文字'),clientIds:['fromQQ']},
    turn('desktop','重复文字'),turn('desktop2','较早的回复'));
  await p.poll();
  p.record('a','turn','local');p.record('a','client','fromQQ');
  work.busy=false;
  await p.poll();await p.poll();
  assert.deepEqual(sent.map(s=>s.split('\n').at(-1)),['较早的回复','重复文字']);
  bodies.unshift(turn('again','重复文字'));await p.poll();
  assert.equal(sent.length,3);
});

test('读取期间切换、来回切换、撤销权限、断线、暂停或关闭都会阻止旧消息',async t=>{
  for (const mode of ['switch','aba','unset','unbind','offline','pause','close']) {
    const {p,bodies,store,select,effects,sent}=fixture(t);
    p.ownerMessage(base);await p.poll();
    bodies.unshift(turn('stale'));
    effects.beforeRead=async full=>{
      if (!full) return;
      if(mode==='switch'||mode==='aba')select('b');
      if(mode==='aba')select('a');
      if(mode==='unset')select();
      if(mode==='unbind')store.unbind();
      if(mode==='offline')p.connection(false);
      if(mode==='pause')p.ownerMessage(base,'pause');
      if(mode==='close')p.close();
    };
    await p.poll();assert.equal(sent.length,0,mode);
  }
});

test('切换、暂停恢复或重新连接时仅接收之后的新回复，长消息中途切换即停',async t=>{
  const {p,bodies,sent,select,store,effects}=fixture(t);
  p.ownerMessage(base);await p.poll();
  select('b');bodies.unshift(turn('old-b'));await p.poll();
  p.ownerMessage(base,'pause');assert.equal(store.get('pushAddress'),undefined);
  bodies.unshift(turn('paused'));await p.poll();
  p.ownerMessage(base,'resume');await p.poll();
  p.connection(false);bodies.unshift(turn('offline'));await p.poll();p.connection(true);await p.poll();
  assert.equal(sent.length,0);
  effects.afterPost=()=>select('c');
  bodies.unshift(turn('long','松'.repeat(1200)));await p.poll();
  assert.equal(sent.length,1);assert.match(sent[0],/1\/2/);
  await p.poll();assert.equal(sent.length,1);
});

test('甲的发送回执未到时先跟随乙，乙的首条新回复不丢失，同一时刻只发送一条',async t=>{
  const {p,bodies,sent,select,effects}=fixture(t);
  const slow=Promise.withResolvers<void>(),started=Promise.withResolvers<void>();
  p.ownerMessage(base);await p.poll();
  effects.afterPost=async()=>{
    if(sent.length===1){started.resolve();await slow.promise;}
  };
  bodies.unshift(turn('a1','甲'.repeat(1000)));
  const first=p.poll();await started.promise;
  select('b');bodies.splice(0,bodies.length,turn('old-b'));
  const adoption=p.poll();
  await new Promise<void>(resolve=>setImmediate(resolve));
  const state=p.status().state;
  bodies.unshift(turn('b1','乙的第一条回复'));
  const second=p.poll();
  await new Promise<void>(resolve=>setImmediate(resolve));
  const pending=sent.length;
  slow.resolve();
  await Promise.all([first,adoption,second]);await p.poll();await p.poll();
  assert.equal(pending,1);
  assert.equal(sent.length,2);
  assert.match(sent[0],/1\/2\n甲/);
  assert.match(sent[1],/桌面新回复\n乙的第一条回复$/);
  assert.equal(state,'ready');
});

test('等甲回执时，乙的待发回复在切回甲、暂停、断线或撤回后不会发出',async t=>{
  for (const mode of ['back','pause','offline','undo']) {
    const {p,bodies,sent,select,effects,logs}=fixture(t);
    const slow=Promise.withResolvers<void>(),started=Promise.withResolvers<void>();
    p.ownerMessage(base);await p.poll();
    effects.afterPost=async()=>{
      if (sent.length===1) {
        started.resolve();await slow.promise;
        throw Error('old acknowledgement failed');
      }
    };
    bodies.unshift(turn('a1'));
    const first=p.poll();await started.promise;
    select('b');bodies.splice(0,bodies.length,turn('old-b'));
    const adoption=p.poll();
    await new Promise<void>(resolve=>setImmediate(resolve));
    bodies.unshift(turn('b1'));
    const queued=p.poll();
    await new Promise<void>(resolve=>setImmediate(resolve));
    if (mode==='back') {select('a');bodies.splice(0,bodies.length,turn('a1'));}
    if (mode==='pause') p.ownerMessage(base,'pause');
    if (mode==='offline') p.connection(false);
    if (mode==='undo') bodies.shift();
    const current=p.poll();
    slow.resolve();await Promise.all([first,adoption,queued,current]);
    if (mode==='pause') p.ownerMessage(base,'resume');
    if (mode==='offline') p.connection(true);
    await p.poll();
    bodies.unshift(turn('next'));await p.poll();await p.poll();
    assert.deepEqual(sent.map(s=>s.split(' ').at(-1)),['a1','next'],mode);
    assert.ok(!logs.some(l=>l.includes('回执不明')),mode);
    assert.equal(p.status().state,'ready',mode);
  }
});

test('切换后迟到的旧读取失败不重置新会话，快速往返时也按每次选择隔离',async t=>{
  for (const back of [false,true]) {
    const {p,bodies,sent,select,effects,logs}=fixture(t);
    const blocked=Promise.withResolvers<void>(),started=Promise.withResolvers<void>();
    p.ownerMessage(base);await p.poll();
    effects.beforeRead=async full=>{
      if (!full) return;
      effects.beforeRead=undefined;started.resolve();await blocked.promise;
      throw Error('stale read');
    };
    bodies.unshift(turn('first'));
    const first=p.poll();await started.promise;
    select('b');if(back)select('a');
    bodies.splice(0,bodies.length,turn('previous'));
    const adoption=p.poll();await new Promise<void>(resolve=>setImmediate(resolve));
    blocked.resolve();await Promise.all([first,adoption]);
    bodies.unshift(turn('fresh'));await p.poll();await p.poll();
    assert.deepEqual(sent,['Codex · 桌面新回复\n答复 fresh']);
    assert.ok(!logs.some(l=>l.includes('正在重试')));
    assert.equal(p.status().state,'ready');
  }
});

test('切换后立刻从 QQ 续聊时先记录历史，任务结束后只推送同期新增的桌面答复',async t=>{
  const {p,work,bodies,sent,select}=fixture(t);
  p.ownerMessage(base);await p.poll();
  select('b');work.busy=true;
  bodies.splice(0,bodies.length,turn('old-b'));await p.poll();
  bodies.unshift(turn('qq'),turn('desktop'));await p.poll();
  assert.equal(sent.length,0);
  p.record('b','turn','qq');work.busy=false;
  await p.poll();await p.poll();
  assert.deepEqual(sent,['Codex · 桌面新回复\n答复 desktop']);
});

test('回执丢失时不重试，下一轮仍能正常推送，不外发调试信息',async t=>{
  const {p,bodies,sent,logs,effects}=fixture(t);
  p.ownerMessage(base);await p.poll();
  effects.afterPost=()=>{throw Error('private SDK data');};
  bodies.unshift(turn('unknown'));await p.poll();await p.poll();
  assert.equal(sent.length,1);assert.equal(p.status().state,'error');
  assert.doesNotMatch(JSON.stringify(logs),/private SDK/);
  effects.afterPost=undefined;bodies.unshift(turn('later'));await p.poll();
  assert.equal(sent.length,2);assert.equal(p.status().state,'ready');
});

test('发送接口限定已绑定私聊，主动请求不借用 msg_id、event_id 或召回次数',async()=>{
  const requests:unknown[]=[];
  const bot={send:async(opts:unknown)=>{requests.push(opts);return {id:'receipt',timestamp:1};}};
  await assert.rejects(sendOwnerUpdate(bot,'somebody-else',owner,'不应发送'),/校验/);
  await sendOwnerUpdate(bot,sender,owner,'正文');
  assert.deepEqual(requests,[{target:{scope:'c2c',targetId:sender},msgType:0,content:'正文'}]);
  for (const code of [40034100,40034105]) {
    await assert.rejects(sendOwnerUpdate({send:async()=>{throw new ApiError('private',400,'',code);}},sender,owner,'正文'),new RegExp(String(code)));
  }
  await assert.rejects(sendOwnerUpdate({send:async()=>({id:'',timestamp:1})},sender,owner,'正文'),/未确认/);
});

test('只对当前账号中的已选 ID 和目录读取最终文字，拒绝切换账号、归档、宽泛结果和路径漂移',async()=>{
  const engine=new Codex(settings);
  const calls:string[]=[];
  const row={id:'chosen',cwd:sampleDir,originator:'qq_codex_bridge'};
  let rows=[row];
  const rpc={request:async(method:string,p:Record<string,unknown>)=>{
    calls.push(method);
    if(method==='thread/list'){
      assert.equal(p.currentAccountOnly,true);assert.equal(p.archived,false);
      assert.equal(p.cwd,sampleDir);assert.deepEqual(p.includedThreadIds,['chosen']);
      return {data:rows};
    }
    assert.equal(p.threadId,'chosen');
    if(method==='thread/read')return {thread:row};
    assert.equal(method,'thread/turns/list');
    const items=[{type:'userMessage',clientId:'local',content:[{type:'text',text:'提问'}]},
      {type:'agentMessage',phase:'commentary',text:'内部过程'},
      {type:'commandExecution',text:'内部命令'},{type:'reasoning',text:'内部推理'},
      {type:'agentMessage',phase:'final_answer',text:'唯一答复'}];
    return {data:[{id:'visible',status:'completed',items},
      {id:'hidden',status:'completed',items:items.slice(0,-1)}]};
  }};
  Object.assign(engine,{indexRequest:(fn:(r:typeof rpc)=>unknown)=>fn(rpc)});
  let out=await engine.replyTurns(sampleDir,'chosen');assert.ok(!out[0].answer);
  out=await engine.replyTurns(sampleDir,'chosen',2);
  assert.equal(out[0].answer,'唯一答复');assert.deepEqual(out[0].clientIds,['local']);
  assert.equal(out[1].answer,'');
  assert.doesNotMatch(JSON.stringify(out),/提问|内部/);
  calls.length=0;
  await assert.rejects(engine.replyTurns(appDir,'chosen',2));
  assert.equal(calls.length,0);
  for (rows of [[],[row,row],[{...row,id:'other'}],[{...row,cwd:appDir}]]) {
    await assert.rejects(engine.replyTurns(sampleDir,'chosen',2));
  }
  assert.ok(calls.every(method=>method==='thread/list'));
});

test('QQ 回执正常或不明不重复发，超过被动回复窗口的最终结果可主动送达一次',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const store=new Store();store.put('owner',owner);
  const active:string[]=[],passive:string[]=[];
  const bodies=[turn('before')];
  const engine:Engine={
    list:async()=>[{id:'a',cwd:sampleDir,title:'文字校验',updated:Date.now(),active:false,bridgeSource:true}],
    peek:async()=>'',work:async task=>{
      assert.equal(task.threadId,'a');
      task.onThread?.('a');
      task.onQQOrigin?.('a','turn',task.text);
      bodies.unshift(turn(task.text));
      if (task.text==='模拟超时') t.mock.timers.tick(3600_000);
      return '答复 '+task.text;
    },
  };
  const bridge=new Bridge({...settings,timeoutMs:7200_000},store,engine,async(_,text)=>{
    passive.push(text);
    if (text.includes('答复 网络中断')) throw Error('uncertain');
  });
  t.after(async()=>{await bridge.close();store.close();});
  const push=bridge.push=new ReplyPush(settings,store,bridge.work!,async()=>bodies,{
    send:async(_,__,text)=>{active.push(text);},changed(){},log(){},
  },{intervalMs:0,spacingMs:0,protect:()=>'opaque'});
  bridge.work!.onQQOrigin=push.record;
  push.connection(true);
  let n=0;
  for (const text of ['查看历史会话','切换到第一个','正常','网络中断','模拟超时']) {
    await bridge.handle({...base,time:Date.now(),id:'test'+(++n),text});await push.poll();
  }
  await push.poll();
  assert.equal(passive.filter(s=>s.includes('答复 正常')).length,1);
  assert.equal(passive.filter(s=>s.includes('答复 网络中断')).length,1);
  assert.equal(bridge.work!.snapshot().recent[0].delivery,'expired');
  assert.deepEqual(active,['Codex · 桌面新回复\n答复 模拟超时']);
});

test('全部本地会话模式跨项目预览、切换、重启和回到原项目时，推送仅跟随实际选择',async t=>{
  const s={...settings,historyScope:'all' as const,autoDesktop:true};
  const store=new Store();store.put('owner',owner);
  const output:string[]=[],replies:string[]=[];
  const history=new Map([['sample',[turn('old1')]],['another',[turn('old2')]]]);
  const engine:Engine={
    list:async()=>[
      {id:'sample',title:'示例练习',cwd:sampleDir,active:false,updated:2000,bridgeSource:true},
      {id:'another',title:'外部练习',cwd:appDir,active:false,updated:1000,bridgeSource:true},
    ],
    peek:async()=>'',work:async()=>{throw Error('commands must not run tasks');},
    detail:async(_,id)=>({active:false,turns:[{at:1,user:'问',assistant:'历史'+id,status:'completed'}]}),
  };
  let envelope='';
  const start=()=>{
    const b=new Bridge(s,store,engine,async(_,message)=>{replies.push(message);});
    b.push=new ReplyPush(s,store,b.work!,async(cwd,id)=>{
      assert.equal(cwd,id==='another'?appDir:sampleDir);
      return history.get(id)!;
    },{send:async(_,__,body)=>{output.push(body);},changed(){},log(){}},
    {intervalMs:0,spacingMs:0,protect:v=>{envelope=v;return 'opaque';},reveal:()=>envelope});
    b.push.connection(true);
    return b;
  };
  let bridge=start(),n=0;
  t.after(async()=>{await bridge.close();store.close();});
  const send=async(text:string)=>{
    await bridge.handle({...base,id:String(++n),time:Date.now(),text});
    await bridge.push!.poll();
    return replies.at(-1)!;
  };
  assert.match(await send('查看历史会话'),/2 条/);
  assert.match(await send('切换到第一个'),/已切换到.*示例练习/);
  assert.match(await send('看看第二个'),/仅预览/);
  history.get('another')!.unshift(turn('before-selection'));
  history.get('sample')!.unshift(turn('while-previewing'));
  await bridge.push!.poll();
  assert.match(await send('接着这条聊'),/已切换到.*外部练习[\s\S]*仅对话/);
  history.get('another')!.unshift(turn('selected'));
  history.get('sample')!.unshift(turn('no-longer-selected'));
  await bridge.push!.poll();
  await bridge.close();bridge=start();
  assert.equal(bridge.work!.snapshot().selected?.id,'another');
  await bridge.push!.poll();
  history.get('another')!.unshift(turn('after-restart'));
  await bridge.push!.poll();
  await send('/项目 示例');
  assert.equal(bridge.work!.snapshot().selected?.id,'sample');
  history.get('sample')!.unshift(turn('returned'));
  await bridge.push!.poll();
  assert.deepEqual(output.map(x=>x.split(' ').at(-1)),['while-previewing','selected','after-restart','returned']);
});

test('私聊命令只接受已绑定主人，状态、暂停和恢复不产生 Codex 任务',async t=>{
  const store=new Store();store.put('owner',owner);
  const replies:string[]=[];
  const engine:Engine={work:async()=>{throw Error('unexpected');},list:async()=>[],peek:async()=>''};
  const bridge=new Bridge(settings,store,engine,async(_,text)=>{replies.push(text);});
  t.after(async()=>{await bridge.close();store.close();});
  const push=bridge.push=new ReplyPush(settings,store,bridge.work!,async()=>[],{
    send:async()=>{},changed(){},log(){},
  },{intervalMs:0,protect:()=> 'opaque'});
  push.connection(true);
  let n=0;
  const send=(text:string,extra:Partial<Message>={})=>bridge.handle({...base,id:String(++n),text,...extra});
  await send('推送状态',{sender:'other'});await send('暂停推送',{kind:'group',group:'fake'});
  assert.equal(replies.length,0);assert.equal(push.status().state,'address');
  await send('推送状态');assert.match(replies.at(-1)!,/等待选中会话/);
  await send('暂停推送');assert.equal(push.status().state,'paused');
  await send('恢复推送');assert.equal(push.status().state,'selection');
  assert.deepEqual(bridge.work!.snapshot().recent,[]);
});
