import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {checkHistory} from '../scripts/check-history.ts';
import {checkLicense} from '../scripts/check-license.ts';
import {assetNames,releaseNote,verifyAssets} from '../scripts/release.ts';

const root=resolve(import.meta.dirname,'..');
const read=(file:string)=>readFileSync(join(root,file),'utf8');
const amended=(file:string,change:(s:string)=>string|undefined)=>()=>
  checkLicense(name=>name===file?change(read(name)):read(name));

function temp(t:TestContext) {
  const parent=realpathSync(tmpdir());
  const path=mkdtempSync(join(parent,'qq-mit-test-'));
  t.after(()=>{
    assert.equal(dirname(realpathSync(path)),parent);
    assert.equal(realpathSync(path),path);
    assert.match(basename(path),/^qq-mit-test-[a-z0-9]{6}$/i);
    rmSync(path,{recursive:true,maxRetries:3});
  });
  return path;
}

test('许可检查接受原始 MIT 及 Windows 换行，拒绝缺失、占位署名、删减条款与附加限制',()=>{
  checkLicense(read);
  amended('LICENSE',s=>s.replace(/\r?\n/g,'\r\n'))();
  assert.throws(amended('LICENSE',()=>undefined),/LICENSE/);
  assert.throws(amended('LICENSE',s=>s.replace('QQ Codex contributors','[your name]')),/版权/);
  assert.throws(amended('LICENSE',s=>s.replace('and/or sell','and/or')),/MIT/);
  assert.throws(amended('LICENSE',s=>s+'\nFor noncommercial use only.'),/MIT/);
  assert.throws(amended('LICENSE',s=>s.slice(0,-55)),/MIT/);
});

test('无效的 npm 元数据不会把原始 JSON 片段带入发布检查日志',()=>{
  const marker='DEMO_PRIVATE';
  for (const file of ['package.json','package-lock.json']) {
    for (const invalid of [undefined,marker,'{"a":'+marker+'}','null','[]']) {
      assert.throws(amended(file,()=>invalid),(err:Error)=>
        err.message.includes(file) && err.message.includes('JSON') && !err.message.includes(marker));
    }
  }
});

test('项目声明、锁文件、npm 发布保护和运行依赖必须与许可及第三方说明一致',()=>{
  for (const file of ['package.json','package-lock.json']) {
    assert.throws(amended(file,s=>s.replace('"MIT"','"UNLICENSED"')),/MIT/);
  }
  assert.throws(amended('package.json',s=>s.replace('"private": true','"private": false')),/private/);
  for (const file of ['README.md','THIRD_PARTY_NOTICES.md','CONTRIBUTING.md']) {
    assert.throws(amended(file,s=>s.replaceAll('(LICENSE)','(LICENSE.invalid)')),/MIT/);
  }
  assert.throws(amended('THIRD_PARTY_NOTICES.md',s=>s.replace('node_modules/ws/LICENSE','absent')),/依赖声明/);
  assert.throws(amended('THIRD_PARTY_NOTICES.md',s=>s.replace('runtime/LICENSE.txt','absent')),/第三方声明/);
  assert.throws(amended('package-lock.json',s=>{
    const lock=JSON.parse(s);
    lock.packages['node_modules/new-runtime-package']={version:'1.0.0',license:'MIT'};
    return JSON.stringify(lock);
  }),/运行依赖/);
});

const gitAvailable=spawnSync('git',['--version'],{windowsHide:true}).status===0;
function testRepository(t:TestContext) {
  const cwd=temp(t);
  const env={...process.env};
  for(const k of Object.keys(env)) if(/^GIT_/i.test(k)) delete env[k];
  env.GIT_CONFIG_NOSYSTEM='1';
  env.GIT_CONFIG_GLOBAL=join(cwd,'no-global-config');
  const git=(...args:string[])=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.org',
    '-c','core.hooksPath='+join(cwd,'no-hooks'),...args],{cwd,env,windowsHide:true,stdio:'pipe'});
  git('init','--quiet');
  const save=(name:string,body:string|Buffer,msg:string)=>{
    writeFileSync(join(cwd,name),body,'utf8');
    git('add','--',name);
    git('commit','-qm',msg);
  };
  return {cwd,save,git,env};
}

test('仅暂存区含凭据且缺少许可链接时，检查优先报告隐私风险，不泄露原文',{skip:!gitAvailable},t=>{
  const {cwd,git,env}=testRepository(t);
  mkdirSync(join(cwd,'scripts'));
  for (const file of ['check-license.ts','check-source.ts']) {
    writeFileSync(join(cwd,'scripts',file),read('scripts/'+file));
  }
  const marker='staged-fixture'.repeat(4);
  writeFileSync(join(cwd,'README.md'),'APP_SECRET='+marker+'\n');
  git('add','README.md');
  writeFileSync(join(cwd,'README.md'),read('README.md'));
  const result=spawnSync(process.execPath,['scripts/check-source.ts','--staged'],{
    cwd,env,windowsHide:true,encoding:'utf8',
  });
  assert.equal(result.status,1);
  assert.match(result.stderr,/README\.md.*凭据/);
  assert.ok(!(result.stdout+result.stderr).includes(marker));
});

test('历史检查发现已经从最新提交移除的模拟凭据，诊断不泄露凭据',{skip:!gitAvailable},t=>{
  const repo=testRepository(t);
  repo.save('README.md','public\n','first');
  assert.deepEqual(checkHistory(repo.cwd),{commits:1,blobs:1,emailsToReview:0});
  const dummy='synthetic'.repeat(6);
  repo.save('README.md','APP_SECRET='+dummy+'\n','synthetic data');
  repo.save('README.md','safe again\n','clean');
  assert.throws(()=>checkHistory(repo.cwd),(err:Error)=>err.message.includes('凭据')&&!err.message.includes(dummy));
});

test('历史检查拒绝先提交后替换的带附加数据截图，不输出附加内容',{skip:!gitAvailable},t=>{
  const repo=testRepository(t);
  const name='docs/images/first-pair.png';
  mkdirSync(join(repo.cwd,'docs/images'),{recursive:true});
  const clean=readFileSync(join(root,name));
  const marker='private-fixture-data';
  repo.save(name,Buffer.concat([clean,Buffer.from(marker)]),'old screenshot');
  repo.save(name,clean,'replace screenshot');
  assert.throws(()=>checkHistory(repo.cwd),(err:Error)=>err.message.includes('图片附加数据')&&!err.message.includes(marker));
});

test('历史检查覆盖提交说明，拒绝曾经提交过的本地配置',{skip:!gitAvailable},t=>{
  const one=testRepository(t);
  one.save('README.md','hello','sk-'+'s'.repeat(45));
  assert.throws(()=>checkHistory(one.cwd),/commit.*访问令牌/);
  const two=testRepository(t);
  two.save('settings.json','{}','config');
  two.git('rm','--quiet','settings.json');
  two.git('commit','-qm','remove old config');
  assert.throws(()=>checkHistory(two.cwd),/未认可的文件名/);
});

test('发行说明引用本版更新日志、固定标签下的教程和全部下载附件',()=>{
  const version=JSON.parse(read('package.json')).version as string;
  const {source,portable}=assetNames(version);
  const note=releaseNote(version,'a'.repeat(40),'test');
  assert.match(note,/原会话双向同步/);
  assert.match(note,/自动推送/);
  assert.ok(note.includes('/blob/v'+version+'/docs/qq-bot-setup.md#双向同步与自动推送'));
  const changes=read('CHANGELOG.md').replaceAll('\r\n','\n').split(/^## /m)[1].trim();
  assert.ok(changes.startsWith(version+'\n'));
  assert.equal(note.split('## 这次更新\n\n')[1].split('\n\n## 首次使用')[0],changes.slice(version.length).trim());
  const setup=note.split('## 首次使用\n\n')[1].split('\n\n## 使用与升级')[0];
  assert.match(setup,/设置 AI 服务.*查看手动连接参数.*机器人已成功创建.*不要把密钥发到 QQ/);
  assert.match(setup,/测试 QQ 凭据.*保存更改.*QQ 已连接.*私聊绑定.*绑定成功.*怎么用/);
  for (const file of [portable,source,'SHA256SUMS.txt']) assert.ok(note.includes('/releases/download/v'+version+'/'+file+')'));
  for (const file of ['docs/qq-bot-setup.md','README.md#升级和本机数据','docs/开发与验收.md#校验下载']) {
    assert.ok(note.includes('/blob/v'+version+'/'+file+')'));
  }
  const otherVersion=version==='1.2.3'?'1.2.4':'1.2.3';
  assert.throws(()=>releaseNote(otherVersion,'a'.repeat(40),'test'),/CHANGELOG/);
});

test('附件清单绑定版本、提交及两份压缩包，识别篡改和多余附件',t=>{
  const dir=temp(t);
  const assets=join(dir,'assets');
  mkdirSync(assets);
  const write=(name:string,content:Buffer|string)=>writeFileSync(join(assets,name),content);
  const version=JSON.parse(read('package.json')).version as string, head='a'.repeat(40);
  const {source,portable}=assetNames(version);
  const bin=Buffer.from('test portable'),zip=Buffer.from('test source');
  const digest=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
  const sums=digest(bin)+'  '+portable+'\n'+digest(zip)+'  '+source+'\n';
  write(portable,bin);
  write(source,zip);
  write('SHA256SUMS.txt',sums);
  writeFileSync(join(dir,'RELEASE.md'),releaseNote(version,head,sums));
  const verify=()=>verifyAssets(dir,version,head,zip);
  verify();
  assert.throws(()=>assetNames('../1.2.3'),/版本/);
  assert.throws(()=>verifyAssets(dir,version,'b'.repeat(40),zip),/提交/);
  write(portable,'stale');
  assert.throws(verify,/SHA-256/);
  write(portable,bin);
  write(source,'stale');
  assert.throws(verify,/源码包/);
  write(source,zip);
  write('SHA256SUMS.txt',sums.replace(portable,'renamed.zip'));
  assert.throws(verify,/SHA-256/);
  write('SHA256SUMS.txt',sums);
  write('settings.json','{}');
  assert.throws(verify,/额外文件/);
});
