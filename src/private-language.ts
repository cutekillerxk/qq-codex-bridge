import type { ThreadInfo } from './core.ts';

export type HistoryPeriod = '今天'|'昨天'|'前天'|'本周'|'最近7天';

// Only the bound owner's private chat uses this local classifier.
export type Spoken = {
  name: '/历史'|'/搜索'|'/切换'|'/详情'|'/上下文'|'/下一页'|'/上一页'|'/返回'|'/更早'|
        '/进度'|'/新建'|'/结果'|'/动态'|'/口语帮助'|'/取消选择'|'/收藏'|'/取消收藏'|'/用副本继续';
  arg?: string;
  by?: 'number'|'position'|'topic'|'preview'|'last'|'previous'|'original';
  period?: HistoryPeriod;
  favorites?: boolean;
  project?: string;
  task?: string;
};

const chatHelp = [
  '直接发文字就能和 Codex 聊。等它回答后，接着提问就行。',
  '第一次试用　电脑上打开「QQ 机器人 → 私聊绑定 → 查看试聊方法」，可以用内置示例试聊两轮。',
  '看进度　“现在进度怎么样”或“查看结果”',
  '从头聊　“新建一个会话”',
  '想聊电脑上的旧对话？在「项目与权限」开启“允许查看历史会话”，选好范围并保存，再发“查看历史会话”。',
].join('\n');

const historyHelp = [
  '像平常聊天一样发消息就行。我会接着当前会话回答。',
  '找会话　“查看历史会话”“看看昨天的会话”“找论文相关的会话”',
  '先看看　说“看看第三个”，不会切换',
  '换话题　“切换到第三个”“继续上次的论文修改”“回到上一个会话”',
  '连着说　“继续上次的论文修改，先检查摘要”',
  '常用会话　“收藏当前会话”“查看收藏”“取消收藏当前会话”',
  '问进展　“上次聊到哪了”“现在进度怎么样”“查看结果”',
  '桌面新回复　“推送状态”“暂停推送”“恢复推送”',
  '从头聊　“新建一个会话”',
].join('\n');

export const quickHelp = (history: boolean) => history ? historyHelp : chatHelp;

// Only a complete request controls delivery. A question that happens to
// mention a setting, or a quoted example in a task, goes to Codex as usual.
export function pushCommand(raw:string) {
  const phrase=raw.trim().replace(/[。！!？?]$/u,'');
  if (/^(?:暂停|停止|关闭)(?:自动|桌面|回复)?推送$/.test(phrase)) return 'pause';
  if (/^(?:开启|开始|打开|恢复)(?:自动|桌面|回复)?推送$/.test(phrase)) return 'resume';
  if (/^(?:查看)?(?:自动|桌面|回复)?推送状态$/.test(phrase)) return 'status';
}

const digit='零一二三四五六七八九';
function ordinal(raw:string) {
  if (/^\d+$/.test(raw)) return Number(raw);
  const input=raw.replace(/两/g,'二').replace(/〇/g,'零');
  if (/^[一二三四五六七八九]$/.test(input)) return digit.indexOf(input);
  const parts=/^(?:([一二三四五六七八九])百)?(?:(?:([一二三四五六七八九])?十)|零)?([一二三四五六七八九]?)$/.exec(input);
  if (!parts || !/[十百]/.test(input) || /百[一二三四五六七八九]$|^零|零$/.test(input)) return 0;
  return (parts[1]?digit.indexOf(parts[1])*100:0)+(input.includes('十')?(parts[2]?digit.indexOf(parts[2]):1)*10:0)
    +(parts[3]?digit.indexOf(parts[3]):0);
}

function topicText(raw:string) {
  return raw.trim().replace(/^(?:上次|之前|最近)(?:的|(?=关于|有关|和|跟))/,'')
    .replace(/^(?:和|跟|关于|有关)/,'')
    .replace(/(?:有关的|相关的|有关|相关|的)?(?:历史)?(?:聊天记录|聊天|会话|对话)$/,'')
    .replace(/^[《「“‘『【"](.+)[》」”’』】"]$/,'$1').trim();
}

function cleanControl(raw:string) {
  return raw.normalize('NFKC').replace(/[。！？.!?~～]+$/u,'').trim()
    .replace(/^(?:你?能不能|你?可以|你?能否|你?能(?=帮我)|麻烦你?|请问|请你?|我想要?|我要|给我|帮我|你帮我)\s*/,'')
    .replace(/^(?:帮我|给我|请|麻烦)\s*/,'')
    .replace(/(?:一下|好吗|可以吗|行吗|吧|呢|呀|啊|嘛|吗|啦|呗)$/,'').replace(/\s+/g,'');
}

function selection(text:string):Spoken|undefined {
  if (/^(?:回到|返回|回去|切回|切换到|切到|继续|接着)(?:上一个|上个|上一条|刚才那个|刚才那条)(?:的)?(?:会话|聊天|对话)$|^(?:回到|切回|返回)上一个(?:去)?$/.test(text))
    return {name:'/切换',by:'previous'};
  if (/^(?:收藏|收藏起来|加入收藏|取消收藏|从收藏中移除)$/.test(text))
    return {name:/^(?:取消|从)/.test(text)?'/取消收藏':'/收藏'};
  if (/^(?:查看|看|看看|打开|列出|显示|找|找找)?(?:一下|下)?(?:我的?)?(?:收藏夹|收藏列表|收藏(?:的)?(?:会话|聊天|对话))$|^(?:查看|看|看看|打开|列出|显示|我的)收藏$/.test(text))
    return {name:'/历史',favorites:true};
  const put=/^把(.+?)(取消收藏|加入收藏|收藏起来)$/.exec(text);
  const star=/^(取消收藏|收藏)(.+)$/.exec(text) || (put && [text,put[2],put[1]]);
  if (star) {
    const name=star[1]==='取消收藏'?'/取消收藏':'/收藏';
    if (/^(?:当前的?|此|本|现在的|正在聊的)(?:会话|对话|聊天)$/.test(star[2])) return {name};
    if (/^(?:这条|预览的|刚才预览的)(?:会话|对话|聊天)?$/.test(star[2])) return {name,by:'preview'};
    const n=/^(第|#)?([0-9零〇一二两三四五六七八九十百]{1,6})(个|条|项|号)?(?:会话|对话|聊天)?$/.exec(star[2]);
    if (n) return {name,by:n[1]==='第'||n[3]&&n[3]!=='号'?'position':'number',arg:String(ordinal(n[2]))};
  }
  const project=/^(?:查看|看|看看|列出|搜索|找)(?:一下|下)?(?:项目[「《“"]?(.+?)[」》”"]?|(.+?)项目)的(?:历史)?(?:会话|聊天|对话)$/.exec(text);
  if (project) return {name:'/历史',project:project[1]||project[2]};
  const dayList=/^(?:查看|看看|回顾|回顾一下|想看)?(?:我们?)?(今天|昨天|前天|本周|这周|最近[7七]天)(?:我们?)?(?:有(?:什么|哪些)(?:历史)?(?:会话|聊天|对话|聊天记录)|(?:都)?聊(?:了|过)(?:些什么|什么|啥|哪些(?:内容|话题)?))$/.exec(text);
  if (dayList) return {name:'/历史',period:(dayList[1]==='这周'?'本周':dayList[1].replace('七','7')) as HistoryPeriod};
  const date=/^(?:(?:查看|看|看看|列出|显示|搜索|找找|找|查找|回顾)(?:一下|下)?)?(今天|昨天|前天|本周|这周|最近[7七]天)(?:更新|聊过|修改|聊|处理)?的?(.*?)(?:历史)?(?:会话|聊天记录|聊天|对话)(?:有哪些)?$/.exec(text);
  if (date) {
    const period=(date[1]==='这周'?'本周':date[1].replace('七','7')) as HistoryPeriod;
    const arg=topicText(date[2]+'会话');
    return arg ? {name:'/搜索',arg,period}:{name:'/历史',period};
  }
}

function control(text:string,choosing:boolean):Spoken|undefined {
  if (/^(?:回到|切回|返回|切换到|切到)(?:原|原来的|原始)(?:会话|对话)$/.test(text)) return {name:'/切换',by:'original'};
  if (/^(?:取消选择|取消切换|留在当前会话|不切换了)$/.test(text) ||
      choosing && /^(?:取消|不换了|算了|先不换了)$/.test(text)) return {name:'/取消选择'};
  const pick=selection(text);
  if (pick) return pick;
  if (/^(?:怎么用|怎么操作|怎么使用|使用帮助|怎么用你|你会什么|你能做什么|你能干什么|你有什么功能|有哪些功能|使用说明|帮助手册)$/.test(text)) return {name:'/口语帮助'};
  if (/^(?:我的|列出我的|查看我的|看看我的)?(?:历史会话|历史对话|聊天记录|会话列表|历史)$/.test(text) ||
      /^(?:(?:查看|看|看看|查|查查|显示|查询|列出)(?:一下|下)?(?:我的)?历史|(?:最近|以前|之前)(?:我有|有)哪些(?:会话|聊天|对话))$/.test(text) ||
      /^(?:列出|查看|看看|显示|列一下)(?:我|我的|以前的|之前的|上次的|所有的|全部的)(?:会话|聊天记录|对话|聊天)$/.test(text) ||
      /^(?:把)?(?:我的)?(?:历史|最近的?|之前的)?(?:会话|聊天记录|对话)(?:列表)?(?:列出来|给我看看|有哪些)$/.test(text)) return {name:'/历史'};
  if (/^(?:(?:查看|看|看看|查|显示|列出|打开|调出|列一下|翻看|查询)(?:一下|下)?(?:我的?|全部|所有|最近的?)?)?(?:历史会话|会话列表|历史对话|历史记录|聊天历史|历史聊天(?:记录)?|聊天记录|对话列表|最近的?(?:会话|聊天|对话)|(?:之前|以前|过去)的(?:会话|对话|聊天))$/.test(text) ||
      /^(?:我有(?:哪些|什么)|有哪些|看看|查看|列出)(?:历史|最近的?)?(?:会话|聊天|对话)$/.test(text) ||
      /^(?:我[们]?|之前|最近|以前)?(?:最近|之前|以前)?聊过(?:什么|哪些(?:话题|内容)?)$/.test(text)) return {name:'/历史'};
  if (/^(?:翻到|看|看看|继续看|翻|再看)?下(?:一|个)?页$|^往后翻(?:一页)?$/.test(text)) return {name:'/下一页'};
  if (/^(?:翻到|看|看看|翻)?上(?:一|个)?页$|^往前翻(?:一页)?$/.test(text)) return {name:'/上一页'};
  if (/^(?:回到|返回|回去看)(?:刚才的|上一个)?(?:历史|会话|对话|搜索)?(?:列表|搜索结果)$/.test(text)) return {name:'/返回'};
  if (/^(?:看看|查看|看|往前翻)?更早(?:的)?(?:聊天记录|记录|消息|对话|内容)?$/.test(text)) return {name:'/更早'};
  if (/^(?:看|查看|看看|显示|回看|展开|打开)?(?:一下|下)?(?:当前|这个|这条|本次)?(?:会话|聊天|对话)?(?:的)?(?:详情|原文|详细记录)$|^(?:看看|查看|回看)(?:当前|这条|这个)(?:聊天记录|会话记录|对话记录)$|^回看当前(?:对话|会话)$/.test(text)) return {name:'/详情'};
  if (/^(?:看看|看|查|查看|总结|回顾|概括|显示|回忆)(?:一下|下)?(?:当前|这段|本次|这个|现在的|刚才的|上次的)?(?:会话|聊天|对话|上下文|会话摘要|聊天内容|对话内容|会话的?上下文|会话的?内容)$/.test(text) ||
      /^(?:看看|回顾一下|总结一下|看一下)?(?:我们?)?(?:上次|刚才|之前|目前|现在|这次)?(?:我们?)?(?:聊|讲|说|做)(?:到哪(?:儿|里)?(?:一步)?了?|了什么|的什么)$/.test(text) ||
      /^(?:当前|现在|我现在)?(?:在|是|用的?是|在哪个|是哪个)(?:哪(?:一)?个|哪条)?(?:会话|对话)$/.test(text)) return {name:'/上下文'};
  if (/^(?:看看|看|查看|问问|查)?(?:一下|下)?(?:现在|当前|这个|目前)?(?:的)?(?:任务|工作)?(?:的)?(?:进度|进展|状态)(?:如何|怎么样了?|怎样了?|到哪了|到哪一步了|是什么)?$|^(?:现在|目前)?(?:任务)?(?:做完了|完成了|跑完了|还在跑|还在运行|进行到哪了|在做什么|在忙什么)$/.test(text)) return {name:'/进度'};
  if (/^(?:看看|查|查看|看)(?:一下|下)?(?:最近|当前|上次|这次|刚才)?(?:的)?(?:任务|工作)?(?:的)?结果$/.test(text)) return {name:'/结果'};
  if (/^(?:看看|查看)(?:一下)?(?:任务动态|执行步骤|最近操作)$/.test(text)) return {name:'/动态'};
  if (/^(?:新建|新开|重新开|创建|开|开始)(?:一个|个|一段|一条)?(?:新的?)?(?:会话|聊天|对话)$|^(?:新会话|新对话|开个新聊天)$/.test(text)) return {name:'/新建'};
  if (/^(?:切换到|切到|选|就选|继续|接着|换到|打开)?(?:刚才预览的|这条|这个|这一条|这一个)(?:会话|对话)?(?:继续聊|接着聊|聊)$|^(?:就选|切换到|切到|就|选|打开)(?:这个|这条|这一个|这一条)$/.test(text)) return {name:'/切换',by:'preview'};

  const numbered=/^(切换到|切换至|切换|换到|切回|切到|换成|选中|选择|就选|就|选|打开|接着聊|继续|预览|看看|看下|看一下|查看|看)?(第|#)?([0-9零〇一二两三四五六七八九十百]{1,6})(个|条|项|号)?(?:会话|对话|聊天)?(的?详情|的?原文|的?摘要|的?上下文|聊了什么|继续聊|接着聊)?$/.exec(text);
  if (numbered) {
    const [,verb,prefix,num,unit,end]=numbered;
    const explicit=!!(prefix||unit||end||/会话|对话|聊天/.test(text));
    if (!choosing && !explicit && !/^(?:切换到|切换至|切换|切到|换到)$/.test(verb||'')) return;
    if (!choosing && (!verb || verb==='就') && !end) return;
    if (!choosing && !explicit && /^(?:看|查看|看看)/.test(verb)) return;
    const name=/(?:摘要|上下文|聊了什么)$/.test(end||'')?'/上下文':
      /^(?:看|查看|预览)/.test(verb||'') || /(?:详情|原文)$/.test(end||'')?'/详情':'/切换';
    return {name,by:prefix==='第' || unit && unit!=='号'?'position':'number',arg:String(ordinal(num))};
  }

  const search=/^(?:搜索|搜一下|搜搜|搜|查找|找找|找一下|找下|找|查一下|查看|看看|查)(?:一下|下)?(.+?(?:会话|对话|聊天|聊天记录))$/.exec(text) ||
    /^(?:搜索|查找|搜一下|搜|找找|找一下|找)(?:一下|下)?(?:历史)?(?:会话|对话|聊天记录)(?:里|中|有关|关于|包含|叫|名为|[:：])?(.+)$/.exec(text);
  if (search) {
    const arg=topicText(search[1]);
    if (arg && !/^(?:并|然后|之后|的|时)|怎么|如何|(?:功能|接口|按钮|实现|报错)$/.test(arg)) return {name:'/搜索',arg};
  }
  if (/^(?:继续|接着|接上|回到|切回|打开)(?:上次|上一次|之前|最近一次)(?:的)?(?:会话|对话|聊天|聊天记录)$/.test(text)) return {name:'/切换',by:'last'};
  if (/^(?:继续|接着|接着聊|接着做)(?:原来的?|原|这个|当前的?|之前的|刚才的?|现在的)(?:会话|对话|聊天)$/.test(text)) return;
  const dated=/^(?:继续|接着|回到|切回|切换到|打开)(今天|昨天|前天|本周)(?:聊的|做的|关于|的)(.+)$/.exec(text);
  const topic=(dated && [text,dated[2]]) || /^(?:继续|接着|接上|接着聊|继续聊|恢复|回到|切回|切换到|切到|打开)(?:上次|上一次|上回|之前|前面|刚才|最近一次)(?:聊的|那个关于|那个|那条|做的|的)?(.+)$/.exec(text)
    || /^(?:切换到|切换至|切到|切回|换到)(.+)$/.exec(text)
    || /^(?:回到|打开|恢复)(.+?(?:会话|对话|聊天))$/.exec(text)
    || /^(?:继续|接着)(.+?的(?:会话|对话))$/.exec(text);
  if (topic) {
    if (/^(?:第?[0-9零一二三四五六七八九十百两]+(?:个|项|条|页|章|步|种|段|行)|.{0,40}(?:模式|主题色|人称|语言|界面|窗口|账户|账号|分支|频道|页面|模型|目录|路径|版本|选项卡|配置|标签页|应用|环境))/.test(topic[1]) &&
        !/(?:会话|对话|聊天)$/.test(topic[1])) return;
    if (dated && /^(?:会话|对话|聊天)$/.test(topic[1])) return {name:'/历史',period:dated[1] as HistoryPeriod};
    const arg=topicText(topic[1]);
    if (!arg || /[。！？，,;；!?]|怎么|如何|什么意思|是什么|是什么意思|(?:不要|别再|如果|实现|命令|指令|的结果|的代码|的内容|任务|工作|进度|计划|思路|方案|步骤|话题|部分|的问题)$/.test(arg)) return;
    return dated ? {name:'/切换',by:'topic',arg,period:dated[1] as HistoryPeriod} : {name:'/切换',by:'topic',arg};
  }
}

/** Match only a whole short utterance. A follow-up is kept verbatim and is
 * eligible for sending only after the exact destination has been committed. */
export function spoken(raw:string,choosing=false):Spoken|undefined {
  if (/^用副本继续[。！!]?$/u.test(raw.trim())) return {name:'/用副本继续'};
  if (!raw || /^[\/／]/.test(raw) || raw.length>8000) return;
  const sep=raw.search(/[，,。；;\n]/);
  const head=sep<0?raw:raw.slice(0,sep);
  if (head.length>144 || !head.trim()) return;
  const text=cleanControl(head);
  const after=sep<0?'':raw.slice(sep+1).trim();
  if (after && /^(?:你好|在吗|麻烦你|请问|请|可以吗)$/.test(head.trim())) {
    if (after.length<=144 && !/[，,；;\n]/.test(after)) return control(cleanControl(after),choosing);
    return;
  }
  const intent=control(text,choosing);
  if (!intent || !after) return intent;
  if (intent.name!=='/切换' || !intent.by) return;
  if (/^(?:取消切换|算了|不对|(?:还是|先|暂时)?(?:不要|不用|别|不)切换|还是不换了)/.test(after)) return {name:'/取消选择'};
  if (/^(?:是什么意思|这个功能|这个指令|这个命令|是指|是一个)/.test(after)) return;
  return {...intent,task:after};
}

const fold=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}+#]/gu,'');
const terms=new Intl.Segmenter('zh',{granularity:'word'});
const edits=/(?:润色|修订|修改|调整|优化|改写|编辑|完善|修正|更改)/g;
function variants(query:string) {
  const words=[...terms.segment(query)].filter(t=>t.isWordLike).map(t=>t.segment);
  const base=query.replace(edits,'').replace(/^(?:改|写|做|聊|弄|修)/,'');
  return {words,base};
}

/** Title first, then opening text and project. Weak hints may populate the
 * choice list but never decide a destination for the user. */
export function matchTopics(rows:ThreadInfo[],topic:string) {
  const key=fold(topic);
  if (!key) return {rows:[] as ThreadInfo[],unique:false};
  const {words,base}=variants(key);
  const scored=rows.map((row,pos)=>{
    const title=fold(row.title),preview=fold(row.preview||''),project=fold(row.project||'');
    const all=(field:string)=>words.length>=2 && words.every(w=>field.includes(w));
    const edit=base!==key && base.length>=2 && title.includes(base) && title.match(edits);
    const score=title===key?6:title.includes(key)?5:all(title)||edit?4:
      preview.includes(key)||all(preview)||project===key?3:
      project.includes(key)||base!==key&&base.length>=2&&(title.includes(base)||preview.includes(base))?1:0;
    return {row,pos,score};
  }).filter(r=>r.score>0).sort((a,b)=>b.score-a.score||b.row.updated-a.row.updated||a.pos-b.pos);
  const first=scored[0];
  const unique=!!first && first.score>=3 && (first.score===6 || key.length>=2) &&
    (scored.length===1 || first.score===6 && scored[1].score<6);
  return {rows:scored.map(r=>r.row),unique};
}
