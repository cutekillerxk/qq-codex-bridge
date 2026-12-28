import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { configDir } from './config.ts';
import { PublicError, type Sandbox } from './core.ts';

type Profile = {
  extends: string;
  filesystem: Record<string, string | Record<string, string>>;
  network: { enabled: boolean };
};

export type WorkspaceProfile = {
  id: string;
  base: string;
  args: string[];
  check: (settings: { default_permissions?: string; permissions?: Record<string, Profile> }) => boolean;
};

function sensitivePaths() {
  const home = homedir();
  const codex = resolve(process.env.CODEX_HOME || join(home, '.codex'));
  return [configDir, join(home, '.ssh'), join(home, '.aws'), join(home, '.npmrc'),
    join(home, '.git-credentials'), join(codex, 'auth.json'), join(codex, 'config.toml')];
}

/**
 * A child-only Codex profile. Never edit the user's config.toml.
 * On Windows, naming nonexistent entries can create empty directories during
 * sandbox setup. Only add paths that exist at the start of this task.
 */
export function workspaceProfile(cwd: string, mode: Sandbox, protectedPaths = sensitivePaths()): WorkspaceProfile {
  const id = 'qqbridge' + randomBytes(8).toString('hex');
  const write = mode === 'workspace-write';
  const base = write ? ':workspace' : ':read-only';
  const entries = readdirSync(cwd).filter(name => /^(?:\.env(?:\..+)?|\.npmrc|\.pypirc|\.netrc|\.ssh|\.aws|.*\.(?:key|pem|p12|pfx))$/i.test(name));
  const targets = [...new Set(protectedPaths.filter(p => existsSync(p)).map(p => realpathSync.native(p).replaceAll('\\', '/')))];
  const roots: Record<string, string> = { '.': write ? 'write' : 'read' };
  const quote = (name: string) => {
    if (/[\x00-\x1f\x7f*?]/.test(name)) throw new PublicError('无法安全指定受保护路径。请检查项目内的文件名。');
    return JSON.stringify(name);
  };
  for (const name of entries) roots[name] = 'deny';
  const workspace = Object.entries(roots).map(([k, v]) => quote(k) + '="' + v + '"').join(',');
  const fs = ['":tmpdir"="read"', '":slash_tmp"="read"', ...targets.map(p => quote(p) + '="deny"'),
    '":workspace_roots"={' + workspace + '}'].join(',');
  const definition = 'permissions.' + id + '={extends="' + base + '",filesystem={' + fs + '},network={enabled=false}}';
  if (definition.length > 16_000) throw new PublicError('受保护文件清单太长，请改用独立的小型项目目录。');
  return {
    id, base, args: [definition, 'default_permissions=' + id],
    check(settings) {
      const p = settings.permissions?.[id];
      const actual = p?.filesystem;
      const root = actual?.[':workspace_roots'];
      return settings.default_permissions === id && p?.extends === base && p.network?.enabled === false &&
        actual?.[':tmpdir'] === 'read' && actual[':slash_tmp'] === 'read' && typeof root === 'object' && !!root &&
        Object.entries(roots).every(([name, mode]) => root[name] === mode) && targets.every(path => actual[path] === 'deny');
    },
  };
}
