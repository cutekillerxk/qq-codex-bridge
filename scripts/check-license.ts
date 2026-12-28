/** The same checks apply to a checkout, the staged blobs and extracted source. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// SPDX MIT, from "Permission is hereby granted" through the full disclaimer.
// Collapse whitespace so line folding or a CRLF checkout cannot change the result.
const mitTerms = 'fe2a9817987f862eaced948f0468c7f51d2fedfc48c5c505b246a49a3870e9a5';
export type ReadText = (name: string) => string | undefined;

// Native JSON parse errors can include the input itself. A broken manifest
// should not put a credential, URL or machine path into the build log.
function metadata(read:ReadText, name:string) {
  try {
    const value=JSON.parse(read(name) ?? '');
    if (value && typeof value==='object' && !Array.isArray(value)) return value;
  } catch { /* Report only the known file name. */ }
  throw Error(name+' 缺失或 JSON 格式错误，已隐藏原文');
}

export function checkLicense(read: ReadText) {
  const text = (read('LICENSE') ?? '').replace(/\r\n/g, '\n').trim();
  const header = /^MIT License\n\nCopyright \(c\) 2026(?:-\d{4})? QQ Codex contributors\n\n/;
  if (!header.test(text)) throw Error('缺少 LICENSE 或项目版权声明不完整');
  const terms = text.replace(header, '').replace(/\s+/g, ' ').trim();
  if (createHash('sha256').update(terms).digest('hex') !== mitTerms) {
    throw Error('LICENSE 的授权条款或免责声明与标准 MIT 正文不一致');
  }
  const pkg = metadata(read,'package.json');
  const lock = metadata(read,'package-lock.json');
  const top = lock.packages?.[''];
  if (pkg.license !== 'MIT' || top?.license !== 'MIT') throw Error('项目及锁文件必须同时标明 MIT');
  if (pkg.private !== true || !pkg.name || top.name !== pkg.name || lock.name !== pkg.name) {
    throw Error('请核对项目名称及禁止误发 npm 的 private 标记');
  }
  for (const name of ['README.md','CONTRIBUTING.md','THIRD_PARTY_NOTICES.md']) {
    if (!/\[MIT [^\]\n]*\]\(LICENSE\)/.test(read(name) ?? '')) throw Error(name+' 缺少 MIT 许可链接');
  }
  const notices = read('THIRD_PARTY_NOTICES.md') ?? '';
  const runtimeDeps = Object.entries(lock.packages as Record<string, { version: string; dev?: boolean; license?: string }>)
    .filter(([path, meta]) => path && !meta.dev);
  const bundled = ['node_modules/@tencent-connect/qqbot-nodejs','node_modules/ws'];
  if (runtimeDeps.length !== bundled.length || runtimeDeps.some(([name]) => !bundled.includes(name))) {
    throw Error('运行依赖已变更，请复核便携包文件清单与第三方许可');
  }
  for (const [name, meta] of runtimeDeps) {
    const line = notices.split('\n').find(s => s.includes('`'+name+'/LICENSE`'));
    if (meta.license !== 'MIT' || !line?.includes(' '+meta.version+' · MIT')) {
      throw Error('运行依赖声明和锁文件不一致 '+name);
    }
  }
  for (const file of ['runtime/LICENSE.txt','desktop/WebView2-LICENSE.txt','desktop/WebView2-NOTICE.txt']) {
    if (!notices.includes('`'+file+'`')) throw Error('第三方声明缺少 '+file);
  }
  return {pkg,lock};
}

if (import.meta.main) {
  try {
    checkLicense(name => {
      try { return readFileSync(resolve(import.meta.dirname, '..', name), 'utf8'); }
      catch { throw Error('无法读取 '+name); }
    });
    console.log('MIT 许可正文、版权声明、npm 元数据与第三方声明检查通过');
  } catch (err) {
    console.error(err instanceof Error ? err.message : '项目许可检查失败');
    process.exitCode = 1;
  }
}
