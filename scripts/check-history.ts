/** Inspect only local objects reachable from the intended release commit.
 * Never print a matching path, commit message, email or file contents. */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { privateMarker, sourcePathOK } from './check-source.ts';

type GitObject = { id: string; kind: 'blob'|'commit'; length: number };

export function checkHistory(root: string) {
  const git = (args: string[], input?: string) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd:root, input, windowsHide:true, maxBuffer:32*1024*1024, stdio:['pipe','pipe','pipe'],
    env:{ ...process.env, GIT_NO_LAZY_FETCH:'1', GIT_OPTIONAL_LOCKS:'0' },
  });
  if (git(['rev-parse','--is-shallow-repository']).toString().trim() !== 'false') {
    throw Error('仓库包含浅克隆边界，无法完整检查提交历史');
  }
  const paths = git(['log','--pretty=format:','--name-only','--no-renames','--full-history','-m','-z','HEAD'])
    .toString('utf8').split('\0').filter(Boolean);
  if (paths.some(p => !sourcePathOK(p) || privateMarker(p))) {
    throw Error('Git 历史含未认可的文件名。请在本机检查历史记录，未回显路径');
  }
  const ids = git(['rev-list','--objects','--no-object-names','HEAD']).toString('ascii');
  const objects:GitObject[] = [];
  const lines = git(['cat-file','--batch-check'],ids).toString('ascii').trim().split('\n');
  for (const line of lines) {
    const match = /^([a-f0-9]{40,64}) (blob|commit|tree) (\d+)$/.exec(line);
    if (!match) throw Error('Git 历史对象不完整');
    const [,id,kind,size] = match;
    if (kind !== 'blob' && kind !== 'commit') continue;
    const length = Number(size);
    if (length>4*1024*1024) throw Error('请复核超过 4 MiB 的历史对象 '+id.slice(0,10));
    objects.push({id,kind,length});
  }
  const emails = new Set<string>();
  let commits = 0;
  for (let first=0; first<objects.length;) {
    let bytes=0, last=first;
    while (last<objects.length && bytes<8*1024*1024) bytes += objects[last++].length+128;
    const batch = objects.slice(first,last);
    const data = git(['cat-file','--batch'],batch.map(o=>o.id+'\n').join(''));
    let pos = 0;
    for (const {id,kind,length} of batch) {
      const end = data.indexOf(10,pos);
      if (end<pos || data.toString('ascii',pos,end)!==id+' '+kind+' '+length || data[end+1+length]!==10) {
        throw Error('历史对象读取异常');
      }
      const raw = data.subarray(end+1,end+1+length);
      pos = end+2+length;
      const text = raw.toString('utf8');
      const marker = privateMarker(text);
      if (marker) throw Error('历史 '+kind+' '+id.slice(0,10)+' 包含疑似'+marker+'。未回显内容');
      if (kind==='blob' && !raw.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) &&
          (text.includes('\0') || !Buffer.from(text).equals(raw))) throw Error('请复核二进制历史对象 '+id.slice(0,10));
      if (kind==='commit') {
        commits++;
        for (const match of text.split('\n\n',1)[0].matchAll(/^(?:author|committer) .*? <([^>\n]+)>/gm)) {
          if (!/@(?:localhost|users\.noreply\.github\.com|example\.(?:org|net|com))$/i.test(match[1])) emails.add(match[1]);
        }
      }
    }
    if (pos!==data.length) throw Error('历史对象批次长度异常');
    first=last;
  }
  return {commits,blobs:objects.length-commits,emailsToReview:emails.size};
}

if (import.meta.main) {
  try {
    const result = checkHistory(resolve(import.meta.dirname,'..'));
    console.log('已检查 HEAD 可达的 '+result.commits+' 个提交和 '+result.blobs+' 份文件内容');
    if (result.emailsToReview) console.warn('请在本机确认 '+result.emailsToReview+' 个提交邮箱可以公开。未回显地址');
  } catch (err) {
    console.error(err instanceof Error && !('cmd' in err) ? err.message : '无法读取完整的本地 Git 历史');
    process.exitCode=1;
  }
}
