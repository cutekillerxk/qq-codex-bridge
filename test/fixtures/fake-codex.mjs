import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
const cwd = process.cwd();
const lines = createInterface({ input: process.stdin });
const send = data => process.stdout.write(JSON.stringify(data) + '\n');
const overrides = process.argv.filter(x => x.includes('='));
const features = Object.fromEntries(overrides.filter(x => x.startsWith('features.')).map(x => [x.slice(9, x.indexOf('=')), false]));
const off = overrides.includes('mcp_servers.example-mcp.enabled=false');
const profile = overrides.find(x => x.startsWith('default_permissions='))?.split('=')[1];
const definition = overrides.find(x => x.startsWith('permissions.' + profile + '=')) ?? '';
const filesystem = Object.fromEntries([...definition.matchAll(/("(?:[^"\\]|\\.)*")="(deny|read|write)"/g)]
  .map(match => [JSON.parse(match[1]), match[2]]));
const permissionConfig = profile ? {
  default_permissions: profile, permissions: {
    [profile]: { extends: ':read-only', filesystem: { ...filesystem, ':workspace_roots': filesystem }, network: { enabled: false } },
  },
} : {};
let game = false;
let count = 0;
for await (const line of lines) {
  const { id, method, params, result, error } = JSON.parse(line);
  const respond = result => send({ id, result });
  switch (method) {
    case 'initialize': respond({ userAgent: 'stub' }); break;
    case 'initialized': break;
    case 'config/read': respond({ config: { windows: { sandbox: 'elevated' }, features, web_search: 'disabled',
      ...permissionConfig, project_doc_max_bytes: 0, mcp_servers: { 'example-mcp': { enabled: !off } } } }); break;
    case 'account/read': respond({ account: { type: 'test' } }); break;
    case 'thread/read': respond({ thread: { id: 't', cwd } }); break;
    case 'thread/turns/list': respond({ data: [] }); break;
    case 'thread/start':
    case 'thread/resume':
      assert.equal(off, true);
      game = Array.isArray(params.environments);
      if (game) assert.equal(params.sandbox, 'read-only');
      else {
        assert.match(profile, /^qqbridge[0-9a-f]{16}$/);
        assert.equal(params.permissions, profile);
        assert.equal(params.sandbox, undefined);
      }
      assert.equal(params.approvalPolicy, 'never');
      assert.equal(params.cwd, cwd);
      respond({ thread: { id: 't', cwd, ephemeral: game, environments: [] }, cwd, runtimeWorkspaceRoots: game ? [] : [cwd],
        activePermissionProfile: { id: profile, extends: ':read-only' },
        instructionSources: [], sandbox: { type: 'readOnly', networkAccess: false }, approvalPolicy: 'never' });
      break;
    case 'thread/settings/update':
      assert.equal(game, false);
      assert.deepEqual(params, { threadId: 't', permissions: ':read-only', approvalPolicy: 'never' });
      respond({});
      break;
    case 'turn/start':
      assert.equal(params.approvalPolicy, 'never');
      if (game) assert.deepEqual(params.environments, []);
      else {
        assert.equal(params.permissions, profile);
        assert.equal(params.sandboxPolicy, undefined);
      }
      respond({ turn: { id: 'turn', status: 'inProgress' } });
      for (const [i, method] of ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval',
        'item/permissions/requestApproval', 'unknown/request'].entries()) send({ id: 'reverse' + i, method, params: {} });
      break;
    case undefined:
      if (id === 'reverse3') assert.equal(error.code, -32601);
      else if (id === 'reverse2') assert.deepEqual(result.permissions, {});
      else assert.equal(result.decision, 'decline');
      if (++count === 4) {
        send({ method: 'item/completed', params: { threadId: 't', turnId: 'turn', item: { type: 'agentMessage', phase: 'final_answer', text: '沙箱通过' } } });
        send({ method: 'turn/completed', params: { threadId: 't', turn: { id: 'turn', status: 'completed' } } });
      }
      break;
    default: throw new Error('Unexpected request ' + method);
  }
}
