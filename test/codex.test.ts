import test from 'node:test';
import assert from 'node:assert/strict';
import { join, parse } from 'node:path';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { workspaceProfile } from '../src/permissions.ts';
import { Codex, runTurn, runWorkspaceTurn, verifyContext } from '../src/codex.ts';
import { ActiveWriter, childEnv, MissingBridgeProfile, rpcFailure, Rpc, type Transport } from '../src/rpc.ts';
import { projectDirectory, sampleDir, settingsFrom, seal, unlock, requireBot, appDir } from '../src/config.ts';
import type { Task } from '../src/core.ts';

class Stub implements Transport {
  onEvent?: Transport['onEvent'];
  onBroken?: Transport['onBroken'];
  requests: { method: string; params: object }[] = [];
  calls?: (method: string) => void;
  async request<T>(method: string, params: object) {
    this.requests.push({ method, params });
    this.calls?.(method);
    return { turn: { id: 'turn', status: 'inProgress' } } as T;
  }
  event(name: string, data: object) { this.onEvent?.(name, { threadId: 't', turnId: 'turn', ...data }); }
  end(status = 'completed') { this.onEvent?.('turn/completed', { threadId: 't', turn: { id: 'turn', status, items: [] } }); }
  close() {}
}
const task = (): Task => ({ cwd: sampleDir, text: '原始请求', signal: AbortSignal.timeout(3000), sandbox: 'read-only' });

test('只为同一 ID、已完成一轮且尚未发送的 resume 占用建立接续依据',async()=>{
  const id='11111111-2222-3333-4444-555555555555';
  for (const cause of ['resume','read','list','fork','unrelated','unfinished','noTurn']) {
    const rpc=new Stub();
    const seen:string[]=[];
    rpc.request=async<T>(method:string,params:object)=>{
      seen.push(method);
      const who=cause==='unrelated'?'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee':id;
      const conflict=()=>rpcFailure(-32600,'thread '+who+' already has an active writer');
      if(method==='thread/read') {
        if(cause==='read')throw conflict();
        return {thread:{id,cwd:sampleDir,originator:'qq_codex_bridge'}} as T;
      }
      if(method==='thread/turns/list'){
        if(cause==='list')throw conflict();
        assert.deepEqual(params,{threadId:id,limit:1,itemsView:'notLoaded',sortDirection:'desc'});
        return {data:cause==='noTurn'?[]:[{id:'finished',status:cause==='unfinished'?'interrupted':'completed'}]} as T;
      }
      assert.equal(method,cause==='fork'?'thread/fork':'thread/resume');
      throw conflict();
    };
    const engine=new Codex();
    Object.assign(engine,{connect:async()=>({rpc})});
    await assert.rejects(engine.work({...task(),threadId:id,fork:cause==='fork'}),e=>{
      assert.ok(e instanceof ActiveWriter);
      assert.equal(e.resumeAfter,cause==='resume'?'finished':undefined);
      return true;
    });
    assert.ok(!seen.includes('turn/start'));
  }
});

test('受限历史仅查询配置项目，列表缺少来源时按 ID 核对副本，同名和缓存不作为凭据',async()=>{
  const engine=new Codex({historyScope:'projects',projects:{示例:sampleDir}});
  const base={name:'相同标题',originator:'qq_codex_bridge',cwd:sampleDir,updatedAt:1,forkedFromId:null};
  const rows=[{...base,id:'original'},{...base,id:'copy'},{...base,id:'hidden',cwd:appDir}];
  let missing=false;
  const inspected:string[]=[];
  const rpc={request:async(method:string,p:{threadId:string;includeTurns:boolean;cwd:string;currentAccountOnly:boolean;archived:boolean})=>{
    if(method==='thread/list'){
      assert.equal(p.cwd,sampleDir);
      assert.ok(p.currentAccountOnly);assert.equal(p.archived,false);
      return {data:rows};
    }
    assert.equal(method,'thread/read');
    assert.equal(p.includeTurns,false);
    inspected.push(p.threadId);
    if (missing) throw Error('unavailable');
    return {thread:{...base,id:p.threadId,forkedFromId:p.threadId==='copy'?'original':null}};
  }};
  Object.assign(engine,{indexRequest:(fn:(r:typeof rpc)=>unknown)=>fn(rpc)});
  const items=await engine.library(sampleDir,true);
  assert.deepEqual(items.map(x=>x.title),['相同标题','副本 · 相同标题']);
  assert.equal(items[1].forkedFromId,'original');
  assert.deepEqual(inspected.sort(),['copy','original']);
  assert.equal((await engine.library(sampleDir,true,'copy'))[0].forkedFromId,'original');
  missing=true;
  assert.equal((await engine.library(sampleDir,true,'copy'))[0].forkedFromId,undefined);
  assert.deepEqual(await engine.library(sampleDir,true,'hidden'),[]);
  assert.equal(inspected.includes('hidden'),false);
});

test('处理早于 turn/start 返回的事件，只采用本轮最终回复，不外发工具输出与推理', { timeout: 3000 }, async () => {
  const rpc = new Stub();
  rpc.calls = () => {
    rpc.event('item/completed', { item: { type: 'agentMessage', phase: 'commentary', text: '稍等' } });
    rpc.event('item/completed', { item: { type: 'reasoning', text: 'internal' } });
    rpc.event('item/completed', { item: { type: 'commandExecution', text: 'stdout' } });
    rpc.event('item/completed', { item: { type: 'agentMessage', phase: 'final_answer', text: '本轮结论' } });
    rpc.event('item/completed', { threadId: 'other', item: { type: 'agentMessage', text: '另一个群' } });
    rpc.event('item/completed', { turnId: 'stale', item: { type: 'agentMessage', text: '旧任务' } });
    rpc.end();
  };
  const progress: string[] = [];
  assert.equal(await runTurn(rpc, 't', { ...task(), onProgress: s => progress.push(s) }), '本轮结论');
  assert.deepEqual(progress, ['稍等']);
  assert.equal(rpc.onEvent, undefined);
});

test('步骤摘要仅包含退出码、项目内补丁相对路径，不外发命令、内容和敏感文件名', async () => {
  const rpc = new Stub();
  rpc.calls = () => {
    rpc.event('item/completed', { item: { type: 'commandExecution', command: 'private command',
      aggregatedOutput: 'private output', status: 'failed', exitCode: 13 } });
    rpc.event('item/completed', { item: { type: 'fileChange', status: 'completed', changes: [
      { kind: { type: 'add' }, path: join(sampleDir, 'docs', 'intro.md'), diff: 'private patch' },
      { kind: { type: 'delete' }, path: join(appDir, 'outside.txt') },
      { kind: { type: 'delete' }, path: '.env' },
    ] } });
    rpc.event('item/completed', { item: { type: 'agentMessage', phase: 'final_answer', text: 'done' } });
    rpc.end();
  };
  const activity: string[] = [];
  await runTurn(rpc, 't', { ...task(), onProgress: text => activity.push(text) });
  assert.deepEqual(activity, ['本地命令未完成（退出码 13）', '文件补丁完成 · 新增 docs/intro.md']);
});

test('补充和中止绑定实际 turnId，顺序发送，不误发给新任务', async () => {
  const rpc = new Stub();
  const controller = new AbortController();
  const ready = Promise.withResolvers<(text: string) => Promise<void>>();
  rpc.calls = method => { if (method === 'turn/interrupt') rpc.end('interrupted'); };
  const inflight = runTurn(rpc, 't', { ...task(), signal: controller.signal, onSteer: ready.resolve });
  const steer = await ready.promise;
  await steer('新要求');
  controller.abort();
  await assert.rejects(inflight, /停止/);
  assert.deepEqual(rpc.requests.map(r => r.method), ['turn/start', 'turn/steer', 'turn/interrupt']);
  assert.deepEqual(rpc.requests[1].params, { threadId: 't', expectedTurnId: 'turn', input: [{ type: 'text', text: '新要求', text_elements: [] }] });
  assert.deepEqual(rpc.requests[2].params, { threadId: 't', turnId: 'turn' });
  await assert.rejects(steer('更多'), /结束/);
});

test('仅对话模式固定为无环境只读，意外工具事件触发中断', async () => {
  const rpc = new Stub();
  rpc.calls = () => rpc.event('item/started', { item: { type: 'commandExecution' } });
  await assert.rejects(runTurn(rpc, 't', task(), true), /额外能力/);
  assert.deepEqual(rpc.requests[0].params, {
    threadId: 't', input: [{ type: 'text', text: '原始请求', text_elements: [] }], approvalPolicy: 'never',
    sandboxPolicy: { type: 'readOnly', networkAccess: false }, environments: [], effort: 'low',
  });
});

test('完成、失败或中断 QQ 工作后只给原线程保存可跨进程识别的内置权限', async () => {
  for (const status of ['completed', 'failed', 'interrupted']) {
    const rpc = new Stub();
    const ctrl = new AbortController();
    const profile = workspaceProfile(sampleDir, 'workspace-write', []);
    rpc.calls = method => {
      if (method === 'turn/start' && status !== 'interrupted') {
        rpc.event('item/completed', { item: { type: 'agentMessage', phase: 'final_answer', text: '原始结果' } });
        rpc.end(status);
      }
      if (method === 'turn/interrupt') rpc.end('interrupted');
    };
    const work = runWorkspaceTurn(rpc, 't', {
      ...task(), sandbox: 'workspace-write', signal: ctrl.signal,
      onSteer: () => { if (status === 'interrupted') ctrl.abort(); },
    }, profile);
    if (status === 'completed') assert.equal(await work, '原始结果');
    else await assert.rejects(work, status === 'interrupted' ? /停止/ : /未完成/);
    assert.equal((rpc.requests[0].params as { permissions: string }).permissions, profile.id);
    assert.deepEqual(rpc.requests.at(-1), {
      method: 'thread/settings/update', params: { threadId: 't', permissions: ':read-only', approvalPolicy: 'never' },
    });
    assert.equal(rpc.requests.filter(x => x.method === 'turn/start').length, 1);
    assert.ok(!rpc.requests.some(x => x.method.startsWith('config/')));
  }
});

test('桌面权限保存失败会保留原始结果并提示修复，不重跑任何任务', async () => {
  const rpc = new Stub();
  rpc.calls = method => {
    if (method === 'thread/settings/update') throw new Error('模拟失联');
    rpc.event('item/completed', { item: { type: 'agentMessage', phase: 'final_answer', text: '已处理一次' } });
    rpc.end();
  };
  const text = await runWorkspaceTurn(rpc, 't', task(), workspaceProfile(sampleDir, 'read-only', []));
  assert.match(text, /^已处理一次[\s\S]+修复续聊/);
  assert.deepEqual(rpc.requests.map(c => c.method), ['turn/start', 'thread/settings/update']);
});

test('旧权限识别只匹配本桥接生成的临时配置，不暴露内部错误文本', () => {
  const old = 'Could not load saved permission profile `qqbridge0011223344556677`: internal info';
  const e = rpcFailure(-32600, old);
  assert.ok(e instanceof MissingBridgeProfile);
  assert.doesNotMatch(e.message, /internal|qqbridge/);
  assert.ok(!(rpcFailure(-32600, old.replace('qqbridge', 'another')) instanceof MissingBridgeProfile));
  assert.ok(!(rpcFailure(-32600, old.replace('0011', 'zzzz')) instanceof MissingBridgeProfile));
  assert.ok(!(rpcFailure(-32603, old) instanceof MissingBridgeProfile));
  assert.ok(!(rpcFailure(-32600) instanceof MissingBridgeProfile));
});

test('拒绝不匹配的沙箱、额外根目录和网络权限', () => {
  const valid = { thread: { id: 't', cwd: sampleDir, updatedAt: 0 }, cwd: sampleDir, model: 'm',
    approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false }, runtimeWorkspaceRoots: [sampleDir] };
  verifyContext(valid, sampleDir, 'read-only', false);
  const profile = workspaceProfile(sampleDir, 'read-only', []);
  assert.throws(() => verifyContext(valid, sampleDir, 'read-only', false, profile), /拒绝/);
  verifyContext({ ...valid, activePermissionProfile: { id: profile.id, extends: profile.base } }, sampleDir, 'read-only', false, profile);
  for (const change of [
    { cwd: appDir }, { runtimeWorkspaceRoots: [sampleDir, appDir] },
    { sandbox: { type: 'dangerFullAccess', networkAccess: false } },
    { sandbox: { type: 'readOnly', networkAccess: true } }, { approvalPolicy: 'on-request' },
  ]) assert.throws(() => verifyContext({ ...valid, ...change }, sampleDir, 'read-only', false), /拒绝/);
  assert.throws(() => verifyContext(valid, sampleDir, 'read-only', true));
  assert.throws(() => verifyContext({ ...valid, sandbox: { type: 'workspaceWrite', writableRoots: [appDir],
    networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true } }, sampleDir, 'workspace-write', false));
  verifyContext({ ...valid, thread: { ...valid.thread, ephemeral: true, environments: [] }, instructionSources: [], runtimeWorkspaceRoots: [] },
    sampleDir, 'read-only', true);
});

test('临时权限配置拒绝现有敏感文件，缺失路径不落盘，配置未生效时停止', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'qq-权限 测试-'));
  const credentials = join(cwd, 'data.db');
  const names = ['.env', '.env.local', '.npmrc', '证书.pem', 'data.db', 'file.txt'];
  try {
    names.forEach(n => writeFileSync(join(cwd, n), 'fixture'));
    const p = workspaceProfile(cwd, 'workspace-write', [credentials, join(cwd, 'absent')]);
    assert.equal(p.base, ':workspace');
    assert.doesNotMatch(p.args[0], /absent|file\.txt|fixture/);
    assert.match(p.args[0], /"\.env\.local"="deny"/);
    assert.match(p.args[0], /"证书\.pem"="deny"/);
    const roots = { '.': 'write', '.env': 'deny', '.env.local': 'deny', '.npmrc': 'deny', '证书.pem': 'deny' };
    const filesystem = { ':tmpdir': 'read', ':slash_tmp': 'read', ':workspace_roots': roots,
      [realpathSync.native(credentials).replaceAll('\\', '/')]: 'deny' };
    const settings = { default_permissions: p.id, permissions: {
      [p.id]: { extends: ':workspace', network: { enabled: false }, filesystem },
    } };
    assert.ok(p.check(settings));
    roots['.env'] = 'read';
    assert.ok(!p.check(settings));
    assert.ok(!p.check({}));
  } finally {
    for (const n of names) unlinkSync(join(cwd, n));
    rmdirSync(cwd);
  }
});

test('环境白名单禁止私钥、QQ、父会话和命令注入环境进入 Codex', () => {
  assert.deepEqual(childEnv({
    Path: 'system', SystemRoot: 'root', CODEX_HOME: 'home', QQBOT_APP_SECRET: 'x', QQ_GAME_API_KEY: 'y', NODE_OPTIONS: 'z',
    OPENAI_API_KEY: 'unrelated', CODEX_THREAD_ID: 'thread', GITHUB_TOKEN: 'gh', CODEX_APP_TOOLS_PIPE_PATH: 'pipe',
  }), { Path: 'system', SystemRoot: 'root', CODEX_HOME: 'home' });
});

test('项目目录、设置默认值与 AppID 切换不带入其他机器人的密钥', () => {
  const s = settingsFrom({ appId: '100000' }, { secret: 'old-secret' }, { QQBOT_APP_ID: '100001' });
  assert.equal(s.sandbox, 'read-only');
  assert.equal(s.transport, 'websocket');
  assert.equal(s.secret, '');
  assert.equal(Object.hasOwn(s, 'gameKey'), false);
  assert.equal(s.localHistory, false);
  assert.throws(() => requireBot(s));
  assert.throws(() => settingsFrom({}, {}, { QQ_CODEX_SANDBOX: 'danger-full-access' }));
  assert.throws(() => settingsFrom({}, {}, { QQ_CODEX_HISTORY: 'always' }));
  assert.throws(() => projectDirectory(parse(sampleDir).root, 'read-only'));
  assert.throws(() => projectDirectory(appDir, 'workspace-write'));
  assert.throws(() => projectDirectory(join(appDir, 'src'), 'workspace-write'));
  assert.throws(() => projectDirectory(join(appDir, 'scripts'), 'workspace-write'));
  assert.equal(projectDirectory(sampleDir, 'workspace-write'), realpathSync.native(sampleDir));
  assert.throws(() => projectDirectory('../unsafe', 'read-only'));
  assert.notEqual(s.dataDir, settingsFrom({ appId: s.appId, sandboxQQ: true }, {}, {}).dataDir);
});

test('Windows DPAPI 当前用户往返，设置不含明文', { skip: process.platform !== 'win32' }, () => {
  const keys = { secret: 'local-qq-test-only' };
  const vault = seal(keys);
  assert.doesNotMatch(vault, /local-qq-test-only/);
  assert.deepEqual(unlock({ vault }), keys);
});

test('实际 stdio 子进程，显式禁用继承 MCP，拒绝审批、持久化与恢复', async () => {
  const codex = new Codex({ codexBin: join(import.meta.dirname, 'fixtures', 'fake-codex.mjs') });
  assert.equal(await codex.work(task()), '沙箱通过');
  assert.equal(await codex.work({ ...task(), threadId: 't' }), '沙箱通过');
});

test('子进程异常退出或不返回时，未完成 RPC 能及时结束', async () => {
  const bad = new Rpc({ executable: process.execPath, prefix: ['-e', 'process.exit(11)'] }, sampleDir, []);
  try { await assert.rejects(bad.initialize(), /中断|关闭/); }
  finally { bad.close(); }
  const silent = new Rpc({ executable: process.execPath, prefix: ['-e', 'process.stdin.resume()'] }, sampleDir, []);
  try { await assert.rejects(silent.request('test', {}, 120), /超时/); }
  finally { silent.close(); }
});
