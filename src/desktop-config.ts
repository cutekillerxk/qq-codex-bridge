import { bundledSample, projectPaths, sampleDir, settingsFrom, type Preferences, type Secrets } from './config.ts';
import { PublicError, type Settings } from './core.ts';
import { findCodex } from './rpc.ts';

export type ProjectRow = { name: string; path: string };
export type Draft = Required<Omit<Preferences, 'vault' | 'projects' | 'bundledSample'>> & {
  projects: ProjectRow[];
  secret?: string;
  removeSecret?: boolean;
};

/** Never copy a vault, token or password back to the WebView. */
export function publicDraft(p: Preferences, keys: Secrets) {
  const projects = p.projects && typeof p.projects === 'object' && !Array.isArray(p.projects)
    ? Object.entries(projectPaths(p)!).map(([name, path]) => ({ name, path })) : [{ name: '示例', path: sampleDir }];
  return {
    appId: p.appId ?? '', hasSecret: !!keys.secret,
    sandboxQQ: p.sandboxQQ ?? false, transport: p.transport ?? 'websocket', webhookPort: p.webhookPort ?? 8787,
    autoConnect: p.autoConnect ?? true, autoDesktop: p.autoDesktop ?? false, minimizeToTray: p.minimizeToTray ?? true,
    pushReplies: p.pushReplies===true && p.localHistory===true && p.workEnabled!==false,
    workEnabled: p.workEnabled ?? true, projects, sandbox: p.sandbox ?? 'read-only',
    localHistory: p.localHistory ?? false, historyScope: p.historyScope ?? 'projects',
    timeoutMinutes: p.timeoutMinutes ?? 45, codexBin: p.codexBin ?? '', model: p.model ?? '',
  };
}

function text(value: unknown, max = 2048) {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u001f]/.test(value)) throw new PublicError('请检查填写内容，设置项长度或格式不正确。');
  return value.trim();
}
function flag(value: unknown) {
  if (typeof value !== 'boolean') throw new PublicError('开关设置无效，请重新打开设置页。');
  return value;
}

function credentials(raw:Draft,previous:Preferences,keys:Secrets) {
  const appId = text(raw.appId, 24);
  const old = appId === previous.appId ? keys : {};
  const next: Secrets = {
    secret: raw.removeSecret ? undefined : text(raw.secret ?? '') || old.secret,
  };
  if (next.secret && (!appId || next.secret.length < 8 || /\s/.test(next.secret))) {
    throw new PublicError('请同时填写 QQ AppID 与正确的 AppSecret，密钥中不能包含空格。');
  }
  if (raw.autoConnect && appId && !next.secret && !raw.removeSecret) throw new PublicError('请在「QQ 机器人」中填写与 AppID 对应的 AppSecret。');
  return {appId,next};
}

// Connection tests should never need a working project, Codex binary or model.
export function qqProbeSettings(raw:Draft,previous:Preferences,keys:Secrets) {
  const {appId,next}=credentials(raw,previous,keys);
  return settingsFrom({appId,workEnabled:false,sandboxQQ:flag(raw.sandboxQQ),
    transport:raw.transport,webhookPort:raw.webhookPort},next,{});
}

export function parseDraft(raw: Draft, previous: Preferences, keys: Secrets): {
  prefs: Preferences; keys: Secrets; settings: Settings; changed: boolean;
} {
  if (!raw || !Array.isArray(raw.projects) || raw.projects.length > 20) throw new PublicError('每个机器人最多设置 20 个项目。');
  const projects: Record<string, string> = Object.create(null);
  for (const row of raw.projects) {
    const name = text(row.name, 24);
    if (!name || Object.hasOwn(projects, name)) throw new PublicError('请为每个项目填写不重复的名称。');
    projects[name] = text(row.path);
  }
  if (raw.workEnabled && !Object.keys(projects).length) throw new PublicError('请在「项目与权限」添加至少一个项目。');
  const {appId,next}=credentials(raw,previous,keys);
  const prefs: Preferences = {
    appId, projects, sandboxQQ: flag(raw.sandboxQQ), transport: raw.transport, webhookPort: raw.webhookPort,
    workEnabled: flag(raw.workEnabled), sandbox: raw.sandbox, localHistory: flag(raw.localHistory), historyScope: raw.historyScope??'projects',
    autoConnect: flag(raw.autoConnect), autoDesktop: flag(raw.autoDesktop), minimizeToTray: flag(raw.minimizeToTray), timeoutMinutes: raw.timeoutMinutes,
    pushReplies: flag(raw.pushReplies??false) && raw.workEnabled && raw.localHistory &&
      previous.appId===appId && !!previous.sandboxQQ===raw.sandboxQQ,
    codexBin: text(raw.codexBin) || undefined, model: text(raw.model, 128) || undefined,
  };
  if (prefs.codexBin) findCodex(prefs.codexBin);
  const settings = settingsFrom(prefs, next, {},{allowMissing:true});
  for (const name of settings.unavailableProjects??[]) {
    if (projects[name]!==previous.projects?.[name]) throw new PublicError('项目「'+name+'」目录不可用，请选择已存在的目录。');
  }
  prefs.bundledSample=bundledSample(projects);
  const paths = Object.values(settings.projects).map(v => process.platform === 'win32' ? v.toLowerCase() : v);
  if (new Set(paths).size !== paths.length) throw new PublicError('一个项目目录只需添加一次，请合并重复的目录。');
  return { prefs, keys: next, settings, changed: next.secret !== keys.secret || appId !== previous.appId };
}
