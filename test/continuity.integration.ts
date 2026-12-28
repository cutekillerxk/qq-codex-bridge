/**
 * Real, isolated desktop-to-Codex check. Two model calls, no QQ credentials.
 * Create a temporary project, switch to it from a separately configured desktop,
 * restart the service, continue without tools, then reopen in a fresh engine.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const temp = mkdtempSync(join(tmpdir(),'qq-ui-smoke-'));
const home = mkdtempSync(join(temp,'profile-'));
const cwd = mkdtempSync(join(temp,'thread-'));
process.env.QQ_CODEX_HOME = home;
const { DesktopService } = await import('../src/desktop.ts');
const { Codex,removeEmptyTempDir } = await import('../src/codex.ts');
const { sampleDir,savePreferences } = await import('../src/config.ts');
const { Rpc,findCodex,samePath } = await import('../src/rpc.ts');
const marker = 'BAY-' + randomBytes(4).toString('hex');
const engine = new Codex();
const opts=['features.apps=false','features.hooks=false','features.plugins=false','features.computer_use=false','web_search="disabled"'];
let app = new DesktopService();
let id = '';
try {
  savePreferences({ projects:{示例:sampleDir},sandbox:'workspace-write',autoConnect:false,localHistory:true,historyScope:'all' });
  const initial = await engine.work({cwd,text:'本轮仅记录联调编号 '+marker+'，只答编号。不要使用工具或修改项目。',
    sandbox:'read-only',signal:AbortSignal.timeout(105000),onThread:value=>{id=value;} });
  assert.ok(id && initial.includes(marker));
  app.initialize();
  assert.equal(app.state().connected,false);
  const title = await app.dispatch('select',{id});
  assert.ok(String(title).includes(marker));
  const selection = app.state().work!;
  assert.equal(selection.mode,'仅对话');
  assert.equal(selection.selected?.id,id);
  await app.close();
  app=new DesktopService();
  app.initialize();
  assert.equal(app.state().work?.selected?.id,id);
  await assert.rejects(app.dispatch('task',{id,cwd:sampleDir,text:'错误投递位置'}),/项目或会话已切换/);
  console.log('工作台按 ID 选中临时历史、切换摘要、跨重启恢复和错投拦截通过');
  await app.dispatch('task',{id,cwd,text:'不要使用任何工具。只复述上一轮的联调编号。'});
  const start=Date.now();
  while(app.state().busy && Date.now()-start<115000) await delay(250);
  assert.equal(app.state().busy,false);
  assert.equal(app.state().work?.recent[0]?.status,'completed');
  const content=await app.dispatch('detail',{id}) as {turns:{assistant:string}[]};
  assert.equal(content.turns.length,2);
  assert.ok(content.turns[0].assistant.includes(marker));
  assert.equal(readdirSync(cwd).length,0);
  console.log('工作台发出的下一条消息在原线程中找回了随机编号，项目没有被改写');
  await app.close();
  const rpc = new Rpc(findCodex(process.env.QQ_TEST_DESKTOP_EXE),cwd,opts);
  try {
    await rpc.initialize();
    const c=await rpc.request<{thread:{id:string;cwd:string;environments?:object[]};sandbox:{type:string};activePermissionProfile?:{id:string};runtimeWorkspaceRoots?:string[]}>(
      'thread/resume',{threadId:id,excludeTurns:true});
    assert.equal(c.thread.id,id);
    assert.ok(samePath(c.thread.cwd,cwd));
    assert.equal(c.activePermissionProfile?.id,':read-only');
    assert.equal(c.sandbox.type,'readOnly');
    assert.equal(c.thread.environments?.length,1);
    assert.equal(c.runtimeWorkspaceRoots?.length,1);
    assert.ok(samePath(c.runtimeWorkspaceRoots![0],cwd));
    console.log('独立客户端重新打开成功，原目录、工作环境和内置只读权限正常');
  } finally {rpc.close();}
} finally {
  await app.close();engine.close();
  if (id) {
    const rpc = new Rpc(findCodex(),cwd,opts);
    try {
      await rpc.initialize();
      const {thread}=await rpc.request<{thread:{cwd:string;id:string}}>('thread/read',{threadId:id,includeTurns:false});
      if (thread.id===id && samePath(thread.cwd,cwd)) await rpc.request('thread/archive',{threadId:id});
    } finally {rpc.close();}
  }
  for(const name of readdirSync(home)) {
    if (name==='settings.json') unlinkSync(join(home,name));
    if (name==='unconfigured-live') {
      const sub=join(home,name);
      for (const f of readdirSync(sub)) if (/^(state|instance)\.sqlite(-journal)?$/.test(f)) unlinkSync(join(sub,f));
      rmdirSync(sub);
    }
  }
  await removeEmptyTempDir(cwd);await removeEmptyTempDir(home);await removeEmptyTempDir(temp);
}
