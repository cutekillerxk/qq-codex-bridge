import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { stdin, stdout } from 'node:process';
import {
  bundledSample, configPath, preferences, projectDirectory, projectPaths, requireBot, sampleDir, savePreferences, seal, settingsFrom, unlock,
  type Preferences,
} from './config.ts';
import { PublicError, type Sandbox } from './core.ts';

class Prompt {
  private hidden = false;
  private abort = new AbortController();
  private output = new Writable({
    write: (chunk, _enc, cb) => {
      if (!this.hidden) stdout.write(chunk);
      cb();
    },
  });
  private lines = createInterface({ input: stdin, output: this.output, terminal: true, historySize: 0 });
  constructor() { this.lines.on('SIGINT', () => this.abort.abort()); }
  async ask(label: string, initial = '', hidden = false) {
    if (this.abort.signal.aborted) throw new PublicError('已取消。');
    try {
      stdout.write(label + (initial && !hidden ? ' [' + initial + ']' : '') + '  ');
      this.hidden = hidden;
      const value = await this.lines.question('', { signal: this.abort.signal });
      return value.trim() || initial;
    } catch { throw new PublicError('配置已取消。'); }
    finally { this.hidden = false; if (hidden) stdout.write('\n'); }
  }
  async choice(label: string, choices: string[], initial: string) {
    for (;;) {
      const answer = (await this.ask(label, initial)).toLowerCase();
      if (choices.includes(answer)) return answer;
      console.log('可选值 ' + choices.join(' / '));
    }
  }
  close() { this.lines.close(); }
}

export async function setup() {
  if (!stdin.isTTY || !stdout.isTTY) throw new PublicError('请双击「配置机器人.cmd」或在本机终端运行 npm run setup。');
  if (process.platform !== 'win32') throw new PublicError('交互式密钥保存需要 Windows。其他平台请按 README 使用环境变量。');
  const prefs = preferences();
  prefs.projects = projectPaths(prefs);
  const ui = new Prompt();
  try {
    console.log('\n  QQ × Codex   本机配置\n');
    console.log('请使用 QQ 机器人开放平台中的 AppID 和 AppSecret。密钥输入不回显，不要粘贴到聊天中。');
    console.log('直接回车保留方括号中的选项。按 Ctrl+C 退出，不会保存本次更改。\n');
    const appId = await ui.ask('1   机器人 AppID', prefs.appId);
    if (!/^\d{4,24}$/.test(appId)) throw new PublicError('AppID 应为数字。');
    let old: ReturnType<typeof unlock> = {};
    if (appId === prefs.appId) {
      try { old = unlock(prefs); } catch { console.log('原密钥不可读，请重新输入。'); }
    }
    const secret = await ui.ask('2   AppSecret' + (old.secret ? '（回车保留原密钥）' : '（输入不可见）'), old.secret, true);
    if (secret.length < 8 || /\s/.test(secret)) throw new PublicError('AppSecret 格式不正确，请在开放平台核对。');
    const sandboxQQ = (await ui.choice('3   QQ 环境    1 官方常规入口   2 旧版独立沙箱入口', ['1', '2'], prefs.sandboxQQ ? '2' : '1')) === '2';
    const transport = (await ui.choice('4   消息接收   1 WebSocket 长连接   2 Webhook（需公网 HTTPS 回调）', ['1', '2'],
      prefs.transport === 'webhook' ? '2' : '1')) === '2' ? 'webhook' : 'websocket';
    const workEnabled = (await ui.choice('5   启用主人私聊任务吗？ y/n', ['y', 'n'], prefs.workEnabled === false ? 'n' : 'y')) === 'y';
    let projects = prefs.projects;
    let sandbox: Sandbox = 'read-only';
    let localHistory = false;
    if (workEnabled) {
      const firstProject = Object.keys(prefs.projects ?? {})[0];
      const current = firstProject && prefs.projects?.[firstProject];
      const rawPath = await ui.ask('    要交给 Codex 的项目文件夹（绝对路径）', current || sampleDir);
      console.log('    只读适合先试用。允许写入后，已绑定私聊可要求 Codex 在项目里改文件和执行命令。');
      sandbox = await ui.choice('    项目权限   1 只读   2 允许工作区写入', ['1', '2'],
        prefs.sandbox === 'workspace-write' ? '2' : '1') === '2' ? 'workspace-write' : 'read-only';
      const directory = projectDirectory(rawPath.replace(/^"|"$/g, ''), sandbox);
      const project = firstProject && current === directory ? firstProject : (directory === sampleDir ? '示例' : '主项目');
      projects = { [project]: directory, ...Object.fromEntries(Object.entries(prefs.projects ?? {}).filter(([key]) => key !== firstProject && key !== project)) };
      localHistory = (await ui.choice('    允许主人私聊查看并接续本机 Codex 会话吗？ y/n', ['y', 'n'], prefs.localHistory ? 'y' : 'n')) === 'y';
    }
    const next: Preferences = {
      ...prefs, appId, sandboxQQ, workEnabled, projects, bundledSample:bundledSample(projects),
      sandbox, localHistory, historyScope: prefs.historyScope ?? 'projects',
      vault: seal({ secret }),
      timeoutMinutes: prefs.timeoutMinutes ?? 45, transport, webhookPort: prefs.webhookPort ?? 8787,
    };
    requireBot(settingsFrom(next, { secret }, {}));
    savePreferences(next);
    console.log('\n已保存到 ' + configPath + '。密钥由当前 Windows 用户的 DPAPI 保护。');
    if (Object.keys(process.env).some(k => /^(QQBOT_|QQ_CODEX_(?!HOME))/.test(k))) {
      console.log('检测到相关环境变量，启动时环境变量优先于本地设置。');
    }
  } finally { ui.close(); }
}

export async function confirmLocalReset() {
  if (!stdin.isTTY) throw new PublicError('请在本机终端运行重置。');
  const ui = new Prompt();
  try { return await ui.ask('输入 RESET 解除主人绑定') === 'RESET'; }
  finally { ui.close(); }
}
