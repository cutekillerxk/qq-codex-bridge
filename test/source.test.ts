import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {privateMarker,screenshotOK,sourcePathOK} from '../scripts/check-source.ts';

test('发布清单仅允许源码、文档和指定的示例图，不包含配置和本地会话',()=>{
  for (const name of ['LICENSE','.gitignore','docs/配置与排错.md','docs/images/chats.png','docs/images/first-connect.png', 'docs/images/first-pair.png','docs/images/first-practice.png','src/qq.ts','settings.example.json',
    'docs/images/qq-history.png','docs/images/qq-resume.png',
    'docs/images/qq-codex.svg','docs/images/qq-settings.svg','docs/images/first-guide.png','docs/images/first-credentials.png','docs/qq-bot-setup.md','web/qq-guide.js',
    'package-lock.json','test/fixtures/qq.ts','scripts/check-source.ts']) assert.ok(sourcePathOK(name),name);
  for (const name of ['../src/qq.ts','settings.json','src/../settings.json','src/host.ts','src/games/table.ts',
    'docs/images/my-qq.png','docs/images/my-qq.svg','docs/images/first-my-qq.png','docs/images/qq-history-raw.png','auth.json','src/demo.local.ts','local/key.pem','state.sqlite','secret.dpapi',
    'dist/bridge.zip','src\\injected.ts','web/app.js:secret','.git/config']) assert.equal(sourcePathOK(name),false,name);
});

test('截图隐私检查拒绝文本、EXIF、截断和附在 PNG 末尾的数据',()=>{
  const image=readFileSync(new URL('../docs/images/first-pair.png',import.meta.url));
  assert.ok(screenshotOK(image));
  for (const type of ['tEXt','iTXt','zTXt','eXIf','iCCP','tIME']) {
    const chunk=Buffer.alloc(16);
    chunk.writeUInt32BE(4);
    chunk.write(type,4);
    chunk.write('demo',8);
    assert.equal(screenshotOK(Buffer.concat([image.subarray(0,33),chunk,image.subarray(33)])),false,type);
  }
  assert.equal(screenshotOK(image.subarray(0,8)),false);
  assert.equal(screenshotOK(image.subarray(0,-1)),false);
  assert.equal(screenshotOK(Buffer.concat([image,Buffer.from('demo')])),false);
});

test('源码检查对疑似隐私仅报告类型，不能把凭据原文输出到日志',()=>{
  const dummy='x'.repeat(40);
  for (const text of ['sk-'+dummy,'npm_'+dummy,'APP_SECRET="'+dummy+'"','APP_SECRET='+dummy,'/绑定 '+'F'.repeat(12),
    'https:'+'//user:'+dummy+'@example.com/file','Authorization: QQBot '+dummy,
    '-----BEGIN '+'PRIVATE KEY-----','C:'+'\\Users'+'\\person\\project','codex://threads/'+'a'.repeat(36)]) {
    const kind=privateMarker(text);
    assert.ok(kind&&!kind.includes(dummy));
  }
  assert.equal(privateMarker('AppSecret 仅在本机配置。/绑定 配对码'),undefined);
  assert.equal(privateMarker('https://test:dummy-pass@example.com/file'),undefined);
  assert.ok(privateMarker('https://test:dummy-pass@example.com/file'+'123'));
});
