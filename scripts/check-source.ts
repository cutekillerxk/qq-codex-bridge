/** Offline preflight. Do not echo file contents or sample secrets on failure. */
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { checkLicense } from './check-license.ts';

const root = resolve(import.meta.dirname,'..');
const publicPaths = [
  /^(?:\.gitattributes|\.gitignore|LICENSE|README\.md|CHANGELOG\.md|CONTRIBUTING\.md|SECURITY\.md|THIRD_PARTY_NOTICES\.md)$/,
  /^(?:package(?:-lock)?|settings\.example|tsconfig)\.json$/,
  /^(?:启动桥接|本机试聊|检查环境|配置机器人)\.cmd$/,
  /^\.github\/(?:ISSUE_TEMPLATE\/[\w-]+|PULL_REQUEST_TEMPLATE)\.md$/,
  /^docs\/(?:[^/.]+\.md|images\/(?:chats|onboarding|qq-(?:history|resume)|first-(?:codex|guide|credentials|connect|pair|practice|projects|desktop|push))\.png)$/,
  /^docs\/images\/qq-(?:settings|codex)\.svg$/,
  /^sample-project\/验收\.txt$/,
  /^desktop\/(?:[\w-]+\.cs|app\.manifest)$/,
  /^scripts\/(?:[\w-]+\.(?:ps1|ts)|launch\.cmd)$/,
  /^src\/(?!host\.ts$)[\w-]+\.ts$/,
  /^web\/[\w-]+\.(?:js|html|css)$/,
  /^test\/(?:fixtures\/)?[\w.-]+\.(?:ts|mjs)$/,
];

export function sourcePathOK(name:string) {
  return !/[\x00-\x1f\\:]|(?:^|\/)\.\.?(?:\/|$)|\.local\./i.test(name) && publicPaths.some(rx=>rx.test(name));
}
const checks: [string, RegExp][] = [
  ['本机用户目录', /[a-z]:[\\/]+Users[\\/]+[^\s\\/]+[\\/]/i],
  ['访问令牌', /\b(?:sk-(?:proj-)?|gh[pousr]_|github_pat_|xox[bpar]-|npm_)[\w-]{30,}/i],
  ['私钥', /-----BEGIN (?:RSA |OPENSSH |EC |ENCRYPTED )?PRIVATE KEY-----/],
  ['凭据或本机密钥库', /["']?(?:QQBOT_APP_SECRET|APP_?SECRET|OPENAI_API_KEY|vault|access_?token)["']?\s*[:=]\s*["']?[\w=+\/.-]{24,}/i],
  ['授权请求头', /\bAuthorization\s*[:=]\s*["']?(?:Bearer|QQBot)\s+[\w./+=-]{20,}/i],
  // One documented redaction fixture also exists in the initial local commit.
  ['含口令的网址', /\bhttps?:\/\/(?!test:dummy-pass@example\.com\/file(?:['"\s]|$))[^/\s:@]+:[^/\s@]+@/i],
  ['配对码', /\/绑定\s+[a-f0-9]{12}\b/i],
  ['本机对话链接', /codex:\/\/(?:threads?|local)\/[a-f0-9-]{32,}/i],
];
export function privateMarker(text:string) {
  return checks.find(([,rx])=>rx.test(text))?.[0];
}

const pngSignature = Buffer.from('89504e470d0a1a0a','hex');
// Check the container only. Review visible text and identifiers separately.
// Our screenshot exporter needs no comments, EXIF, profiles or trailing data.
export function screenshotOK(data:Buffer) {
  if (!data.subarray(0,8).equals(pngSignature)) return false;
  let hasPixels=false;
  for (let offset=8; offset+12<=data.length;) {
    const length=data.readUInt32BE(offset);
    const type=data.toString('latin1',offset+4,offset+8);
    const next=offset+12+length;
    if (next>data.length) return false;
    if (offset===8) {
      if (type!=='IHDR' || length!==13) return false;
    } else if (type==='IDAT') {
      if (length) hasPixels=true;
    } else if (type==='IEND') {
      return hasPixels && length===0 && next===data.length;
    } else if (type!=='PLTE' && type!=='tRNS') {
      return false;
    }
    offset=next;
  }
  return false;
}

function git(...args:string[]) {
  return execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:8*1024*1024});
}
// One batch reads the index, including binary PNGs, without substituting a
// possibly different working copy or spawning a process for each file.
export function indexFiles() {
  const entries=git('ls-files','-z','--stage').split('\0').filter(Boolean).map(line=>{
    const match=/^100(?:644|755) ([a-f0-9]{40,64}) 0\t([^\r\n]+)$/.exec(line);
    if (!match || !sourcePathOK(match[2]) || privateMarker(match[2])) throw Error('暂存区包含未解决的合并、链接或未认可路径，请在本机用 git status 核对');
    return {oid:match[1],name:match[2]};
  });
  const files=new Map<string,Buffer>();
  if (!entries.length) return files;
  const data=execFileSync('git',['cat-file','--batch'],{cwd:root,windowsHide:true,
    input:entries.map(x=>x.oid+'\n').join(''),maxBuffer:16*1024*1024});
  let pos=0;
  for(const {oid,name} of entries) {
    const end=data.indexOf(10,pos);
    const [id,type,len]=data.toString('ascii',pos,end).split(' ');
    const bytes=Number(len);
    if (end<pos || id!==oid || type!=='blob' || !Number.isSafeInteger(bytes) || bytes<0 || bytes>4*1024*1024 ||
        data[end+1+bytes]!==10) throw Error('无法校验暂存区文件 '+name);
    files.set(name,data.subarray(end+1,end+1+bytes));
    pos=end+2+bytes;
  }
  if (pos!==data.length) throw Error('暂存区数据长度不一致');
  return files;
}
export function checkSource(fromIndex=false) {
  if (git('rev-parse','--show-prefix').trim()) throw Error('请在独立的项目仓库中运行。');
  const index=fromIndex ? indexFiles() : undefined;
  const names=new Set(index?.keys()??git('ls-files','-z','--cached','--others','--exclude-standard').split('\0').filter(Boolean));
  const contents=new Map<string,string>();
  const errors:string[]=[];
  for(const name of names) {
    if (!sourcePathOK(name) || privateMarker(name)) {errors.push('请在本机用 git status 复核清单之外的路径');continue;}
    const full=resolve(root,name);
    let data:Buffer;
    if (index) {
      data=index.get(name)!;
    } else {
      const meta=lstatSync(full);
      if (!meta.isFile() || meta.size>4*1024*1024 || relative(realpathSync(root),realpathSync(full)).split(/[\\/]/).join('/')!==name) {
        errors.push('文件类型、大小或目录异常 '+name);continue;
      }
      data=readFileSync(full);
    }
    if (name.endsWith('.png')) {
      if (!screenshotOK(data)) errors.push('PNG 结构异常或含附加数据，请复核并清除元数据 '+name);
      continue;
    }
    const text=data.toString('utf8');
    if (text.includes('\0') || !Buffer.from(text).equals(data)) errors.push('应使用 UTF-8 文本 '+name);
    const marker=privateMarker(text);
    if (marker) errors.push(name+' 包含疑似'+marker+'，请人工复核');
    contents.set(name,text);
  }
  for(const name of ['LICENSE','README.md','SECURITY.md','CONTRIBUTING.md','THIRD_PARTY_NOTICES.md','package-lock.json',
    'src/work.ts','src/desktop.ts','src/private-language.ts','scripts/check-package.ps1','scripts/check-license.ts',
    'scripts/release.ts','scripts/check-history.ts','test/ui.integration.mjs']) {
    if(!names.has(name)) errors.push('缺少 '+name);
  }
  // Privacy findings take precedence over metadata and link diagnostics.
  if (errors.length) throw Error(errors.join('\n'));
  const {pkg,lock}=checkLicense(name=>contents.get(name));
  for(const [name,text] of contents) {
    if (!name.endsWith('.md')) continue;
    for (const match of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/g)) {
      const ref=match[1].split('#')[0];
      if (!ref || /^https:\/\//i.test(ref)) continue;
      const local=relative(root,resolve(root,dirname(name),decodeURIComponent(ref))).split(/[\\/]/).join('/');
      if (isAbsolute(ref)||!names.has(local)) errors.push(name+' 存在未收录的本地链接，请检查第 '+text.slice(0,match.index).split('\n').length+' 行');
    }
  }
  const v=pkg.version;
  if (!/^\d+\.\d+\.\d+$/.test(v)||v!==lock.version||v!==lock.packages?.['']?.version||
    !contents.get('src/core.ts')?.includes("VERSION = '"+v+"'")||
    !contents.get('desktop/Window.cs')?.includes('AssemblyFileVersion("'+v+'.0")')||
    !contents.get('test/ui.integration.mjs')?.includes("version:'"+v+"'")||
    !contents.get('README.md')?.includes(v)||!contents.get('CHANGELOG.md')?.includes(v)) {
    errors.push('工作台、测试、文档或依赖锁文件中的版本不一致');
  }
  if (errors.length) throw Error(errors.join('\n'));
  console.log('本地源码检查通过 · '+names.size+' 项 · v'+v+(fromIndex?' · 暂存区':' · 工作区'));
}
if (import.meta.main) {
  try { checkSource(process.argv.includes('--staged')); }
  catch (err) {console.error(err instanceof Error && !('code' in err) && !('cmd' in err)?err.message:'文件或 Git 读取失败，请检查本地路径与工作区');process.exitCode=1;}
}
