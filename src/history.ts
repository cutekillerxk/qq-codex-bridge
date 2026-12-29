import { basename } from 'node:path';
import { clean, pages, stamp, trimTo, type Conversation, type Dialogue, type ThreadInfo } from './core.ts';

export const listSize = 7;
type Segment = { type: string; text?: string };
type VisibleItem = { type: string; text?: string; phase?: string | null; content?: Segment[]; clientId?: string | null;
  namespace?: string | null; name?: string; output?: unknown };
export type StoredTurn = { status: string; startedAt?: number | null; items?: VisibleItem[] };

function naturalText(raw: string) {
  return clean(raw)
    .replace(/<(environment_context|app-context|permissions instructions|developer_instructions|skills_instructions|system-reminder|current_time_reminder)>[\s\S]*?<\/\1>/gi, '')
    .replace(/^(?:# Files mentioned by the user:|# Context from my IDE:)[\s\S]*?(?:## My request(?: for Codex)?:|## My request\b)/i, '')
    .replace(/^\s*## My request(?: for Codex)?:\s*/i, '')
    .trim();
}

/** Desktop-created chats may store the visible prompt in a Codex delegation envelope.
 * Never project arbitrary tool output, IDs, or the surrounding metadata into QQ. */
export function userText(item: VisibleItem): string {
  if (item.type === 'userMessage') {
    return item.content?.filter(x => x.type === 'text').map(x => x.text ?? '').join('\n') || item.text || '';
  }
  if (item.type !== 'functionCallOutput' || item.namespace !== 'codex_app' ||
      !['create_thread','send_message_to_thread','fork_thread'].includes(item.name ?? '')) return '';
  const out = item.output;
  const body = typeof out === 'string' ? out :
    out && typeof out === 'object' && 'text' in out && typeof out.text === 'string' &&
    !('truncated' in out && out.truncated) ? out.text : '';
  const match = /^\s*<codex_delegation>\s*<source_thread_id>[a-f0-9-]{32,36}<\/source_thread_id>\s*<input>([\s\S]*)<\/input>\s*<\/codex_delegation>\s*$/i.exec(body);
  if (!match || /<\/?(?:codex_delegation|source_thread_id|input)>/i.test(match[1])) return '';
  return match[1].replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
}

/** Project only the two user-visible sides. Tool items, machine instructions and reasoning stay local. */
export function dialogue(turn: StoredTurn): Dialogue {
  const items = turn.items ?? [];
  const user = items.map(userText).filter(Boolean).join('\n');
  const assistant = items.filter(i => i.type === 'agentMessage' && (!i.phase || i.phase === 'final_answer'))
    .map(i => i.text || '').join('\n');
  return {
    user: trimTo(naturalText(user), 12_000), assistant: trimTo(naturalText(assistant), 24_000),
    status: turn.status, at: (turn.startedAt ?? 0) * 1000,
  };
}

export function compactText(raw: string, max: number) {
  return trimTo(naturalText(raw).replace(/```[\s\S]*?(?:```|$)/g, '〔代码〕')
    .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1').replace(/(?:^|\n)\s*(?:#+|[-•])\s+/g,' ')
    .replace(/[*`]+/g,'').replace(/\s+/g, ' ').trim(), max);
}
export function displayTitle(name?: string, preview?: string) {
  const custom = compactText(name ?? '', 170);
  if (custom) return custom;
  const source = naturalText(preview ?? '');
  const plain = compactText(source, 1000);
  // Untitled chats frequently begin with a short topic line followed by instructions.
  const topic = compactText(source.split(/[\n。！？!?]/, 1)[0], 90);
  if (topic.length >= 4 && topic.length <= 38 && topic.length < plain.length &&
      !/^(你好|您好|请注意|请帮忙|麻烦你|不要调用工具|不用工具|请先阅读)/.test(topic)) return topic;
  return trimTo(plain, 54) || '未命名会话';
}
export function threadProject(t: ThreadInfo) { return t.project || (t.cwd && basename(t.cwd)) || '本机'; }

// Keep the stored conversation intact. Only shorten display-only requests
// such as "只回复一行" when they follow an actual question. Permission,
// file and tool constraints in the same sentence are retained.
function briefPrompt(text: string, max: number, goal=false) {
  const concise = text.replace(/([。！？!?])\s*(?:请)?(?:只|仅)(?:需)?(?:回|回复|回答|输出|发)(?:这)?一(?:行|句话)(?:即可)?(?:[，,。]|$)\s*/g, '$1');
  const sentences=concise.split(/(?<=[。！？!?])(?=[^。！？!?])/u);
  let excerpt='';
  for(const sentence of sentences) {
    if (excerpt && (excerpt.length+sentence.length>max || goal && excerpt.length>=24)) break;
    excerpt+=sentence;
  }
  if (excerpt.length<Math.min(18,max/2)) return trimTo(concise,max);
  return trimTo(excerpt.trim(),max);
}

function shortAnswer(text: string, max: number) {
  const plain = compactText(text, 8000);
  if (plain.length <= max) return plain;
  const parts = plain.split(/(?<=[。？！!?])\s*/).filter(Boolean);
  const follow = parts.slice(1).reverse().find(x => /下一步|尚未|待确认|接下来|需[要你]|还需|未完成|暂时|建议|失败/.test(x));
  if (follow) return trimTo(parts[0], Math.floor(max * .55)) + ' ' + trimTo(follow, Math.floor(max * .41));
  return trimTo(plain, max);
}

// Only promote an explicit heading in a completed reply. Never infer a task
// from an old response, an example inside a code block, or a user's prompt.
function progressLines(text:string) {
  const body=naturalText(text).replace(/```[\s\S]*?(?:```|$)/g,'〔代码〕')
    .replace(/(?:^|\n)[ \t]*(?:#{1,6}|[-•])[ \t]+/g,'\n').replace(/\*\*/g,'');
  const section=/(?:^|[\n。！？])[ \t]*(下一步|待确认|待办|后续安排|接下来)[ \t]*(?:[:：][ \t]*\n?|\n)[ \t]*([^\n。！？]+[。！？]?)/.exec(body);
  if (!section) return ['进展  '+shortAnswer(text,170)];
  const action=compactText(section[2],90);
  if (!action || action.includes('〔代码〕')) return ['进展  '+shortAnswer(text,170)];
  const before=body.slice(0,section.index+Number(/^[。！？]/.test(section[0]))).trim();
  return [before?'进展  '+shortAnswer(before,110):'',section[1]+'  '+action].filter(Boolean);
}

/** A local extractive summary. Selecting a thread never starts a model turn. */
export function outline(t: ThreadInfo, content: Conversation) {
  const turns = content.turns;
  const first = turns.at(-1);
  const latest = turns[0];
  const lastAnswer = turns.find(r => r.assistant);
  const withoutTitle = (source: string) => {
    const plain = compactText(source, 2400);
    if (plain === t.title) return '';
    if (!plain.startsWith(t.title)) return plain;
    const rest = plain.slice(t.title.length);
    return /^[。！？!?:：\s]/.test(rest) ? rest.replace(/^[。！？!?:：\s]+/, '') : plain;
  };
  const goal = withoutTitle(t.preview || (!content.next && first?.user) || '');
  const request = withoutTitle(latest?.user ?? '');
  const lines: string[] = [];
  if (goal && goal.slice(0, 100) !== request.slice(0, 100)) {
    // A short opening request is often already the title. The sentence left
    // after removing it may be a constraint, not the purpose of the chat.
    const constraint=/^(?:请|本次|这次|全程)?(?:不要|不得|禁止|不允许|切勿|别|不必|不需要|不能|勿|不(?:调用|修改|写入|访问|读取))/.test(goal);
    lines.push((constraint?'限制  ':'目标  ') + briefPrompt(goal,70,true));
  }
  const prev = turns.slice(1).map(r => withoutTitle(r.user)).find(text => text && text !== request && text !== goal);
  if (prev && !lines.length) lines.push('此前  ' + briefPrompt(prev, 70, true));
  if (request) lines.push('最近提问  ' + briefPrompt(request, 96));
  if (lastAnswer && lastAnswer===latest && !content.active && latest.status==='completed') {
    lines.push(...progressLines(lastAnswer.assistant));
  } else if (lastAnswer) {
    const role=lastAnswer.status==='failed' || lastAnswer.status==='interrupted' ? '未完成的答复' : '上次答复';
    lines.push(role+'  '+shortAnswer(lastAnswer.assistant,170));
  }
  if (content.active || latest?.status === 'inProgress') lines.push('这一轮还在运行，等结束后再接续。');
  else if (latest?.status === 'interrupted') lines.push('上轮已中止，请先核对实际进度。');
  else if (latest?.status === 'failed') lines.push('上轮未成功完成。');
  return lines.join('\n') || (latest?.user ? '已有提问，尚无已保存的答复。' : '还没有可显示的对话内容。');
}

export function listText(items: (ThreadInfo | undefined)[], page: number, current?: string, query = '', desktop = false, spoken = false, heading?:string) {
  if (spoken && !items.length) return query ? '没找到相关会话。换个关键词试试，或者说“查看历史会话”。'
    : '还没有可用的会话。可以直接发一条消息，或者在工作台检查历史会话范围。';
  if (!items.length) return query ? '没有找到匹配的会话。发 /历史 查看全部，或换个关键词。'
    : '暂时没有可用会话。可在电脑的「项目与权限」里检查历史范围，或直接发一条任务。';
  const total = Math.ceil(items.length / listSize);
  if (page < 1 || page > total || !Number.isSafeInteger(page)) return spoken ? (page<1?'已经是第一页了。':'已经到最后一页了。') : '共 ' + total + ' 页，发 /历史 1 查看第一页。';
  const offset = (page - 1) * listSize;
  const rows = items.slice(offset, offset + listSize);
  const here = current && rows.some(t => t?.id === current);
  const header = (heading ?? (query ? '搜索「' + trimTo(query, 22) + '」' : 'Codex 会话')) + '  ' + page + '/' + total + ' · ' + items.length + ' 条' +
    (here ? ' · ● 当前' : '');
  const lines = rows.map((it, i) => it ? [
    `${offset + i + 1}. ${it.id === current ? '● ' : ''}${it.favorite?'★ ':''}${trimTo(it.title, 58)}`,
    `    ${trimTo(threadProject(it), 18)} · ${stamp(it.updated)}${desktop && it.id===current ? ' · 桌面端原权限' :
      it.autoResume && it.id!==current ? ' · 桌面自动接续' : it.chatOnly ? ' · 仅对话' : ''}${it.active ? ' · 运行中' : ''}`,
  ].join('\n') : `${offset + i + 1}. 已移出会话范围`);
  const example = rows.findIndex(Boolean);
  if (spoken) {
    const other=rows.findIndex(item=>!!item && item.id!==current && !item.active);
    const which='一二三四五六七'[other<0?example:other];
    const hint=example<0?'说“查看历史会话”刷新列表。':
      '回编号接着聊，或说“看看第'+which+'个”先预览。';
    return [header,...lines,hint,[page>1?'上一页':'',page<total?'下一页':''].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
  }
  return [header,...lines,example < 0 ? '请发 /历史 更新列表。' :
    `/详情 ${offset + example + 1} 仅预览 · /切换 ${offset + example + 1} 接续`,
    [page > 1 ? '/上一页' : '',page < total ? '/下一页' : '', '/搜索 关键词'].filter(Boolean).join(' · ')].join('\n');
}
export function detailPages(item: ThreadInfo, content: Conversation, n?: number, older = false, current = false, desktop = false, spoken = false) {
  const title = trimTo(item.title, 56);
  const prefix = (n ? '会话 ' + n : current ? '当前会话' : '会话预览') + ' · ' + title;
  const sections = content.turns.map((r,i) => {
    const state = r.status === 'inProgress' ? ' · 进行中' : r.status === 'interrupted' ? ' · 已中止' : r.status === 'failed' ? ' · 未完成' : '';
    return [`${i || older ? '较早' : '最近'}  ${r.at ? stamp(r.at) : ''}${state}`,
      r.user ? '你\n' + r.user : '',r.assistant ? 'Codex\n' + r.assistant : ''].filter(Boolean).join('\n');
  });
  const body = pages(sections.join('\n\n') || '还没有已保存的文字。', 790);
  const state = current ? (n ? ' · QQ 当前' : '') + (desktop ? ' · 桌面端原权限' : '') :
    ' · 仅预览，未切换' + (item.autoResume?' · 切换后用桌面权限':'');
  const progress = content.active ? '\n任务执行中，以下为已保存的对话。' + (current ? spoken?'可以问“现在进度怎么样”。':'发 /进度 查看进展。' : '') : '';
  return body.map((s,i)=>prefix + `  ${i+1}/${body.length}${state}${progress}\n\n` + s + '\n\n' +
    (spoken ? [i>0 || older?'上一页':'',i+1<body.length?'下一页':content.next?'更早的消息':'',
      !current && n?'接着这条聊':'',n?'返回列表':'查看历史会话'] :
      [i>0 || older?'/上一页':'', i+1<body.length?'/下一页':content.next?'/更早':'',
        !current && n ? '/切换 '+n : '',n?'/返回':'/历史']).filter(Boolean).join(' · '));
}
