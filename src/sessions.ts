import { PublicError, clean, type Conversation, type Engine, type Settings, type ThreadInfo } from './core.ts';
import { detailPages, listSize, listText, outline, threadProject } from './history.ts';
import { samePath } from './rpc.ts';
import { matchTopics, type Spoken, type HistoryPeriod } from './private-language.ts';

const lifetime = 15 * 60_000;
type Index = { at: number; items: ThreadInfo[]; page: number; query: string; heading?:string; shown:Set<number> };
type Reading = { at: number; item: ThreadInfo; n?: number; data: Conversation; page: number; before: (string | undefined)[] };
type Actions = {
  favorites: () => ReadonlySet<string>;
  setFavorite: (id:string, enabled:boolean) => void;
  previous: () => {id:string;cwd:string}|undefined;
  cwd: () => string;
  current: () => string | undefined;
  desktop: () => boolean;
  identify: (item: ThreadInfo) => void;
  choose: (id: string, fork: boolean, expectedCwd?: string, spoken?:Spoken) => Promise<string>;
  running: () => { id: string; started: number } | undefined;
};
export const browseCommands = new Set([
  '/历史', '/会话', '/历史会话', '/会话列表', '/sessions', '/搜索', '/查找',
  '/详情', '/查看', '/回看', '/上下文', '/摘要', '/切换', '/接续', '/分支',
  '/下一页', '/上一页', '/更早', '/返回', '/当前会话', '/最近',
  '/收藏', '/取消收藏', '/收藏夹',
]);

// Use local calendar boundaries, including across DST transitions.
export function withinPeriod(stamp:number,period:HistoryPeriod,now=new Date()) {
  const day=(offset:number)=>new Date(now.getFullYear(),now.getMonth(),now.getDate()+offset).getTime();
  const from=period==='今天'?0:period==='昨天'?-1:period==='前天'?-2:period==='本周'?-(now.getDay()+6)%7:-6;
  return stamp>=day(from) && stamp<day(period==='本周'||period==='最近7天'?1:from+1);
}

function filtered(rows:ThreadInfo[],spoken?:Spoken) {
  const today=new Date();
  return rows.filter(row=>(!spoken?.favorites || row.favorite) &&
    (!spoken?.period || withinPeriod(row.updated,spoken.period,today)) &&
    (!spoken?.project || threadProject(row).normalize('NFKC').replace(/\s+/g,'').toLowerCase()===spoken.project.toLowerCase()));
}

/** The desktop browser never replaces the numbered snapshot in the owner's QQ chat. */
export class Sessions {
  private settings: Settings;
  private engine: Engine;
  private actions: Actions;
  private index?: Index;
  private reading?: Reading;
  private browsing = false;
  private pickUntil = 0;
  private friendly = false;

  constructor(s: Settings, engine: Engine, actions: Actions) {
    this.settings = s;
    this.engine = engine;
    this.actions = actions;
  }
  clear() { this.index = undefined; this.endPreview(); }
  endPreview() { this.reading=undefined; this.dismissPick(); }
  get choosing() { return !!this.index && Date.now()<this.pickUntil && Date.now()-this.index.at<=lifetime; }
  get expiredPick() { return this.pickUntil>0 && !this.choosing; }
  dismissPick() { this.pickUntil=0; }
  private redact(text: string) { return clean(text, [this.settings.secret]); }
  check() {
    if (!this.settings.localHistory) throw new PublicError('本机尚未允许查看历史会话。请在电脑的「项目与权限」中开启会话历史。');
  }
  async catalog(refresh = false, onlyId?: string) {
    this.check();
    const cwd = this.actions.cwd();
    const rows = this.engine.library ? await this.engine.library(cwd, refresh, onlyId) : await this.engine.list(cwd);
    const threads: ThreadInfo[] = [];
    const running = this.actions.running();
    const favorites = this.actions.favorites();
    for (const row of rows) {
      if (onlyId && row.id !== onlyId) continue;
      const dir = row.cwd || cwd;
      const name = Object.keys(this.settings.projects).find(key => samePath(this.settings.projects[key], dir));
      if (!name && this.settings.historyScope === 'projects') continue;
      threads.push({ ...row, active: row.active || row.id === running?.id, favorite:favorites.has(row.id),
        autoResume: !!row.desktopSource && this.settings.autoDesktop && !!this.engine.desktop?.available,
        title: this.redact(row.title), cwd: dir, project: name ?? threadProject(row),
        preview: row.preview ? this.redact(row.preview) : undefined, chatOnly: !name });
    }
    const current = this.actions.current();
    const active = current && threads.find(t => t.id === current);
    if (active) this.actions.identify(active);
    return threads;
  }
  async find(id: string, refresh = false, expectedCwd?: string): Promise<ThreadInfo> {
    const row = (await this.catalog(refresh,id)).find(it => it.id === id);
    if (!row) throw new PublicError('会话已移出当前范围或已归档。发 /历史 重新查看。');
    if (expectedCwd && !samePath(expectedCwd, row.cwd!)) throw new PublicError('会话所在目录已改变。发 /历史 重新查看。');
    return row;
  }
  async favorite(id:string,enabled:boolean,expectedCwd?:string) {
    const item=await this.find(id,true,expectedCwd);
    this.actions.setFavorite(item.id,enabled);
    return (enabled?'已收藏「':'已取消收藏「')+item.title+'」'+(enabled?'。说“查看收藏”可以找到它。':'。');
  }
  async content(item: ThreadInfo, cursor?: string): Promise<Conversation> {
    this.check();
    const cwd = item.cwd || this.actions.cwd();
    if (!this.engine.detail) {
      const answer = this.redact(await this.engine.peek(cwd, item.id));
      return { turns: [{ user: '', assistant: answer, at: item.updated, status: 'completed' }], active: item.active };
    }
    const data = await this.engine.detail(cwd, item.id, cursor);
    const running = this.actions.running();
    const local = running?.id === item.id;
    const turns = data.turns.map(t => ({ ...t, user: this.redact(t.user), assistant: this.redact(t.assistant) }));
    // The history reader and the worker use separate Codex processes. A saved
    // partial turn can look interrupted until the worker writes its final reply.
    const latest = turns[0];
    if (!cursor && local && latest?.status === 'interrupted' && !latest.assistant &&
        latest.at >= Math.floor(running.started / 1000) * 1000) latest.status = 'inProgress';
    return { ...data, active: local || data.active, turns };
  }
  async read(id: string, cursor?: string) {
    const item = await this.find(id);
    const data = await this.content(item, cursor);
    return { item, ...data, summary: cursor ? undefined : outline(item, data) };
  }
  private async target(arg: string): Promise<{ item: ThreadInfo; n?: number }> {
    if (!arg) {
      const id = this.actions.current();
      if (!id) throw new PublicError('还没有选中会话。发 /历史，按列表序号发送 /切换 1。');
      return { item: await this.find(id) };
    }
    const index = this.index;
    if (/^#?\d+$/.test(arg)) {
      const n = Number(arg.replace(/^#/, ''));
      if (!index || Date.now() - index.at > lifetime || !index.items[n - 1] || !index.shown.has(n)) {
        throw new PublicError('请先发 /历史 或 /搜索 关键词，再于 15 分钟内使用列表中的序号。');
      }
      return { item: index.items[n - 1], n };
    }
    const keyword = arg.toLowerCase();
    const all = await this.catalog();
    const match = all.filter(t => t.title.toLowerCase() === keyword);
    const hits = match.length ? match : all.filter(t => t.title.toLowerCase().includes(keyword) || t.preview?.toLowerCase().includes(keyword));
    if (hits.length !== 1) throw new PublicError((hits.length ? '有多个同名或相似会话。' : '没有匹配的会话。') + '请发 /搜索 关键词 后按序号选择。');
    return { item: hits[0] };
  }
  private async list(page: number, justLoaded = false) {
    const index = this.index;
    if (!index || Date.now() - index.at > lifetime) return this.friendly?'还没有可用的列表。说“查看历史会话”就能重新选择。':'序号已过期。请发 /历史 刷新列表。';
    this.reading = undefined;
    const validPage=page>=1 && page<=Math.ceil(index.items.length/listSize);
    const render=(rows:(ThreadInfo|undefined)[])=>{
      if (validPage) {
        index.page=page;
        const offset=(page-1)*listSize;
        // Keep previously displayed numbers tied to the original ID and cwd.
        // find() can then report a move or archive without reading its text.
        for (let i=offset;i<offset+listSize;i++) if (rows[i]) index.shown.add(i+1);
        this.pickUntil=Date.now()+120_000;
      }
      const list=listText(rows, page, this.actions.current(), index.query, this.actions.desktop(), this.friendly, index.heading);
      if (this.settings.historyScope!=='projects' || page!==1 || index.query || index.heading) return list;
      const names=Object.keys(this.settings.projects);
      const scope=names.length===1?'仅显示已配置项目「'+names[0]+'」':'仅显示已配置的 '+names.length+' 个项目';
      return list+'\n'+scope+'。可在工作台「项目与权限」调整。';
    };
    if (justLoaded) return render(index.items);
    // Keep the original numbering but refresh timestamps, titles and availability.
    // A new, moved or archived thread must never inherit a previously shown number.
    const live = new Map((await this.catalog(true)).map(row => [row.id, row]));
    if (index !== this.index) return '列表已变更。请发 /历史 刷新。';
    const rows = index.items.map(old => {
      const row = live.get(old.id);
      return row && samePath(old.cwd!, row.cwd!) ? row : undefined;
    });
    return render(rows);
  }
  private pages(v: Reading) {
    return detailPages(v.item, v.data, v.n, v.before.length > 1, this.actions.current() === v.item.id, this.actions.desktop(),this.friendly);
  }
  private async details(item: ThreadInfo, n?: number, page = 1, before: (string | undefined)[] = [undefined]) {
    const data = await this.content(item, before.at(-1));
    const v: Reading = { item, n, data, page: 1, before, at: Date.now() };
    const pages = this.pages(v);
    const position = page === -1 ? pages.length : page;
    v.page = Math.max(1, Math.min(pages.length, position));
    this.reading = v;
    if (n) this.pickUntil=Date.now()+120_000;
    return pages[position - 1] || '本段共 ' + pages.length + ' 页。发 /详情 ' + (n ?? '') + ' 重新查看。';
  }
  async command(name: string, arg: string,  spoken?:Spoken) {
    this.check();
    if (this.browsing) return '正在读取上一条会话请求，请稍后再试。';
    this.browsing = true;
    this.friendly=!!spoken;
    try { return this.redact(await this.navigate(name, arg, spoken)); }
    finally { this.browsing = this.friendly = false; }
  }
  private async navigate(name: string, arg: string, spoken?:Spoken): Promise<string> {
    if (name==='/收藏夹') {name='/历史';spoken={name:'/历史',favorites:true};}
    if (['/历史', '/会话', '/历史会话', '/会话列表', '/sessions', '/搜索', '/查找', '/最近'].includes(name)) {
      const search = name === '/搜索' || name === '/查找';
      if (search && !arg) return '用法  /搜索 标题、开场提问中的关键词或项目名';
      const isPage = !search && /^\d+$/.test(arg);
      const page = isPage ? Number(arg) : 1;
      const query = isPage ? '' : arg;
      if (isPage && this.index && !this.index.query && Date.now() - this.index.at <= lifetime) return this.list(page);
      const key = query.toLowerCase();
      const rows=filtered(await this.catalog(true),spoken);
      const items = spoken && key ? matchTopics(rows,query).rows : rows.filter(t =>
        !key || [t.title, threadProject(t), t.preview].some(v => v?.toLowerCase().includes(key)));
      const label=[spoken?.favorites?'收藏':spoken?.period,spoken?.project,query].filter(Boolean).join(' · ');
      const heading=spoken?.favorites?'我的收藏':spoken?.period && !query?spoken.period+'的会话':undefined;
      this.index = { items, at: Date.now(), page: 1, query:label, heading, shown:new Set() };
      if (spoken?.favorites && !items.length) {
        this.endPreview();
        return '收藏夹里还没有可用会话。切换后说“收藏当前会话”，或打开历史列表说“收藏第三个”。';
      }
      if (!items.length && (spoken?.period || spoken?.project)) {
        this.endPreview();
        return '没找到「'+label+'」的会话。可以说“查看历史会话”。';
      }
      return this.list(page, true);
    }
    if (name === '/返回') return this.list(this.index?.page ?? 1);
    if (name === '/上一页' || name === '/下一页' || name === '/更早') {
      const v = this.reading;
      const delta = name === '/上一页' ? -1 : 1;
      if (!v) return name === '/更早' ? (spoken?'先说“查看详情”，就能翻看更早的消息。':'请先发 /详情 查看对话。') : this.list((this.index?.page ?? 1) + delta);
      if (Date.now() - v.at > lifetime || (v.n && (!this.index || Date.now() - this.index.at > lifetime))) {
        return spoken?'之前的预览已过期，请说“查看历史会话”重新选择。':'对话预览已过期，请发 /历史 刷新。';
      }
      const page = v.page + delta;
      v.item = await this.find(v.item.id, true, v.item.cwd);
      const pages = this.pages(v);
      if (name === '/更早' || page > pages.length) {
        if (!v.data.next) return spoken?'已经是最早的记录了。可以说“返回列表”。':'已经是最早的记录了。发 /返回 查看列表。';
        return this.details(v.item, v.n, 1, [...v.before, v.data.next]);
      }
      if (page < 1) return v.before.length > 1 ? this.details(v.item, v.n, -1, v.before.slice(0, -1)) : this.list(this.index?.page ?? 1);
      v.page = page;
      return pages[page - 1];
    }
    const match = !spoken && /^(#?\d+)\s+(\d+)$/.exec(arg);
    const found=spoken ? await this.spokenTarget(spoken) : await this.target(match?match[1]:arg);
    if (typeof found==='string') return found;
    const {item:target,n}=found;
    if (name==='/收藏' || name==='/取消收藏') return this.favorite(target.id,name==='/收藏',target.cwd);
    if (name === '/切换' || name === '/接续' || name === '/分支') {
      const result = await this.actions.choose(target.id, name === '/分支', target.cwd,spoken);
      this.reading = undefined;
      return result;
    }
    const item = n ? await this.find(target.id, true, target.cwd) : target;
    if (name === '/回看' && !this.engine.detail) return this.engine.peek(item.cwd!, item.id);
    if (name === '/详情' || name === '/查看') return this.details(item, n, match ? Number(match[2]) : 1);
    const data = await this.content(item);
    const current = this.actions.current() === item.id;
    const mode = current ? (this.actions.desktop() ? ' · 桌面端原权限' : '') :
      ' · 仅预览，未切换' + (item.autoResume?' · 切换后用桌面权限':'');
    const summary='「' + item.title + '」 · ' + threadProject(item) + mode + '\n' + outline(item, data);
    if (spoken) {
      if (n) {
        this.reading={item,n,data,page:1,before:[undefined],at:Date.now()};
        this.pickUntil=Date.now()+120_000;
      } else this.endPreview();
      return summary + (current?'\n想看原文就说“查看详情”。':n?'\n说“接着这条聊”可继续。':'');
    }
    return summary
      + (current ? '\n/详情 查看原文 · /历史 选择会话' : n ? '\n/详情 ' + n + ' 查看原文 · /切换 ' + n + ' 接着聊' : '\n/历史 选择会话');
  }

  private async spokenTarget(intent:Spoken):Promise<{item:ThreadInfo;n?:number}|string> {
    const index=this.index;
    const expired=!index || Date.now()-index.at>lifetime;
    if (intent.by==='topic') {
      const query=[intent.period,intent.arg].filter(Boolean).join(' · ');
      const matches=matchTopics(filtered(await this.catalog(true),intent),intent.arg!);
      if (matches.unique) return {item:matches.rows[0]};
      // Retain only the new numbered choices. No pending work is dispatched
      // when a name is ambiguous, even if text followed the topic.
      this.index={at:Date.now(),items:matches.rows,page:1,query,shown:new Set()};
      this.reading=undefined;
      const hint=matches.rows.length>1?'找到了几条相关会话，你想继续哪条？':
        matches.rows.length?'这条可能相关，请选一下。':'没有切换会话。';
      return hint+(intent.task?' 附带的任务未发送，请选好后再发。':'')+'\n'+await this.list(1,true)+'\n想继续原来的对话就说“留在当前会话”。';
    }
    if (intent.by==='original') {
      const id=this.actions.current();
      if (!id) return '还没选中会话。请说“查看历史会话”选择原会话。';
      const here=await this.find(id,true,this.actions.cwd());
      if (here.forkedFromId===null) return {item:here};
      if (!here.forkedFromId || here.forkedFromId===here.id) {
        return '无法核对当前会话的来源，未切换。请说“查看历史会话”核对。';
      }
      return {item:await this.find(here.forkedFromId,true,here.cwd)};
    }
    if (intent.by==='previous') {
      const last=this.actions.previous();
      if (!last || last.id===this.actions.current()) return '还没有可切回的上一个会话。说“查看历史会话”选一条。';
      return {item:await this.find(last.id,true,last.cwd)};
    }
    if (intent.by==='preview') {
      const v=this.reading;
      if (!v?.n || expired || index.items[v.n-1]?.id!==v.item.id || Date.now()-v.at>lifetime) {
        return '没有可接续的预览。说“查看历史会话”重新选择。';
      }
      return {item:v.item,n:v.n};
    }
    if (intent.by==='number' || intent.by==='position') {
      if (expired || !index.items.length) return '还没有有效的会话列表。先说“查看历史会话”，再告诉我选第几个。';
      const offset=(index.page-1)*listSize;
      const pos=Number(intent.arg);
      const n=intent.by==='position' && pos<=listSize ? offset+pos : pos;
      if (pos<1 || n<=offset || n>offset+listSize || !index.items[n-1] || !index.shown.has(n)) {
        this.pickUntil=Date.now()+120_000;
        return '这一页没有这个选项，请按刚才显示的编号选择。也可以说“返回列表”。';
      }
      return {item:index.items[n-1],n};
    }
    const current=this.actions.current();
    if (current) return {item:await this.find(current,true)};
    if (intent.by==='last') {
      const rows=await this.catalog(true);
      if (rows.length) return {item:rows[0]};
    }
    return '还没选中会话。说“查看历史会话”选一条，或直接发消息开始。';
  }
}
