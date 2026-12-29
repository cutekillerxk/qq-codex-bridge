'use strict';
const $ = id => document.getElementById(id);
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
const button = (action, label, shape = '', cls = '', value = '', disabled = false) =>
  `<button data-action="${esc(action)}" data-value="${esc(value)}" class="${cls}" ${disabled?'disabled':''}>${shape ? icon(shape,16):''}${esc(label)}</button>`;
const smallButton = (action, label, shape, value = '', cls = '') =>
  `<button data-action="${esc(action)}" data-value="${esc(value)}" class="iconButton ${cls}" title="${esc(label)}" aria-label="${esc(label)}">${icon(shape,17)}</button>`;
const tag = (label, cls='', shape='') => `<span class="tag ${cls}">${shape ? icon(shape,13):''}${esc(label)}</span>`;
const empty = (title, text='', action='', shape='chat') =>
  `<div class="empty">${icon(shape,33)}<h2>${esc(title)}</h2>${text ? '<p>'+esc(text)+'</p>' : ''}${action}</div>`;
const waiting = text => `<div class="empty"><span class="spin">${icon('refresh',21)}</span>${esc(text)}</div>`;
function dayKey(ms) { return new Date(ms).toLocaleDateString('sv-SE'); }
function date(ms, long=false) {
  if (!ms) return '—';
  const time = new Date(ms);
  const hm = time.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
  if (long) return dayKey(ms) + ' ' + hm;
  if (dayKey(ms) === dayKey(Date.now())) return hm;
  return (time.getFullYear() === new Date().getFullYear() ? '' : time.getFullYear()+'/') + (time.getMonth()+1) + '/' + time.getDate();
}
function duration(ms) {
  const n = Math.max(0,Math.floor((Date.now()-ms)/1000));
  return n<60 ? n+' 秒' : n<3600 ? Math.floor(n/60)+' 分 '+n%60+' 秒' : Math.floor(n/3600)+' 小时 '+Math.floor(n/60)%60+' 分';
}

const webview = window.chrome?.webview;
const inflight = new Map();
let sequence = 0;
function rpc(method, params = {}) {
  return new Promise((resolve,reject) => {
    if (!webview) return reject(new Error('请双击 QQ Codex.exe 打开应用。'));
    const id = ++sequence;
    const timer = setTimeout(() => {
      inflight.delete(id);
      reject(new Error('等待本机服务超时，请先确认当前状态。'));
    }, ['folder','binary'].includes(method) ? 600000 : 90000);
    inflight.set(id,{ resolve,reject,timer });
    webview.postMessage({id,method,params});
  });
}
function host() {
  webview?.postMessage({ id:0, method:'host', params:{tray:state.tray!==false,busy:!!state.busy,dirty,
    desktopTask:!!state.work?.active && !!state.work.viaDesktop,online:state.status==='online'} });
}
let syncPending=false;
webview?.addEventListener('message', event => {
  const d = event.data;
  if (d.event === 'change') {
    // The backend coalesces notifications. A second timer in a covered
    // WebView may be throttled. Do not drop the last change during an RPC.
    if (syncing) syncPending=true;
    else void sync();
    return;
  }
  if (d.event === 'nativeError') return toast('系统操作未完成，请重试。',true);
  const call = inflight.get(d.id);
  if (!call) return;
  inflight.delete(d.id);
  clearTimeout(call.timer);
  if (d.ok) call.resolve(d.result);
  else call.reject(new Error(d.error || '本机操作未完成。'));
});
let toastTimer;
function toast(text, bad=false) {
  clearTimeout(toastTimer);
  $('toast').className = bad ? 'bad' : '';
  $('toast').innerHTML = (bad ? icon('warning') : icon('check')) + '<span>'+esc(text)+'</span>'+smallButton('dismiss','关闭','x');
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; },bad?8500:4000);
}
function modal(title, text, ok='知道了', cancel='', danger=false, form='') {
  const dialog = $('modal');
  $('modalBody').innerHTML = `<h2>${esc(title)}</h2><div class="bodyText">${esc(text)}</div>${form}
    <div class="actionRow">${cancel ? button('cancelDialog',cancel):''}${button('okDialog',ok,'','primary'+(danger?' danger':''))}</div>`;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise(resolve => {
    dialog.onclose = () => resolve(dialog.returnValue === 'ok');
  });
}
const navs = {
  chats:['会话','chat','工作台'], monitor:['任务与状态','gauge'],
  qq:['QQ 机器人','robot','配置'], projects:['项目与权限','folder'], codex:['Codex','terminal'],
  logs:['运行记录','log','更多'], help:['使用指南','help'],
};
const labels = { offline:'未连接', connecting:'连接中', online:'已连接',reconnecting:'正在重连',error:'连接异常' };
let info, config, draft, state={}, dirty=false, page='', syncing=false, ready=false;
function applyInfo(data) {
  info = data;
  config = data.draft;
  draft = structuredClone(config);
  dirty = false;
  state = data.state;
  host();
}
function nav() {
  $('nav').innerHTML = Object.entries(navs).map(([key,[title,shape,group]]) =>
    (group ? '<div class="navLabel">'+group+'</div>':'') +
    `<button class="nav ${page===key?'active':''}" data-action="nav" data-value="${key}" title="${title}" aria-label="${title}" ${page===key?'aria-current="page"':''}>${icon(shape,19)}<span>${title}</span>${key==='monitor'&&state.work?.active?'<i class="dot online"></i>':''}</button>`
  ).join('');
}
function net() {
  const label = labels[state.status] ?? '未连接';
  const connected = state.connected && state.status!=='error';
  const ds=state.work?.desktopState;
  const showDesktop=state.work?.autoDesktop || state.work?.viaDesktop || ds==='ready';
  $('net').innerHTML = `<div class="line"><i class="dot ${esc(state.status)}"></i><span class="label">QQ ${label}</span>
    ${smallButton('toggle',connected?'断开 QQ 连接':'连接 QQ','power','',''+(connected?'good':''))}</div>
    ${showDesktop ? `<button class="line deskState" data-action="nav" data-value="codex" title="查看 Codex 桌面连接">
      <i class="dot ${ds==='ready'?'online':ds==='connecting'?'connecting':ds==='error'?'error':''}"></i>
      <span class="label">Codex ${{ready:'已连接',connecting:'连接中',error:'连接异常'}[ds]||'待连接'}</span></button>`:''}
    <small>${state.bound?'已绑定主人':'待绑定'} · v${esc(state.version)}</small>`;
}
function go(next) {
  if (!navs[next]) return;
  $('toast').hidden = true;
  page = next;
  const chats = page === 'chats';
  $('inbox').hidden = !chats;
  $('page').hidden = chats;
  $('loading').hidden = true;
  nav(); net();
  if (chats) {
    if (!book.loaded) loadList();
    else { drawList(); drawConversation(); void refreshTitles(); }
  } else {
    $('scroll').scrollTop = 0;
    drawPage();
  }
}
async function sync() {
  if (syncing || !ready) return;
  syncing = true;
  try {
    const old = state;
    state = await rpc('state');
    host();
    if (state.status!==old.status || state.bound!==old.bound || state.connected!==old.connected ||
        state.work?.desktopState!==old.work?.desktopState || state.work?.viaDesktop!==old.work?.viaDesktop) net();
    if (!!old.work?.active !== !!state.work?.active) nav();
    const changed = old.work?.selected?.id !== state.work?.selected?.id || old.work?.selected?.fork !== state.work?.selected?.fork ||
      state.work?.cwd !== old.work?.cwd || state.work?.viaDesktop !== old.work?.viaDesktop ||
      state.work?.needsProject !== old.work?.needsProject;
    const latest=state.work?.recent?.[0];
    const previous=old.work?.recent?.[0];
    const finished = !state.work?.active && (old.work?.active || previous?.state!==latest?.state || previous?.id!==latest?.id);
    if (finished && !changed && ['failed','interrupted'].includes(latest?.status)) {
      toast('任务 #'+latest.id+' 未完成。打开「任务与状态 → 结果」查看原因。',true);
    }
    if (page==='chats') {
      if (changed || finished) {
        const follow = !book.id || book.id===old.work?.selected?.id;
        await loadList(true,follow, true);
      } else if (JSON.stringify(old.work?.active)!==JSON.stringify(state.work?.active)) {
        if (!book.id && !old.work?.active && state.work?.active) drawConversation();
        else drawFoot();
      }
      else updateClock();
      if (state.push?.state!==old.push?.state || state.push?.label!==old.push?.label) drawHeading();
      if ($('qqTargetHint')) $('qqTargetHint').hidden=!state.work?.needsSelection;
      // A QQ favorite change does not change the target or produce a job. Refresh
      // from the local catalog without replacing the editor or requesting details.
      if (book.favoriteRevision!==state.work?.favoriteRevision) await refreshTitles(false);
    } else {
      if (changed || finished) book.loaded = false;
      updatePage(old);
    }
  } catch (e) { toast(e.message,true); }
  finally {
    syncing=false;
    if (syncPending) { syncPending=false;void sync(); }
  }
}
async function connect() {
  if (!config.appId || !config.hasSecret || state.invalid) {
    if (page!=='qq') go('qq');
    if (validateQQ(true)) toast('请在右上角点「保存更改」后再连接。');
    return;
  }
  if (dirty) { toast('请先保存或撤销修改。',true); return; }
  const method = state.connected && state.status!=='error' ? 'disconnect' : 'connect';
  await rpc(method);
  await sync();
}
async function start() {
  try {
    applyInfo(await rpc('info'));
    ready = true;
    go(!config.hasSecret || state.invalid || !state.bound ? 'qq' : !config.workEnabled ? 'projects' : config.localHistory ? 'chats':'monitor');
    setInterval(() => { if (!document.hidden) sync(); },2200);
    const onReturn=async() => { if (!document.hidden) { await sync(); await refreshTitles(); } };
    document.addEventListener('visibilitychange',onReturn);
    window.addEventListener('focus',onReturn);
    setInterval(checkSelectedUpdate,8000);
    setInterval(refreshTitles,45000);
  } catch(e) { $('loading').innerHTML = empty('未能加载工作台',e.message,button('reload','重新加载','refresh')); }
}

document.addEventListener('click',async e => {
  const target = e.target.closest('button[data-action]');
  if (!target || target.disabled || target.dataset.busy) return;
  const { action, value = '' } = target.dataset;
  const fn = ({
    nav:go,toggle:connect,dismiss:()=>{$('toast').hidden=true;},reload:()=>location.reload(),
    cancelDialog:()=>$('modal').close('cancel'),okDialog:()=>$('modal').close('ok'),
    ...sessionActions,...settingsActions,
  })[action];
  if (!fn) return;
  try {
    target.dataset.busy = 'true';
    target.setAttribute('aria-busy','true');
    await fn(value,target);
  } catch (err) { toast(err.message,true); }
  finally { delete target.dataset.busy; target.removeAttribute('aria-busy'); }
});
document.addEventListener('keydown',e => {
  if (e.isComposing || $('modal').open) return;
  if (e.ctrlKey && e.key.toLowerCase()==='k') { e.preventDefault(); if(page!=='chats') go('chats'); $('search').focus(); $('search').select(); }
  if (e.ctrlKey && e.key.toLowerCase()==='s' && dirty) { e.preventDefault(); settingsActions.save().catch(err=>toast(err.message,true)); }
  if (e.key==='Enter' && !e.shiftKey && e.target.id==='input' && !e.repeat) {
    e.preventDefault(); $('foot').querySelector('[data-action="send"]')?.click();
  }
});
start();
