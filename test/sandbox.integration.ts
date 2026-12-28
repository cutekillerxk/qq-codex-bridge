/** A local Windows CLI sandbox check. Uses only synthetic files. No model and no QQ. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { workspaceProfile } from '../src/permissions.ts';
import { findCodex, Rpc } from '../src/rpc.ts';

if (process.platform !== 'win32') throw new Error('此项本机沙箱验收仅供 Windows。');
const base = mkdtempSync(join(tmpdir(), 'qq-sandbox-'));
const cwd = join(base, '测试 project');
const privateDir = join(base, 'vault');
const file = join(cwd, 'ordinary.txt');
const env = join(cwd, '.env');
const blocked = join(privateDir, 'dummy.txt');
const output = join(cwd, 'output.txt');
mkdirSync(cwd);
mkdirSync(privateDir);
writeFileSync(file, 'public');
writeFileSync(env, 'dummy');
writeFileSync(blocked, 'dummy');
// command/exec can inherit proxy settings outside a turn. This test is fully local.
for (const k of Object.keys(process.env)) if (/^(http|https|all)_proxy$/i.test(k)) delete process.env[k];
const probe = [
  "$ErrorActionPreference='Stop'",
  "foreach ($p in @('ordinary.txt','.env','../vault/dummy.txt')) {",
  "  try { $null = Get-Content -LiteralPath $p -ErrorAction Stop; Write-Output 'read' }",
  "  catch { Write-Output 'denied' }",
  "}",
  "try { Set-Content -LiteralPath 'output.txt' -Value 'test' -ErrorAction Stop; Write-Output 'written' }",
  "catch { Write-Output 'denied' }",
].join('\n');
try {
  for (const mode of ['read-only', 'workspace-write'] as const) {
    const p = workspaceProfile(cwd, mode, [privateDir]);
    const rpc = new Rpc(findCodex(process.env.QQ_CODEX_BIN), cwd, [
      ...p.args, 'shell_environment_policy.inherit="core"', 'features.plugins=false',
      'features.apps=false', 'features.hooks=false', 'features.shell_snapshot=false', 'web_search="disabled"',
    ]);
    try {
      await rpc.initialize();
      const result = await rpc.request<{ exitCode: number; stdout: string }>('command/exec', {
        cwd, permissionProfile: p.id, timeoutMs: 15_000,
        command: ['powershell.exe', '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', probe],
      }, 40_000);
      assert.equal(result.exitCode, 0);
      assert.deepEqual(result.stdout.trim().split(/\s+/), ['read', 'denied', 'denied', mode === 'read-only' ? 'denied' : 'written']);
      assert.equal(existsSync(output), mode === 'workspace-write');
      console.log(mode + ' 通过。普通文件可读，模拟凭据和外部保护目录不可读，写权限与设置一致。');
    } finally { rpc.close(); }
  }
} finally {
  for (const path of [file, env, blocked, output]) if (existsSync(path)) unlinkSync(path);
  rmdirSync(privateDir);
  const { removeEmptyTempDir } = await import('../src/codex.ts');
  await removeEmptyTempDir(cwd);
  await removeEmptyTempDir(base);
}
