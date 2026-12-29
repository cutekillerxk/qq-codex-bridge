import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appDir, sampleDir, type Preferences } from '../src/config.ts';
import { parseDraft, publicDraft, type Draft } from '../src/desktop-config.ts';

const original: Preferences = { appId: '1000001', projects: { 示例:sampleDir }, vault:'testOnlyVault', localHistory:true };
const keys = { secret:'synthetic-qq-key', };

test('表单不回显密钥，留空保留已存值，切换机器人时禁止沿用',()=>{
  const draft=publicDraft(original,keys);
  assert.equal(Object.hasOwn(draft,'hasGameKey'),false);
  assert.equal(draft.hasSecret,true);
  assert.doesNotMatch(JSON.stringify(draft),/synthetic-|testOnlyVault/);
  const kept = parseDraft({ ...draft, secret:'' },original,keys);
  assert.equal(kept.keys.secret,keys.secret);
  assert.equal(kept.changed,false);
  const changed = parseDraft({ ...draft, appId:'2000001',secret:'new-bot-secret' },original,keys);
  assert.equal(changed.keys.secret,'new-bot-secret');
  assert.equal(changed.changed,true);
  assert.equal(parseDraft({...draft,removeSecret:true},original,keys).keys.secret,undefined);
});

test('表单校验拒绝重复项目、覆盖程序目录及非法端口，暂停后不依赖工作目录',()=>{
  const draft=publicDraft(original,keys);
  const parse=(data:Partial<Draft>)=>parseDraft({...draft,...data},original,keys);
  assert.throws(()=>parse({projects:[...draft.projects,...draft.projects]}),/重复/);
  assert.throws(()=>parse({projects:[...draft.projects,{name:'重复',path:sampleDir}]}),/目录/);
  assert.throws(()=>parse({projects:[{name:'覆盖',path:appDir}],sandbox:'workspace-write'}),/覆盖/);
  assert.throws(()=>parse({timeoutMinutes:-2}),/timeoutMinutes/);
  assert.throws(()=>parse({webhookPort:70000}),/webhookPort/);
  assert.throws(()=>parse({projects:[]}),/至少一个/);
  assert.equal(parse({workEnabled:false,projects:[]}).settings.localHistory,false);
  assert.equal(parse({autoDesktop:true,workEnabled:false,projects:[]}).settings.autoDesktop,false);
  assert.equal(parse({autoDesktop:true,localHistory:false}).settings.autoDesktop,false);
  assert.equal(parse({autoDesktop:true}).settings.autoDesktop,true);
  assert.equal(parse({}).settings.pushReplies,false);
  assert.equal(parse({pushReplies:true}).settings.pushReplies,true);
  assert.equal(parse({pushReplies:true,localHistory:false}).settings.pushReplies,false);
  assert.equal(parse({pushReplies:true,workEnabled:false}).settings.pushReplies,false);
  assert.equal(parse({pushReplies:true,appId:'2000001',secret:'new-bot-secret'}).settings.pushReplies,false);
  assert.equal(parse({pushReplies:true,sandboxQQ:true}).settings.pushReplies,false);
  assert.equal(parse({}).settings.autoDesktop,false);
  assert.equal(parse({historyScope:'projects',minimizeToTray:false}).settings.minimizeToTray,false);
});

type Response = { id:number; ok:boolean; result?: {draft?:Draft & {hasSecret?:boolean}; state?:{connected:boolean}; pair?:unknown}; error?:string };
function launch(home:string) {
  const child=spawn(process.execPath,['src/desktop.ts'],{cwd:appDir,windowsHide:true,env:{...process.env,QQ_CODEX_HOME:home}});
  const pending = new Map<number,(v:Response)=>void>();
  const lines=createInterface({input:child.stdout});
  const exited=once(child,'exit');
  const replies:string[]=[];
  child.stderr.resume();
  lines.on('line',line=>{
    replies.push(line);
    const body=JSON.parse(line) as Response;
    const f=pending.get(body.id);
    if (f) { pending.delete(body.id);f(body); }
  });
  let seq=0;
  return {
    replies,
    call(method:string,params:object={}) {
      return new Promise<Response>((resolve,reject)=>{
        const id=++seq;
        const timeout=setTimeout(()=>reject(new Error('桌面请求超时 '+method)),12000);
        pending.set(id,r=>{clearTimeout(timeout);resolve(r);});
        child.stdin.write(JSON.stringify({id,method,params})+'\n');
      });
    },
    async close() {
      if(child.exitCode===null) child.stdin.end();
      await exited;lines.close();
    },
  };
}

test('独立桌面服务可保存、重启和校验中文设置，拒绝未授权的方法，密钥仅以 DPAPI 密文落盘', {timeout:35000}, async t=>{
  const home=mkdtempSync(join(tmpdir(),'qq-工作台-'));
  let app=launch(home);
  t.after(async()=>{
    await app.close();
    // Only remove the newly created test files. Do not follow nested folders.
    for (const ent of readdirSync(home,{withFileTypes:true})) {
      const path=join(home,ent.name);
      if (ent.isFile() && ent.name==='settings.json') unlinkSync(path);
      if (ent.isDirectory() && /^(unconfigured|1000001)-live$/.test(ent.name)) {
        for (const file of readdirSync(path)) if (/^(instance|state)\.sqlite(-journal)?$/.test(file)) unlinkSync(join(path,file));
        rmdirSync(path);
      }
    }
    rmdirSync(home);
  });
  const first=await app.call('info');
  const draft=first.result!.draft!;
  draft.appId='1000001';
  draft.projects=[{name:'本地测试',path:sampleDir}];
  draft.autoConnect=false;
  draft.historyScope='projects';
  if (process.platform==='win32') draft.secret=keys.secret;
  const saved=await app.call('save',{draft});
  assert.equal(saved.ok,true,saved.error);
  assert.equal(saved.result!.state!.connected,false);
  assert.equal(saved.result!.draft!.projects[0].name,'本地测试');
  assert.equal((await app.call('action',{name:'/任务',text:'不允许伪造操作'})).ok,false);
  assert.equal((await app.call('detail',{id:'not-a-real-id'})).ok,false);
  assert.equal((await app.call('selectedEdited',{id:'not-a-real-id'})).result,0);
  assert.equal((await app.call('unbind')).ok,false);
  assert.equal((await app.call('task',{text:'不允许发错对话',id:'wrong'})).ok,false);
  assert.equal((await app.call('task',{text:'不允许发错目录',cwd:appDir})).ok,false);
  assert.equal((await app.call('save',{draft:{...draft,timeoutMinutes:-1}})).ok,false);
  assert.doesNotMatch(app.replies.join('\n'),/synthetic-qq-key|"vault":/);
  const file=readFileSync(join(home,'settings.json'),'utf8');
  assert.doesNotMatch(file,/synthetic-qq-key/);
  if(process.platform==='win32') assert.ok(JSON.parse(file).vault);
  await app.call('shutdown');
  await app.close();
  app=launch(home);
  const reopened=(await app.call('info')).result!.draft!;
  assert.equal(reopened.projects[0].name,'本地测试');
  assert.equal(reopened.hasSecret,process.platform==='win32');
  assert.equal(Object.hasOwn(reopened,'gameLimit'),false);
  await app.call('shutdown');
});
