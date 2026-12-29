'use strict';
const book = { loaded:false, rows:[], id:'', detail:null, listSeq:0, readSeq:0, expanded:true, favoriteRevision:0,
  messages:new Map(), error:'', loading:false, sending:false, listError:'' };
function clearBook(keepDrafts=false) {
  book.listSeq++; book.readSeq++;
  book.loaded = book.loading = false;
  book.rows = []; book.id=''; book.detail=null; book.error=''; book.listError='';
  if (!keepDrafts) book.messages.clear();
  resetLibraryFilters();
  $('items').replaceChildren(); $('turns').replaceChildren(); $('context').replaceChildren();
  $('heading').replaceChildren(); $('foot').replaceChildren();
}
const currentId = () => state.work?.selected?.id ?? '';
const rowFor = id => book.rows.find(t => t.id===id);
function resetLibraryFilters(){
  $('search').value='';$('filter').value='';$('when').value='';
  $('starred').setAttribute('aria-pressed','false');
}
function filterList() {
  const normalize=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/\s+/g,'');
  const words=$('search').value.trim().split(/\s+/).map(normalize).filter(Boolean);
  const dir = $('filter').value;
  const onlySaved=$('starred').getAttribute('aria-pressed')==='true';
  const now=new Date();
  const day=n=>new Date(now.getFullYear(),now.getMonth(),now.getDate()+n).getTime();
  const when=$('when').value;
  const begin={today:day(0),yesterday:day(-1),week:day(-((now.getDay()+6)%7)),seven:day(-6),month:day(-29)}[when]??0;
  const end=when==='yesterday'?day(0):Infinity;
  return book.rows.filter(t=>(!dir||t.cwd===dir) && (!onlySaved||t.favorite) && t.updated>=begin && t.updated<end &&
    words.every(word=>[t.title,t.project,t.preview].some(v=>normalize(v).includes(word))));
}
let refreshingTitles=false;
let checkingSelected=false;
async function checkSelectedUpdate() {
  const row=rowFor(book.id);
  if (checkingSelected || refreshingTitles || document.hidden || page!=='chats' || !row || !book.detail ||
      !state.work?.viaDesktop || state.work.desktopState!=='ready' || book.id!==currentId() ||
      state.work.busy || book.loading || $('modal').open || pendingUpdate()) return;
  checkingSelected=true;
  try {
    const updated=await rpc('selectedEdited',{id:row.id});
    if (row===rowFor(book.id) && row.id===currentId() && Number.isFinite(updated) && updated>row.updated) {
      // A change still goes through the normal account, project and ID checks.
      await refreshTitles();
    }
  } catch { /* Use the regular refresh on recovery. Never post a new message. */ }
  finally { checkingSelected=false; }
}
function pendingUpdate() {
  const displayed=book.detail?.item;
  const latest=rowFor(book.id);
  return displayed && latest && latest.id===displayed.id && latest.updated!==displayed.updated;
}
function readingHistory() {
  const turns=$('turns');
  return turns.scrollHeight-turns.scrollTop-turns.clientHeight>=40;
}
// Refresh the visible messages without replacing the editor, its draft, IME
// composition or selection. A reader browsing older turns chooses when to jump.
async function updateLatest(explicit=false) {
  const previous=book.detail;
  const seq=book.listSeq;
  if (!previous || book.loading || state.work?.busy || !pendingUpdate()) return;
  if (!explicit && readingHistory()) {
    if (!$('latestUpdate')) drawSummary();
    return;
  }
  const data=await rpc('detail',{id:book.id});
  if (page!=='chats' || seq!==book.listSeq || state.work?.busy || book.detail!==previous ||
      data.item?.id!==book.id || data.item.cwd!==rowFor(book.id)?.cwd) return;
  if (!explicit && readingHistory()) { drawSummary(); return; }
  book.detail=data;
  drawHeading();
  drawSummary();
  drawTurns();
  $('turns').scrollTop=$('turns').scrollHeight;
}
async function refreshTitles(refresh=true) {
  if ((refresh && document.hidden) || page!=='chats' || !book.loaded || book.loading || refreshingTitles ||
      state.work?.busy || !config.localHistory || !config.workEnabled || $('modal').open) return;
  refreshingTitles=true;
  const seq=book.listSeq;
  const revision=state.work?.favoriteRevision;
  try {
    const rows=await rpc('library',{refresh});
    if (book.listSeq!==seq || page!=='chats' || book.loading || state.work?.busy) return;
    book.favoriteRevision=revision;
    if (!refresh) {
      // QQ may completely cover the workbench. Apply just the star flags to
      // known rows without loading text, changing targets or replacing drafts.
      const saved=new Map(rows.map(row=>[row.id,row]));
      let changed=false;
      for (const row of book.rows) {
        const updated=saved.get(row.id);
        const enabled=updated?.cwd===row.cwd && !!updated?.favorite;
        if (!!row.favorite!==enabled) {row.favorite=enabled;changed=true;}
      }
      if (changed) {drawList();drawHeading();}
      return;
    }
    const before=rowFor(book.id);
    if (JSON.stringify(rows)===JSON.stringify(book.rows)) {
      await updateLatest();
      return;
    }
    book.rows=rows;
    updateFilter(rows);
    drawList();
    const after=rowFor(book.id);
    if (!book.id && currentId() && rowFor(currentId())) {
      await showThread(currentId(),false);
    } else if (before && !after) {
      // Keep a disappeared thread from turning a draft into an unintended new chat.
      book.detail=null;
      book.error='该会话已移出历史范围，原草稿仍保存在本窗口。请先切换会话。';
      drawConversation();
    } else if (after) {
      if (after.title!==before?.title || after.autoResume!==before?.autoResume || after.favorite!==before?.favorite) drawHeading();
      await updateLatest();
    }
  } catch { /* Display connection errors on explicit refresh without disturbing an in-progress draft. */ }
  finally { refreshingTitles=false; }
}
function updateFilter(rows) {
  const filter=$('filter');
  const old=filter.value;
  const projects=new Map();
  for (const row of rows) projects.set(row.cwd,row.project);
  const scoped=config.localHistory && config.workEnabled && config.historyScope==='projects';
  const scope=$('scopeHint');
  scope.hidden=!scoped;
  const names=(config.projects??[]).map(p=>p.name).join('、');
  scope.firstElementChild.textContent=scope.firstElementChild.title='仅显示已配置项目'+(names?' · '+names:'');
  filter.innerHTML='<option value="">'+(scoped?'已配置项目':'全部项目')+'</option>'+[...projects.entries()].map(([dir,name]) =>
    `<option value="${esc(dir)}" title="${esc(dir)}">${esc(name)}</option>`).join('');
  if (projects.has(old)) filter.value=old;
}
async function loadList(refresh = false, follow = false, silent = false) {
  const seq = ++book.listSeq;
  const revision=state.work?.favoriteRevision;
  const scroll = $('items').scrollTop;
  const enabled = config.localHistory && config.workEnabled && state.work;
  if (!silent && !book.loaded) {
    $('items').innerHTML = waiting('正在获取本机会话');
    $('turns').innerHTML = waiting('正在读取历史');
  }
  const b = document.querySelector('[data-action="refresh"] svg');
  b?.classList.add('spin');
  book.listError = '';
  try {
    const rows = enabled ? await rpc('library',{refresh}) : [];
    if (seq!==book.listSeq) return;
    book.loaded = true;
    book.favoriteRevision=revision;
    book.rows = rows;
    updateFilter(rows);
    let id = follow || !book.id || !rowFor(book.id) ? currentId() : book.id;
    if (id && !rowFor(id)) id = '';
    if (follow && currentId() && rowFor(currentId()) && !filterList().some(t => t.id===currentId())) {
      resetLibraryFilters();
    }
    if (id && state.work?.active && state.work?.selected?.id===id && book.id===id && book.detail) {
      drawList(); drawFoot();
    } else await showThread(id, false);
    if (!follow) $('items').scrollTop = scroll;
    else $('items').querySelector('.selected')?.scrollIntoView({block:'nearest'});
  } catch(e) {
    if(seq!==book.listSeq) return;
    book.listError = e.message;
    if (!book.loaded) {
      $('items').innerHTML = empty('无法读取历史',e.message,button('refresh','重试','refresh'));
      $('turns').innerHTML = empty('检查 Codex 连接','请在 Codex 设置中测试本机环境。',button('nav','打开设置','tune','','codex'));
    } else toast(e.message,true);
  } finally { if (seq===book.listSeq) b?.classList.remove('spin'); }
}
function drawList() {
  const root = $('items');
  const rows = filterList();
  $('count').textContent = rows.length;
  $('locate').disabled = !currentId();
  if (!rows.length) {
    const noSaved=$('starred').getAttribute('aria-pressed')==='true' && !book.rows.some(t=>t.favorite);
    root.innerHTML = book.rows.length ? empty(noSaved?'收藏夹还是空的':'没有匹配的会话',noSaved?'点击会话标题旁的星标，或在 QQ 里说“收藏当前会话”。':'换个关键词、项目或时间再试。',button('resetFilter','清除筛选','x','link'),'search')
      : !state.work && state.unavailableProjects?.length ? empty('项目目录不可用','重新选择目录并保存即可恢复。',button('nav','项目与权限','folder','','projects'))
      : !config.workEnabled || !config.localHistory ? empty('历史会话未开启','开启后可在 QQ 里说“查看历史会话”或“切换到第三个”。',button('nav','项目与权限','folder','','projects'))
      : empty('还没有会话','点击上方加号开始。');
    return;
  }
  const scroll = root.scrollTop;
  const now = new Date();
  const start = new Date(now.getFullYear(),now.getMonth(),now.getDate()).valueOf();
  let group='';
  root.innerHTML = rows.map(t => {
    const key = t.updated>=start ? '今天' : t.updated>=start-86400000 ? '昨天' : t.updated>=start-6*86400000 ? '近 7 天' : t.updated>=start-29*86400000 ? '近 30 天' : '更早';
    const header = group===key ? '' : `<div class="group">${key}</div>`;
    group=key;
    const current = currentId()===t.id;
    const busy = t.active || current && state.work?.active;
    return header+`<button data-action="thread" data-value="${esc(t.id)}" aria-pressed="${t.id===book.id}" class="thread ${t.id===book.id?'selected':''}" title="${esc(t.title)}&#10;${esc(t.cwd)}">
       <strong>${t.favorite?'<span class="savedStar" aria-label="已收藏">'+icon('star',14)+'</span>':''}${esc(t.title)}</strong><small>${icon('folder',13)}<span class="ellipsis">${esc(t.project)}</span>
       ${current?'<span class="current">'+icon('phone',12)+(state.work?.selected?.fork?'待分支':'QQ 当前')+'</span>':
        t.autoResume?'<span class="autoHint">桌面接续</span>':''}
       ${busy?'<span class="dot online"></span>':''}<span class="time">${esc(date(t.updated))}</span></small></button>`;
  }).join('');
  root.scrollTop = scroll;
}
async function showThread(id, reveal = true) {
  book.id=id;
  book.detail=null;
  book.error='';
  book.loading=!!id;
  const seq = ++book.readSeq;
  drawList();
  if (reveal) $('items').querySelector('.selected')?.scrollIntoView({block:'nearest'});
  drawConversation();
  if(!id) return;
  try {
    const data = await rpc('detail',{id});
    if (seq!==book.readSeq) return;
    book.detail=data;
  } catch(e) {
    if (seq!==book.readSeq) return;
    book.error=e.message;
  } finally {
    if (seq===book.readSeq) {
      book.loading=false;
      drawConversation();
    }
  }
}
function formatBody(raw) {
  // Treat every message as untrusted text. No HTML, remote images or executable links.
  return esc(raw).split(/```/g).map((s,i) => {
    if (i%2) return '<pre>'+s.replace(/^[a-z0-9_-]*\n/i,'')+'</pre>';
    return s.replace(/`([^`\n]+)`/g,'<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g,'<b>$1</b>');
  }).join('');
}
function drawSummary() {
  const data = book.detail;
  if (!data?.summary) { $('context').innerHTML='';return; }
  const content = data.summary.split('\n').map(line => {
    const [key,...words] = line.split('  ');
    return words.length ? `<div><b>${esc(key)}</b><span>${esc(words.join('  '))}</span></div>` : '<div>'+esc(line)+'</div>';
  }).join('');
  const update=pendingUpdate()?'<button id="latestUpdate" class="link" data-action="latest">会话已更新，查看最新</button>':'';
  $('context').innerHTML = `<div class="line"><button id="summaryButton" data-action="summary" aria-expanded="${book.expanded}">${icon('spark',17)} 会话摘要<div class="flex"></div>${icon(book.expanded?'up':'down',15)}</button>${update}</div>` +
    (book.expanded ? '<div class="outline">'+content+'</div>' : '');
}
function drawTurns() {
  const data = book.detail;
  const turns = $('turns');
  if (!data) return;
  const items = data.turns.slice().reverse().map((r,i) => {
    const time = r.at ? '<time>'+esc(date(r.at,true))+'</time>' : '';
    const mine = r.user ? `<article class="turn mine"><div class="meta">${time}<b>你</b></div><div class="bubble">${formatBody(r.user)}</div></article>` : '';
    const marker = ({failed:'上轮失败',interrupted:'已中止',inProgress:'正在处理'})[r.status];
    const answer = r.assistant || marker ? `<article class="turn"><div class="meta"><span class="avatar">${icon('terminal',18)}</span><b>Codex</b>
      ${marker?tag(marker,'gold'):''}<div class="flex"></div>${r.assistant ? smallButton('copyAnswer','复制回复','copy',String(data.turns.length-1-i)):''}</div>
      <div class="bubble">${formatBody(r.assistant)}</div></article>` : '';
    return mine+answer;
  }).join('');
  turns.innerHTML = (data.next ? '<div class="rowCenter">'+button('older','查看更早的消息','up','ghost')+'</div>':'') +
    (items || empty('还没有对话原文','暂时没有已保存的文字。'));
}
function drawHeading() {
  const item = rowFor(book.id);
  const current = currentId()===book.id;
  const creating = !item && !!state.work?.active;
  const preview = !current || state.work?.selected?.fork;
  const native = current && state.work?.viaDesktop;
  const mode = native ? '桌面端原权限' : preview && item?.autoResume ? '切换后用桌面权限' :
    item?.chatOnly ? '仅对话' : config.sandbox==='workspace-write'?'工作区可写':'只读';
  const badge = item && current ? tag(state.work?.selected?.fork?'待分支':'QQ 当前','ok','phone') : '';
  const push=state.push;
  const watched=item && current && !preview && push ? '<button class="link" data-action="nav" data-value="codex" title="'+esc(push.label)+'">'+
    ({ready:'推送中',error:'推送异常',paused:'推送已暂停',address:'待连接推送',offline:'推送离线',starting:'准备推送',selection:'推送待选'}[push.state]||'推送设置')+'</button>' : '';
  $('heading').innerHTML = `<div class="line"><div class="lead">
    <h2 title="${esc(item?.title)}">${esc(item?.title ?? (creating ? (state.work.selected?.title || '正在创建会话') : currentId()?'当前会话':'新建会话'))}</h2>
    <div class="sub"><span title="${esc(item?.cwd ?? state.work?.cwd)}">${icon('folder',14)}<span class="path ellipsis">${esc(item?.project ?? state.work?.project ?? '未设置')}</span></span>
    ${tag(item?mode:state.work?.mode||'未启用',native||preview && item?.autoResume?'gold':'gray')}${badge}${watched}</div></div>
    ${item ? smallButton('favorite',item.favorite?'取消收藏':'收藏这条会话','star',item.id,item.favorite?'savedStar':''):''}
    ${item && !preview && state.work?.desktopAvailable ? smallButton('desktopLink',native?'退出桌面接续':'通过 Codex 桌面端接续','terminal',item.id):''}
    ${item ? smallButton('branch','从此会话创建分支','branch',item.id):''}
    ${item && preview ? button('select','切换到 QQ','swap','primary',item.id,!!state.work?.busy):''}
    ${item?.chatOnly ? smallButton('addCurrent','将目录添加到项目','addFolder',item.id):''}</div>`;
}
function drawConversation() {
  const creating = !rowFor(book.id) && !!state.work?.active;
  drawHeading();
  drawSummary();
  if (book.loading) $('turns').innerHTML = waiting('正在读取会话');
  else if (book.error) $('turns').innerHTML = empty('读取会话失败',book.error,button('thread','重试','refresh','',book.id));
  else if (book.detail) drawTurns();
  else if (!state.work && state.unavailableProjects?.length) $('turns').innerHTML = empty('发送已暂停','请在「项目与权限」中重新选择项目目录。QQ 仍可单独连接和测试。',button('nav','打开项目设置','folder','primary','projects'));
  else if (!config.workEnabled || !config.localHistory) $('turns').innerHTML = empty('开启会话历史','在「项目与权限」中启用后，可以从列表中选择任意可见的本机会话。',button('nav','打开设置','folder','primary','projects'),'shield');
  else if (state.work?.needsProject) $('turns').innerHTML = empty('重新选择项目','原目录已变化，已暂停发送。请选择项目或从左侧切换会话。',button('chooseProject','选择项目','folder'));
  else if (creating) $('turns').innerHTML = waiting('正在处理第一条消息，保存后会自动显示会话');
  else if (currentId()) $('turns').innerHTML = empty('正在同步当前会话','如果长时间没有出现，请检查历史范围或归档状态。',button('refresh','刷新列表','refresh'));
  else $('turns').innerHTML = empty('开始新的对话','直接发送一条消息，也可以在左侧选中旧会话，切换到 QQ 后接着聊。',button('chooseProject','选择项目','folder'));
  drawFoot();
  const turns=$('turns');
  turns.scrollTop = turns.scrollHeight;
}

function updateClock() {
  document.querySelectorAll('[data-clock]').forEach(el=> { el.textContent=duration(Number(el.dataset.clock)); });
}
function draftKey() { return (state.work?.selected?.fork?'fork:':state.work?.viaDesktop?'desktop:':'')+(book.id || ('new:'+state.work?.cwd)); }
function drawFoot() {
  const foot = $('foot');
  const work = state.work;
  const active = work?.active;
  if (!work || work.needsProject || !config.localHistory || !config.workEnabled ||
      !active && (book.error || book.loading || currentId() && !rowFor(book.id))) { foot.innerHTML='';return; }
  if (active) {
    foot.innerHTML = `<div class="tray"><div class="line"><span class="spin">${icon('refresh',16)}</span><b>${esc(active.stage)}</b><span class="muted" data-clock="${active.started}">${duration(active.started)}</span><div class="flex"></div>
      ${button('nav','任务详情','','link','monitor')}${button('stop',work.viaDesktop?'停止等待':'停止','stop','danger')}</div><div class="sub">${esc(active.progress || '正在处理当前会话的任务')}</div></div>`;
  } else if (book.id!==currentId()) {
    foot.innerHTML = `<div class="tray line">${icon('phone',17)}<div class="flex"><b>正在预览</b><div class="sub">点击上方「切换到 QQ」，再发消息可继续这段对话。</div></div></div>`;
  } else {
    const isFork = !!work.selected?.fork;
    const key = draftKey();
    const msg = book.messages.get(key) || '';
    const label = work.viaDesktop ? '由 Codex 桌面端处理 · 使用原权限' : isFork ? '下条消息将在分支中发送' : work.selected ? '与 QQ 共用当前会话' : '新会话 · '+work.project;
    foot.innerHTML = `<div class="compose"><div id="qqTargetHint" class="sub" role="status" ${work.needsSelection?'':'hidden'}>QQ 待选择。请在私聊中重新选择，或说“留在当前会话”。</div><textarea id="input" maxlength="8000" aria-label="发给 Codex" placeholder="${isFork?'从这里开启分支…':'发消息给 Codex…'}" autocomplete="off"></textarea>
      <div class="line">${icon('terminal',16)}<span class="ellipsis">${esc(label)}</span><div class="flex"></div><span class="shortcut">Shift + Enter 换行</span><button class="iconButton primary" data-action="send" title="发送给 Codex" aria-label="发送给 Codex" disabled>${icon('arrow',19)}</button></div></div>`;
    const input = $('input');
    input.value=msg;
    const syncInput = () => {
      if (input.value) book.messages.set(key,input.value); else book.messages.delete(key);
      foot.querySelector('button').disabled=!input.value.trim() || book.sending;
    };
    input.oninput=syncInput;
    syncInput();
  }
}
async function chooseThread(id,fork=false) {
  if (fork && !(await modal('从这里分支','下一条消息会创建独立会话，原记录保留。QQ 和本机将一起切换。','选择分支起点','取消'))) return;
  const result = await rpc('select',{id,fork,cwd:rowFor(id)?.cwd});
  await sync();
  state=await rpc('state');
  book.id=id;
  book.expanded=true;
  drawList();drawConversation();
  toast(result.split('\n')[0]);
  $('input')?.focus();
}
async function workAction(name,text='') {
  const result = await rpc('action',{name,text});
  await sync();
  return result;
}
async function chooseProject() {
  const projects=config.projects.filter(p=>!state.unavailableProjects?.includes(p.name));
  if (!projects.length) return go('projects');
  const names = projects.map(x=>`<option value="${esc(x.name)}" ${state.work?.project===x.name?'selected':''}>${esc(x.name)} · ${esc(x.path)}</option>`).join('');
  if (await modal('切换工作项目','切换到选定项目最近使用的 QQ 会话。','切换','取消',false,
    '<div class="field"><select id="projectPick" aria-label="选择项目">'+names+'</select></div>')) {
    const result = await workAction('/项目',$('projectPick').value);
    toast(result.split('\n')[0]);
    if (page==='chats') await loadList(true,true);
  }
}
async function stopTask() {
  if (state.work?.viaDesktop) {
    if (await modal('停止等待','工作台会停止等待答复。任务可能仍在运行，请在 Codex 桌面端停止任务。','停止等待','取消',true)) toast(await workAction('/停止'));
    return;
  }
  if (await modal('停止任务','会同时清空排队任务。已经完成的文件变更不会自动撤销。','停止任务','取消',true)) toast(await workAction('/停止'));
}
const sessionActions = {
  latest:()=>updateLatest(true),
  refresh:()=>loadList(true),thread:id=>showThread(id),summary:()=>{ book.expanded=!book.expanded; drawSummary(); },
  resetFilter:()=>{ resetLibraryFilters(); drawList(); },
  starred:()=>{
    const button=$('starred');
    button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'));
    drawList();
  },
  favorite:async id=>{
    const item=rowFor(id);
    if (!item || item.id!==book.id) return;
    const enabled=!item.favorite;
    const answer=await rpc('favorite',{id,cwd:item.cwd,confirm:enabled});
    const latest=rowFor(id);
    if (!latest || latest.cwd!==item.cwd) return;
    latest.favorite=enabled;
    drawList();drawHeading();toast(answer);
  },
  current: async()=>{
    sessionActions.resetFilter();
    if(!rowFor(currentId())) await loadList(true,true);
    else await showThread(currentId());
  },
  older:async(_,target)=>{
    const data=book.detail;
    if (!data?.next) return;
    target.textContent='正在读取…';
    try {
      const next=await rpc('detail',{id:book.id,cursor:data.next});
      if (data!==book.detail) return;
      const turns=$('turns');
      const offset=turns.scrollHeight-turns.scrollTop;
      data.turns.push(...next.turns);
      data.next=next.next;
      drawTurns();
      turns.scrollTop=turns.scrollHeight-offset;
    } finally { target.textContent='查看更早的消息'; }
  },
  copyAnswer:async index=>{
    const text = book.detail?.turns[Number(index)]?.assistant;
    if (!text) return;
    await navigator.clipboard.writeText(text);
    toast('回复已复制');
  },
  select:id=>chooseThread(id),
  desktopLink:async id=>{
    const target=state.work;
    if(!target?.selected || target.busy || (id && target.selected.id!==id)) return toast('请先选择一条空闲的原会话。',true);
    const enable=!target.viaDesktop;
    if(enable && !target.autoDesktop && !await modal('通过桌面端接续','「'+(target.selected.title||'当前会话')+'」后续消息将由 Codex 桌面端处理，使用原会话权限和工具，可能读写文件。','接续此会话','取消')) return;
    const answer=await rpc('desktopLink',{id:target.selected.id,cwd:target.cwd,viaDesktop:enable,confirm:enable});
    await sync();
    if(page==='codex')drawPage();
    toast(answer);
  },
  branch:id=>chooseThread(id,true),
  addCurrent:id=>{
    const item=rowFor(id);
    if(!item?.cwd) return;
    if (draft.projects.some(p=>p.path===item.cwd)) return go('projects');
    draft.projects.push({name:item.project.replace(/[^\p{L}\d_.-]/gu,'-').slice(0,24),path:item.cwd});
    go('projects');
    markDirty();
    toast('已填入项目目录，检查名称和权限后保存即可。');
  },
  new:async()=>{
    if (!state.work) return go('projects');
    if (state.work.needsProject) return chooseProject();
    if(state.work.busy) return toast('请等当前任务结束后再新建。',true);
    const answer=await workAction('/新建');
    state=await rpc('state');
    if(page!=='chats') go('chats');
    await showThread('');
    toast(answer);
    $('input')?.focus();
  },
  chooseProject,stop:stopTask,
  send:async()=>{
    if (book.sending || !$('input') || book.id!==currentId()) return;
    const input=$('input'), text=input.value.trim(), key=draftKey();
    if (!text) return;
    book.sending=true;
    input.disabled=true;
    try {
      await rpc('task',{text,id:book.id,cwd:state.work?.cwd,fork:!!state.work?.selected?.fork,viaDesktop:!!state.work?.viaDesktop});
      book.messages.delete(key);
      input.value='';
      await sync();
    } finally { book.sending=false; input.disabled=false; }
  },
};
document.getElementById('search').addEventListener('input',()=>{ drawList(); $('items').scrollTop=0; });
document.getElementById('filter').addEventListener('change',()=>{ drawList(); $('items').scrollTop=0; });
document.getElementById('when').addEventListener('change',()=>{ drawList(); $('items').scrollTop=0; });
