/** Local-only release rehearsal. Never contacts a Git remote, creates a tag, or
 * publishes anything. Build in a disposable export, away from the running app. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { checkSource, indexFiles } from './check-source.ts';
import { checkHistory } from './check-history.ts';

const root = realpathSync(resolve(import.meta.dirname,'..'));
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const git = (...args:string[]) => execFileSync('git',['--no-replace-objects', ...args], {
  cwd:root, env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_OPTIONAL_LOCKS:'0'}, windowsHide:true, maxBuffer:32*1024*1024,
});

function cleanCommit() {
  if (git('status','--porcelain=v1','-z','--untracked-files=all').length) {
    throw Error('请先复核并提交工作区的更改。此命令只整理本地 Git 提交');
  }
  const head = git('rev-parse','--verify','HEAD').toString().trim();
  if (!/^[a-f0-9]{40,64}$/.test(head)) throw Error('缺少有效的本地提交');
  return head;
}

export function assetNames(version:string) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('无效版本号');
  const stem = 'QQ-Codex-Bridge-'+version;
  return {stem,source:stem+'-source.zip',portable:stem+'.zip'};
}

function changesFor(version:string) {
  const log = readFileSync(join(root,'CHANGELOG.md'),'utf8').replaceAll('\r\n','\n');
  const latest = log.split(/^## /m)[1]?.trim() ?? '';
  const [heading,...lines] = latest.split('\n');
  const body = lines.join('\n').trim();
  if (heading !== version || !body) throw Error('CHANGELOG.md 首个版本标题或更新说明与发布版本不符');
  return body;
}

export function releaseNote(version:string, commit:string, sums:string) {
  const {source,portable} = assetNames(version);
  const repo = 'https://github.com/cutekillerxk/qq-codex-bridge';
  const docs = repo+'/blob/v'+version+'/';
  const download = repo+'/releases/download/v'+version+'/';
  return [
    '# QQ Codex v'+version+' · Windows x64', '',
    '手机和 Codex 桌面端接着同一条对话聊。开启推送后，桌面端的新答复会直接发到已绑定的 QQ 私聊。','',
    '**[下载 Windows x64 便携包]('+download+portable+')** · [校验清单]('+download+'SHA256SUMS.txt) · [项目源码包]('+download+source+')','',
    '[从零配好 QQ 机器人]('+docs+'docs/qq-bot-setup.md) · [从旧版升级]('+docs+'README.md#升级和本机数据) · [校验下载文件]('+docs+'docs/开发与验收.md#校验下载)','',
    '## 这次更新','',changesFor(version),'',
    '## 首次使用','',
    '准备好已能使用 Codex 的 Windows 电脑和手机 QQ。下载 **`'+portable+'`**，核对校验值后右键 **全部提取**。打开里面的 `QQ-Codex-Bridge` 文件夹，双击 **QQ Codex.exe**，点 **从零开始**。应用尚未签名，需 WebView2 运行时，已附带 Node.js。','',
    '- **第 1、2 步**　电脑打开 [QQ 开放平台](https://q.qq.com/#/apps)，手机 QQ 扫码登录，创建机器人。已有机器人可以直接打开[机器人管理](https://q.qq.com/#/app/bot)。',
    '- **第 3、4 步**　在「设置 AI 服务」页底部点 **查看手动连接参数**，再往下滚。把 AppID 和 AppSecret 填进工作台。用同一个 QQ 从「机器人已成功创建」通知进入私聊。**不要把密钥发到 QQ。**',
    '- **第 5、6 步**　选择「WebSocket 长连接」和「常规入口」。点 **测试 QQ 凭据**，通过后点 **保存更改**。等到「QQ 已连接」，把「私聊绑定」里的整行指令发给自己的机器人，收到「绑定成功」后发「怎么用」。[用示例试聊两轮]('+docs+'docs/qq-bot-setup.md#试聊两轮)','',
    '**试试原会话双向同步**　按[图文教程]('+docs+'docs/qq-bot-setup.md#双向同步与自动推送)开启历史和自动接续，发「查看历史会话」「切换到第三个」。核对摘要后发消息，电脑上打开同一条对话查看。','',
    '**让桌面答复自动发到 QQ**　在「Codex → QQ 私聊推送」打开开关并保存。首次发「推送状态」。看到「推送中」后，在电脑同一条会话里提问，等 QQ 收到「Codex · 桌面新回复」。[推送说明和排错]('+docs+'docs/配置与排错.md#自动推送)','',
    '## 使用与升级','',
    '- 支持按关键词、日期和项目查找，收藏会话、回到上一个会话及查看本次结果。',
    '- 仅支持已绑定主人的文字私聊。电脑需保持运行和联网。长任务可以说「查看结果」。',
    '- 自动桌面接续默认关闭。开启后需要兼容且已登录的 Codex 桌面端。桌面接续沿用原会话权限，即使普通桥接设为只读也可能写文件。',
    '- 从旧版升级时，先等任务结束，从托盘退出旧工作台，再将新版完整解压到独立目录，保留原本机数据目录。此版本只提供工作私聊。',
    '- 二次开发可下载 `'+source+'`。项目使用 MIT 许可证，随附组件保留各自许可。','',
    '## SHA-256','', '```text',sums.trimEnd(),'```','',
    '文件校验值也见 `SHA256SUMS.txt`。GitHub 自动生成的源码归档不在这份清单中。','',
    '构建提交 `'+commit+'`','',
  ].join('\n');
}

function requireFiles(folder:string, names:string[]) {
  const entries = readdirSync(folder,{withFileTypes:true});
  if (entries.length !== names.length || entries.some(item=>!item.isFile() || !names.includes(item.name))) {
    throw Error('发行附件有缺失、额外文件或链接，请核对 assets');
  }
}

// An exact allowlist keeps the Release text, build logs and private notes out
// of the attachment folder. SHA-256 is an integrity check, not a signature.
export function verifyAssets(folder:string, version:string, head:string, archive:Buffer) {
  const {source,portable} = assetNames(version);
  const assets = join(folder,'assets');
  if (lstatSync(folder).isSymbolicLink() || lstatSync(assets).isSymbolicLink() ||
      !lstatSync(join(folder,'RELEASE.md')).isFile()) throw Error('异常的发行目录');
  requireFiles(assets,[portable,source,'SHA256SUMS.txt']);
  const bytes = readFileSync(join(assets,source));
  if (!bytes.equals(archive)) throw Error('源码包和当前 Git 提交不一致');
  const sums = hash(readFileSync(join(assets,portable)))+'  '+portable+'\n'+hash(bytes)+'  '+source+'\n';
  if (readFileSync(join(assets,'SHA256SUMS.txt'),'utf8') !== sums) throw Error('附件名称或 SHA-256 不匹配');
  if (readFileSync(join(folder,'RELEASE.md'),'utf8') !== releaseNote(version,head,sums)) {
    throw Error('发行说明、校验值或提交不匹配');
  }
}

function verifyExport(folder:string, files:Map<string,Buffer>) {
  const remaining = new Set(files.keys());
  const visit = (relative:string) => {
    for (const item of readdirSync(join(folder,relative),{withFileTypes:true})) {
      const name = relative ? relative+'/'+item.name : item.name;
      if (item.isDirectory()) { visit(name); continue; }
      if (!item.isFile() || !remaining.delete(name)) throw Error('导出包含非预期文件');
      const data = readFileSync(join(folder,name));
      const expected = files.get(name)!;
      if (data.equals(expected)) continue;
      if (name.endsWith('.png') || !Buffer.from(data.toString('utf8').replace(/\r\n/g,'\n')).equals(expected)) {
        throw Error('压缩包文件不匹配 '+name);
      }
    }
  };
  visit('');
  if (remaining.size) throw Error('导出缺少提交中的文件');
}

function dispose(parent:string, folder:string) {
  // Only directories returned by mkdtempSync below, never a user-supplied path.
  if (dirname(folder)!==parent || !/^qq-codex-release-[a-z0-9]{6}$/i.test(basename(folder)) ||
      lstatSync(folder).isSymbolicLink() || realpathSync(folder)!==folder) throw Error('异常的临时目录');
  rmSync(folder,{recursive:true,force:false,maxRetries:3,retryDelay:200});
}

function runBuild(build:string, work:string, offline:boolean) {
  const npm = process.env.npm_execpath;
  if (!npm || !existsSync(npm)) throw Error('请使用 npm run release:local 启动构建');
  const env:NodeJS.ProcessEnv = {...process.env};
  for (const key of Object.keys(env)) {
    if (/^(?:QQBOT_|QQ_CODEX_|QQ_MYSTERY_|CODEX_|OPENAI_|GITHUB_|GH_|GIT_|NODE_OPTIONS$|NODE_PATH$|NPM_TOKEN$|NODE_AUTH_TOKEN$)/i.test(key)) {
      delete env[key];
    }
  }
  env.QQ_CODEX_HOME = join(work,'isolated-profile');
  env.QQ_RELEASE_OFFLINE = offline ? '1' : '0';
  env.npm_config_audit='false';
  env.npm_config_fund='false';
  env.npm_config_update_notifier='false';
  env.npm_config_offline=offline ? 'true' : 'false';
  const run = (...args:string[]) => execFileSync(process.execPath,[npm,...args],{
    cwd:build,env,stdio:'inherit',windowsHide:true,
  });
  // These three cache entries are hash-checked by the build scripts before
  // use. No installed npm module, existing app binary or profile is copied.
  const kit = 'local/build-kit/webview2-1.0.4443.33.nupkg';
  for (const file of [kit,'runtime/node.exe','runtime/LICENSE.txt']) {
    const source = join(root,file);
    if (!existsSync(source)) continue;
    if (realpathSync(source)!==source || !lstatSync(source).isFile()) throw Error('异常的构建缓存');
    mkdirSync(dirname(join(build,file)),{recursive:true});
    copyFileSync(source, join(build,file));
  }
  run('ci','--ignore-scripts','--no-audit','--no-fund','--include=dev');
  for (const name of ['verify','test:ui','package','check:package']) run('run',name);
}

function main() {
  const args = process.argv.slice(2);
  if (args.some(arg=>!['--offline','--check'].includes(arg))) throw Error('只支持 --offline 和 --check');
  const head = cleanCommit();
  checkSource();
  checkSource(true);
  const history = checkHistory(root);
  console.log('已检查历史 · '+history.commits+' 个提交 · '+history.blobs+' 份文件内容');
  if (history.emailsToReview) console.warn('注意，存在 '+history.emailsToReview+' 个需确认可公开的提交邮箱');
  const version = JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version as string;
  const {stem,source,portable} = assetNames(version);
  const zip = git('-c','core.autocrlf=false','archive','--format=zip','--prefix='+stem+'/',head);
  const dist = join(root,'dist');
  if (!existsSync(dist)) mkdirSync(dist);
  if (lstatSync(dist).isSymbolicLink() || realpathSync(dist)!==dist) throw Error('异常的 dist 目录');
  const output = join(dist,'github-v'+version+'-'+head.slice(0,8));
  if (args.includes('--check')) {
    if (!existsSync(output)) throw Error('没有找到当前提交的本地发行文件');
    verifyAssets(output,version,head,zip);
    console.log('附件、校验值、发行说明和源码提交一致 · '+output);
    return;
  }
  if (existsSync(output)) {
    verifyAssets(output,version,head,zip);
    console.log('当前提交已有校验通过的发行文件，已保留原文件 · '+output);
    return;
  }
  const parent = realpathSync(tmpdir());
  const work = mkdtempSync(join(parent,'qq-codex-release-'));
  try {
    const sourcePath = join(work,source);
    writeFileSync(sourcePath,zip,{flag:'wx'});
    const ps = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.IO.Compression.FileSystem;" +
      '[IO.Compression.ZipFile]::ExtractToDirectory($env:QQ_EXPORT_ZIP,$env:QQ_EXPORT_FOLDER)';
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{
      env:{...process.env,QQ_EXPORT_ZIP:sourcePath,QQ_EXPORT_FOLDER:work},windowsHide:true,stdio:'inherit',
    });
    const build = join(work,stem);
    verifyExport(build,indexFiles());
    runBuild(build,work,args.includes('--offline') || process.env.npm_config_offline==='true');
    if (cleanCommit()!==head) throw Error('构建过程中本地提交发生变化');
    const stage = mkdtempSync(join(dist,'qq-codex-release-'));
    try {
      const assets = join(stage,'assets');
      mkdirSync(assets);
      writeFileSync(join(assets,source),zip);
      copyFileSync(join(build,'dist',portable),join(assets,portable));
      const sums = readFileSync(join(build,'dist',portable+'.sha256'),'ascii').trimEnd()+'\n'+hash(zip)+'  '+source+'\n';
      writeFileSync(join(assets,'SHA256SUMS.txt'),sums);
      writeFileSync(join(stage,'RELEASE.md'),releaseNote(version,head,sums));
      verifyAssets(stage,version,head,zip);
      if (dirname(output)!==dist || realpathSync(stage)!==stage || dirname(stage)!==dist || existsSync(output)) {
        throw Error('请检查本地发行目录');
      }
      renameSync(stage,output);
    } finally { if (existsSync(stage)) dispose(dist,stage); }
    console.log('本地发行文件已就绪 · '+output);
  } finally { dispose(parent,work); }
}

if (import.meta.main) {
  try { main(); }
  catch (err) {
    console.error(err instanceof Error && !('cmd' in err) ? err.message : '本地构建或检查失败，未发布任何文件');
    process.exitCode=1;
  }
}
