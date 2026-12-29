import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { appDir, sampleDir } from '../src/config.ts';
import { deliverDesktop, NativeDesktopLink, workbenchProgram, type DesktopRequest, type DesktopHost } from '../src/desktop-link.ts';
import { dialogue, userText } from '../src/history.ts';
import { ActiveWriter, rpcFailure } from '../src/rpc.ts';
import type { Task } from '../src/core.ts';

const threadId='11111111-2222-3333-4444-555555555555';
const source='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const request: Task = { cwd:sampleDir,text:'给我上次的票号',sandbox:'read-only',threadId,signal:new AbortController().signal };
const envelope=(text:string)=>`<codex_delegation>\n  <source_thread_id>${source}</source_thread_id>\n  <input>${text}</input>\n</codex_delegation>`;
const input=(text:string)=>({type:'functionCallOutput',namespace:'codex_app',name:'send_message_to_thread',output:envelope(text)});
const turn=(id:string,text:string,answer:string,status='completed')=>({id,status,items:[input(text),
  {type:'agentMessage',phase:'commentary',text:'中间过程'},{type:'commandExecution',text:'隐私输出'},
  {type:'agentMessage',phase:'final_answer',text:answer}]});
const old=turn('previous',request.text,'旧答复');
const expected=turn('current',request.text,'正确回复');
const wrong=turn('parallel','来自其他客户端','错误回复');


test('仅提取桌面端专用输入，排除元数据、普通工具输出、截断或拼接的信封',()=>{
  const body={...input('天气 &amp; 山水'),name:'create_thread'};
  assert.equal(userText(body),'天气 & 山水');
  assert.equal(userText({...body,output:{text:body.output,truncated:false}}),'天气 & 山水');
  for (const item of [{...body,name:'read_thread'}, {...body,namespace:'other'}, {...body,output:'private'},
    {...body,output:{text:body.output,truncated:true}},{...body,output:body.output+body.output}]) assert.equal(userText(item),'');
  const displayed=dialogue(expected);
  assert.equal(displayed.user,request.text);
  assert.equal(displayed.assistant,'正确回复');
  assert.doesNotMatch(JSON.stringify(displayed),/source_thread|codex_delegation|中间过程|隐私输出/);
});

test('识别独占写入错误，但不对其他 -32600 错误宣称可接管',()=>{
  for(const msg of ['thread '+threadId+' already has an active writer','thread-store conflict: thread '+threadId+' already has an active writer']){
    const err=rpcFailure(-32600,msg);
    assert.ok(err instanceof ActiveWriter);assert.doesNotMatch(err.message,new RegExp(threadId));
    assert.equal(err.threadId,threadId);
    assert.equal(err.resumeAfter,undefined);
  }
  assert.ok(!(rpcFailure(-32600,'unexpected error') instanceof ActiveWriter));
});

const small={pollMs:1,pickupMs:80};

test('便携版重命名后只调用工作台目录中的启动器，旧版仍能找到默认名称',()=>{
  assert.equal(workbenchProgram([]),join(appDir,'QQ Codex.exe'));
  assert.equal(workbenchProgram(['--workbench-host','QQ Codex 测试.exe']),join(appDir,'QQ Codex 测试.exe'));
  for(const name of ['..\\outside.exe','../x.exe','C:\\temp.exe','a.exe:alt.exe','app.cmd','file.exe" --other','', 'foo.exe\n']) {
    assert.equal(workbenchProgram(['--workbench-host',name]),'');
  }
});
test('接续时核对桌面端最后一轮，原会话已提前收到新消息则停止投递',async()=>{
  const {memory,rpc}=service();
  await assert.rejects(deliverDesktop(rpc,{...request,expectedLastTurn:'older'},small),/新进展.*未提交/);
  assert.equal(memory.writes,0);
  assert.equal(await deliverDesktop(rpc,{...request,expectedLastTurn:'previous'},small),'正确回复');
  assert.equal(memory.writes,1);
});
const meta={id:threadId,cwd:sampleDir,status:{type:'notLoaded'}};
type Submitted={threadId:string;input:{type:string;text:string}[];clientUserMessageId:string;id:string};

function service() {
  const memory={reads:0,writes:0,remove:[] as string[],pending:[] as Submitted[],sent:undefined as Submitted|undefined};
  const result=()=>({ ...expected,items:[{type:'userMessage',clientId:memory.sent!.clientUserMessageId,
    content:[{type:'text',text:request.text}]},...expected.items.slice(1)] });
  const rpc:DesktopRequest=async (method,params)=>{
    if(method==='thread/list')return {data:[meta]};
    assert.equal((params as {threadId:string}).threadId,threadId);
    if(method==='thread/read')return {thread:meta};
    if(method==='thread/queue/list')return {data:memory.pending};
    if(method==='thread/queue/add') {
      memory.writes++;
      memory.sent={...params,id:'our-entry'} as Submitted;
      assert.match(memory.sent.clientUserMessageId,/^[a-f0-9-]{36}$/);
      assert.deepEqual(memory.sent.input,[{type:'text',text:request.text,text_elements:[]}]);
      return {queuedSubmission:memory.sent};
    }
    if(method==='thread/queue/delete'){
      memory.remove.push((params as {queuedSubmissionId:string}).queuedSubmissionId);
      return {deleted:true};
    }
    if(method==='thread/turns/list'){
      if(!memory.sent)return {data:[old]};
      memory.reads++;
      return {data:[wrong,result(),old]};
    }
    throw Error('unexpected request');
  };
  return {memory,rpc,result};
}

test('桌面端接收消息后用 clientId 锁定本轮，生成时的临时中断、短暂断线和别的回答都不会串入',async()=>{
  const {memory,rpc,result}=service();
  const call:DesktopRequest=async(m,p)=>{
    const response=await rpc(m,p);
    if(m==='thread/turns/list' && memory.sent){
      if(memory.reads===1)throw Error('断线');
      if(memory.reads===2)return {data:[{...result(),status:'interrupted',completedAt:null},old]};
      if(memory.reads===3)return {data:[{...result(),status:'inProgress'},old]};
    }
    return response;
  };
  assert.equal(await deliverDesktop(call,request,small),'正确回复');
  assert.equal(memory.writes,1);
  assert.equal(memory.reads,4);
  assert.deepEqual(memory.remove,[]);
});

test('缺少回执、回执不符或提交时传输失败都不重复投递，也不取碰巧相同的旧回复',async()=>{
  for (const scenario of ['empty','client','body','lost','sameText','sameTurn','multi','coalesced','altered']) {
    const {memory,rpc,result}=service();
    const call:DesktopRequest=async (m,p)=>{
      const response=await rpc(m,p);
      if(m==='thread/queue/add'){
        if(scenario==='empty')return {};
        if(scenario==='lost')throw Error('private error');
        if(scenario==='client')return {queuedSubmission:{...memory.sent,clientUserMessageId:'other'}};
        if(scenario==='body')return {queuedSubmission:{...memory.sent,input:[{type:'text',text:'other'}]}};
      }
      if(m==='thread/turns/list' && memory.sent) {
        if(scenario==='coalesced')return {data:[{...result(),items:[...result().items,{type:'userMessage',clientId:'another'}]}]};
        if(scenario==='altered')return {data:[{...result(),items:[{...result().items[0],content:[{type:'text',text:'different'}]},...result().items.slice(1)]}]};
        if(scenario==='multi')return {data:[result(),{...result(),id:'another'}]};
        if(scenario==='sameTurn')return {data:[{...result(),id:old.id}]};
        return {data:[expected,old]};
      }
      return response;
    };
    await assert.rejects(deliverDesktop(call,request,{...small,pickupMs:3}),/未自动重发/);
    assert.equal(memory.writes,1);
  }
});

test('任务繁忙、目录漂移、非原会话、已暂停或有队列时禁止投递',async()=>{
  for(const change of [{cwd:sampleDir+'/moved'},{id:source},{status:{type:'active'}},{ephemeral:true},
    {canAcceptDirectInput:false},{attachedToThreadId:source},{parentThreadId:source},{other:'pending'},{other:'interrupted'}]){
    const {rpc,memory}=service();
    await assert.rejects(deliverDesktop(async(m,p)=>{
      if(m==='thread/read')return {thread:{...meta,...change}};
      if(m==='thread/queue/list' && change.other==='pending')return {data:[{id:'other'}]};
      if(m==='thread/turns/list' && change.other==='interrupted')return {data:[{...old,status:'interrupted'}]};
      return rpc(m,p);
    },request,small));
    assert.equal(memory.writes,0);
  }
  const {rpc,memory}=service();
  await assert.rejects(deliverDesktop(rpc,{...request,fork:true},small),/原会话/);
  await assert.rejects(deliverDesktop(rpc,{...request,threadId:'not-a-uuid'},small),/原会话/);
  assert.equal(memory.writes,0);
});

test('仅撤回本次尚未接收的消息，保留用户的其他排队消息',async()=>{
  for (const scenario of ['timeout','cancel','lostAck','other']) {
    const controller=new AbortController();
    const {memory,rpc}=service();
    const call:DesktopRequest=async (m,p)=>{
      const response=await rpc(m,p);
      if(m==='thread/queue/add'){
        const own=memory.sent!;
        memory.pending=[{...own,id:'other-entry',clientUserMessageId:'someone-else'}];
        if(scenario!=='other')memory.pending.push(own);
        if(scenario==='cancel')controller.abort();
        if(scenario==='lostAck')throw Error('connection lost');
      }
      if(m==='thread/turns/list')return {data:[old]};
      return response;
    };
    await assert.rejects(deliverDesktop(call,{...request,signal:controller.signal},{...small,pickupMs:3}),
      scenario==='other'?/未自动重发/:/已撤回/);
    assert.equal(memory.writes,1);
    assert.deepEqual(memory.remove,scenario==='other'?[]:['our-entry']);
  }
});

test('发送后会话变更、连续断线、已确认的中止、失败或无最终文字均不返回旧答案',async()=>{
  for(const scenario of ['changed','offline','interrupted','failed','empty']) {
    const {memory,rpc,result}=service();
    const call:DesktopRequest=async(m,p)=>{
      const response=await rpc(m,p);
      if(m==='thread/read' && memory.sent && scenario==='changed')return {thread:{...meta,cwd:sampleDir+'/other'}};
      if(m==='thread/turns/list' && memory.sent){
        if(scenario==='offline')throw Error('offline');
        if(scenario==='empty')return {data:[{...result(),items:result().items.slice(0,-1)},old]};
        return {data:[{...result(),status:scenario,completedAt:10},old]};
      }
      return response;
    };
    await assert.rejects(deliverDesktop(call,request,small),scenario==='empty'?/未取得最终文字/:
      ['changed','offline'].includes(scenario)?/未自动重发/:/没有完成/);
    assert.equal(memory.writes,1);
    if(scenario==='offline')assert.equal(memory.reads,3);
  }
});

test('检查后取消不投递，原会话接收后停止等待不会删除已执行的任务',async()=>{
  for(const when of ['before','after']) {
    const controller=new AbortController();
    const {memory,rpc}=service();
    const call:DesktopRequest=async (m,p)=>{
      const response=await rpc(m,p);
      if((when==='before' && m==='thread/queue/list') || (when==='after' && m==='thread/queue/add'))controller.abort();
      return response;
    };
    await assert.rejects(deliverDesktop(call,{...request,signal:controller.signal},small),
      when==='before'?/已取消/:/仍可能继续执行/);
    assert.equal(memory.writes,when==='before'?0:1);
    assert.deepEqual(memory.remove,[]);
  }
});

test('双击后检查桌面端，选择和直接投递不抢占当前窗口，桌面重开后重连',async()=>{
  const {memory,rpc}=service();
  const calls:string[]=[];
  let running=false;
  const host:DesktopHost=async (mode,id)=>{
    calls.push(mode+(id?' '+id:''));
    if(mode==='start')running=true;
    return running;
  };
  const link=new NativeDesktopLink(rpc,()=>{},host);
  try {
    await Promise.all([link.connect(),link.connect()]);
    assert.equal(link.state,'ready');
    assert.deepEqual(calls,['start']);
    assert.equal(memory.writes,0);
    await link.check(threadId,sampleDir);
    assert.equal(memory.writes,0);
    assert.equal(await link.submit(request),'正确回复');
    assert.equal(memory.writes,1);
    assert.ok(!calls.some(c=>c.startsWith('open')));
    running=false;
    await link.check(threadId,sampleDir);
    assert.ok(!calls.some(c=>c.startsWith('open')));
    assert.equal(calls.filter(c=>c==='start').length,2);
    await assert.rejects(link.check('bad-id',sampleDir));
    assert.ok(!calls.some(x=>x.includes('bad-id')));
  } finally {link.close();}
});

test('只有本次完整回执仍在队列时才唤起原会话，最多一次，不重新投递',async()=>{
  for (const scenario of ['own','other','removed','changed','otherId']) {
    const {memory,rpc}=service();
    let wakes=0;
    const call:DesktopRequest=async (m,p)=>{
      const response=await rpc(m,p);
      if(m==='thread/queue/add'){
        const own=memory.sent!;
        memory.pending=scenario==='removed'?[]:[{...own,
          ...(scenario==='otherId'?{id:'other'}:{}),
          ...(scenario==='other'?{clientUserMessageId:'other-client'}:{}),
          ...(scenario==='changed'?{input:[{type:'text',text:'another message'}]}:{})}];
      }
      if(m==='thread/turns/list' && memory.sent && memory.reads<=3)return {data:[old]};
      return response;
    };
    const result=await deliverDesktop(call,request,{...small,pickupMs:1000,wakeMs:0,wake:async()=>{wakes++;}});
    assert.equal(result,'正确回复');
    assert.equal(memory.writes,1);
    assert.equal(wakes,scenario==='own'?1:0);
  }
});

test('连接不可用时不伪装成功，不投递，后续可重连',async()=>{
  const {rpc,memory}=service();
  let ok=false;
  const link=new NativeDesktopLink(rpc,()=>{},async()=>ok);
  try {
    await assert.rejects(link.submit(request),/不可用/);
    assert.equal(link.state,'error');
    assert.equal(memory.writes,0);
    ok=true;
    await link.connect();
    assert.equal(link.state,'ready');
  }finally{link.close();}
});
