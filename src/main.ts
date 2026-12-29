import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { stdin, stdout } from 'node:process';
import { Bridge } from './bridge.ts';
import { Codex } from './codex.ts';
import { configPath, loadSettings, preferences, requireBot, sampleDir, settingsFrom } from './config.ts';
import { LinkCheck, linkReport } from './link.ts';
import { problem, PublicError, type Settings } from './core.ts';
import { setup, confirmLocalReset } from './setup.ts';
import { Store } from './store.ts';
import { createQQ, qqError, sender, wire, WEBHOOK_PATH } from './qq.ts';

const [command = 'start', ...args] = process.argv.slice(2);
const banner = '\n  QQ × Codex   私聊工作台\n';

async function doctor(s: Settings) {
  console.log(banner, '\nNode', process.version);
  console.log('本地设置  ' + configPath);
  if (s.unavailableProjects?.length) console.log('以下项目目录不可用  '+s.unavailableProjects.join('、'));
  if (!s.workEnabled) console.log('已暂停私聊任务。');
  const codex = new Codex(s);
  for (const [name, dir] of Object.entries(s.projects)) {
    console.log('项目  ' + name + '  ' + dir);
    console.log('工作会话检查通过  ' + await codex.doctor(dir, s.sandbox));
  }
  console.log('QQ 连接  ' + s.transport + '  ' + (s.sandboxQQ ? '旧版沙箱' : '官方常规入口'));
  if (!s.appId || !s.secret) {
    console.log('待配置  QQ AppID 和 AppSecret 尚未填写。可双击「启动桥接.cmd」进行本地配置。');
    if (args.includes('--qq')) process.exitCode = 1;
  } else {
    requireBot(s);
    if (!args.includes('--qq')) { console.log('QQ 凭据已配置，未向腾讯发起网络验证。'); return; }
    const bot = createQQ(s);
    try {
      await bot.api.getToken();
      if (s.transport === 'websocket') {
        const result = await bot.api.get<{ url: string }>('/gateway');
        if (!result?.url?.startsWith('wss://')) throw new PublicError('QQ 没有返回可用的网关地址。');
      }
      console.log('QQ 凭据检查通过，未连接消息流或发送消息。');
    } catch (e) { throw new PublicError(qqError(e)); }
    finally { bot.stop(); }
  }
}

async function serve(s: Settings) {
  requireBot(s);
  const store = new Store(s.dataDir);
  const codex = new Codex(s);
  const bot = createQQ(s);
  const check = args.includes('--link-check') ? new LinkCheck(store) : undefined;
  const send = sender(bot, s.appId);
  const bridge = new Bridge(s, store, codex, check?.observe(send) ?? send, console);
  const abort = new AbortController();
  const stop = () => { if (!abort.signal.aborted) abort.abort(); };
  const pair = () => {
    const code = bridge.issuePairCode();
    if (code) console.log('\n仅在你自己的 QQ 私聊中发送以下一次性指令（10 分钟内有效）\n\n    /绑定 ' + code + '\n\n过期后在此窗口输入 p 并回车。请勿转发或截图分享。');
    else console.log('已绑定主人。请在 QQ 私聊发送 /状态 或 /帮助。');
  };
  const lines = stdin.isTTY ? createInterface({ input: stdin, output: stdout, historySize: 0 }) : undefined;
  lines?.on('line', text => {
    const k = text.trim().toLowerCase();
    if (k === 'p') pair();
    else if (k === 'q') stop();
    else console.log('连接状态  ' + bot.connectionState + '。输入 p 查看配对状态，q 停止。');
  });
  lines?.on('SIGINT', stop);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let announced = false;
  if (check) {
    console.log('本机联调已开启 60 分钟。只记录连接状态和收发统计，不保存诊断消息正文。');
    bot.on('disconnected', () => check.state('disconnected'));
    bot.on('resumed', () => check.state('resumed'));
    bot.on('error', error => check.error(error));
  }
  bot.on('ready', () => {
    check?.state('ready');
    console.log(s.transport === 'webhook' ? 'Webhook 已在本机监听。请通过 HTTPS 反向代理转发至 http://127.0.0.1:' + s.webhookPort + WEBHOOK_PATH
      : '已连接 QQ 网关。');
    if (!announced) { pair(); announced = true; }
  });
  wire(bot, m => { check?.inbound(m); return bridge.handle(m); });
  console.log(banner);
  console.log('机器人  ****' + s.appId.slice(-4) + '   ' + (s.sandboxQQ ? '旧版沙箱' : '常规入口') + '   ' + s.transport);
  console.log(s.workEnabled ? '项目  ' + Object.keys(s.projects).join('、') + '   ' + s.sandbox : '私聊任务已暂停');
  if (s.unavailableProjects?.length) console.log('以下项目目录不可用  '+s.unavailableProjects.join('、'));
  console.log('等待 QQ 连接。请保持此窗口运行，输入 q 并回车退出。');
  try { await bot.start(abort.signal); }
  catch (e) {
    if (!abort.signal.aborted) { check?.error(e); throw new PublicError(qqError(e)); }
  }
  finally {
    lines?.close();
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    bot.stop();
    await bridge.close();
    check?.state('stopped');
    store.close();
    console.log('桥接已断开。');
  }
}

async function local() {
  const s = settingsFrom({ projects: { 示例: sampleDir } }, {}, {});
  const store = new Store();
  const codex = new Codex(s);
  const bridge = new Bridge(s,store,codex,async (_message,text) => {console.log(text);},console);
  const dispatch = (text:string) => bridge.handle({ kind:'c2c', id:randomUUID(), sender:'demo-owner', time:Date.now(), text });
  console.log(banner,'本机真实 Codex 试聊。使用只读示例项目，不连接 QQ。真实模型请求会消耗额度。');
  await dispatch('/绑定 ' + bridge.issuePairCode());
  const lines = createInterface({ input: stdin, output: stdout, terminal: !!stdin.isTTY, historySize: 0 });
  console.log('直接发文字给 Codex。输入“现在进度怎么样”查进展，q 停止并退出。');
  try {
    for await (const line of lines) {
      const text = line.trim();
      if (!text) continue;
      if (['q', 'quit'].includes(text)) break;
      const pending = dispatch(text);
      if (!stdin.isTTY) await pending;
    }
  } finally { lines.close(); await bridge.close(); codex.close(); store.close(); }
}

async function main() {
  switch (command) {
    case 'setup': return setup();
    case 'doctor': return doctor(loadSettings());
    case 'link-status': {
      const s = settingsFrom(preferences(), {},process.env,{allowMissing:true});
      console.log(linkReport(s.dataDir));
      return;
    }
    case 'local': return local();
    case 'reset-owner': {
      const s = loadSettings();
      requireBot(s);
      const store = new Store(s.dataDir);
      try {
        if (!await confirmLocalReset()) { console.log('取消重置。'); return; }
        store.unbind();
        console.log('已解除绑定。请重新启动获取配对码。');
      } finally { store.close(); }
      return;
    }
    case 'start': {
      let s = loadSettings();
      if ((!s.secret || !s.appId) && stdin.isTTY) { await setup(); s = loadSettings(); }
      return serve(s);
    }
    default: throw new PublicError('可用命令  start [--link-check] | link-status | setup | doctor [--qq] | local | reset-owner');
  }
}

try { await main(); }
catch (error) {
  console.error('未完成  ' + problem(error, '请检查 Node 版本、目录权限和 settings.json 配置。'));
  process.exitCode = 1;
}
