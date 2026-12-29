'use strict';
const settingPages = ['qq','projects','codex' ];
const descriptions = {
  monitor:'查看当前工作和最近任务，修改执行中的要求。',
  qq:'把自己的 QQ 机器人连到这台电脑，再用 QQ 给 Codex 发消息。',
  projects:'在这里选哪些文件夹可以用，哪些对话可以从 QQ 里看到。',
  codex:'沿用电脑上的 Codex 设置。想继续桌面上的对话，或用 QQ 收回复，可以在这里打开。',
  logs:'只记录本次启动后的连接和收发状态，不记录对话正文。',
  help:'打开自己机器人的私聊，直接说你想做什么。下面这些话可以照着发。',
};
function panel(title,shape,body,extra='') {
  return `<section class="panel"><div class="sectionTitle">${icon(shape,19)}<h2>${esc(title)}</h2><div class="flex"></div>${extra}</div>${body}</section>`;
}
const note = (text,cls='')=>`<div class="notice ${cls}">${icon(cls?'warning':'help',17)}<span>${esc(text)}</span></div>`;
function inputField(key,label,opts={}) {
  const type = opts.type || 'text';
  const value = draft[key]??'';
  const id = 'field-'+key;
  const control = type==='select' ? `<select id="${id}" data-key="${key}">${Object.entries(opts.values).map(([k,v]) =>
    `<option value="${esc(k)}" ${value===k?'selected':''}>${esc(v)}</option>`).join('')}</select>` :
    `<input id="${id}" type="${type}" data-key="${key}" placeholder="${esc(opts.hint)}" autocomplete="${type==='password'?'new-password':'off'}" spellcheck="false" ${type==='password'?'':('value="'+esc(value)+'"')} ${type==='number'?'min="'+opts.min+'" max="'+opts.max+'" step="1"':''}>`;
  return `<div class="field ${opts.span?'span':''}"><label class="caption" for="${id}">${esc(label)}</label><div class="line">${control}${opts.action||''}</div>${opts.help?'<small>'+esc(opts.help)+'</small>':''}</div>`;
}
function toggleField(key,label,help) {
  return `<label class="switchRow"><span><b>${esc(label)}</b><small>${esc(help)}</small></span><input type="checkbox" role="switch" data-key="${key}" ${draft[key]?'checked':''}></label>`;
}
const selectField = (key,label,values,help='',span=false)=>inputField(key,label,{type:'select',values,help,span});
const numberField = (key,label,min,max,help='')=>inputField(key,label,{type:'number',min,max,help});
const qqFields = ['appId','secret','transport','sandboxQQ','webhookPort'];
let qqRevision=0, qqCheck='idle';
function resetQQCheck() {
  qqRevision++;
  qqCheck='idle';
}
function canReuseSecret() {
  return config.hasSecret && draft.appId.trim()===config.appId && !draft.removeSecret;
}
function secretHint() {
  if (canReuseSecret()) return '已保存，留空不变';
  if (draft.removeSecret) return '保存后清除';
  return config.hasSecret && draft.appId.trim()!==config.appId?'换了新 AppID，请填对应的密钥':'粘贴机器人的 AppSecret';
}
function secretHelp() {
  return canReuseSecret()?'这里不会显示原来的密钥。没换密钥就留空。':'只填在这里，别发到 QQ。工作台会用当前 Windows 账号加密保存。';
}
function secretField(key,title) {
  const has=config.hasSecret;
  const remove='removeSecret';
  const action=has ? button('forget',draft[remove]?'撤销清除':'清除','','ghost',remove) : '';
  return inputField(key,title,{type:'password',hint:secretHint(),action,help:secretHelp()});
}
// The Windows launcher and the canonical project path may differ in case.
// This comparison only controls display. The service validates project access.
function isSampleDirectory(path) {
  const key=p=>p.replaceAll('/','\\').replace(/\\+$/,'').toLowerCase();
  return !!path && !!info.sampleDir && key(path)===key(info.sampleDir);
}
function pendingQQ() {
  return draft.appId.trim()!==config.appId || !!draft.secret?.trim() || !!draft.removeSecret ||
    draft.transport!==config.transport || draft.sandboxQQ!==config.sandboxQQ ||
    (draft.transport==='webhook' && draft.webhookPort!==config.webhookPort);
}
function qqProgress() {
  if (pendingQQ()) return {stage:'draft',tip:qqCheck==='passed'?'检查通过，还没保存。点「保存更改」后，工作台才会用这两项信息连接 QQ。':
    qqCheck==='checking'?'正在核对机器人的编号和密钥，不会发消息。':qqCheck==='failed'?testNote():
    draft.appId.trim() && (draft.secret?.trim() || canReuseSecret())?'填好了。点「测试 QQ 凭据」，看看编号和密钥能不能用。':
    '还没填完。回第 3 步，把同一个机器人的 AppID 和 AppSecret 分别填好。'};
  if (!config.appId || !config.hasSecret || state.invalid) return {stage:'empty',tip:'还没填机器人的编号和密钥。第 3 步会告诉你去哪里找。'};
  if (state.connected && ['connecting','reconnecting'].includes(state.status))
    return {stage:'waiting',tip:'正在连接 QQ。连上后会自动更新，不用再填密钥。'};
  if (!state.connected || state.status!=='online')
    return {stage:'offline',tip:'设置已经保存。点「连接 QQ」，等左下角显示「QQ 已连接」。'};
  if (state.bound) return {stage:'bound',tip:'QQ 已连接，已绑定主人。'};
  return {stage:'pair',tip:state.pair?'QQ 已连接。只在自己机器人的私聊里发「/绑定」开头的整行指令。':
    'QQ 已连接。到「私聊绑定」点「生成配对码」，再把整行指令发给自己的机器人。'};
}
function makePairBox() {
  const {stage,tip}=qqProgress();
  if (stage==='draft' && (!config.appId || !config.hasSecret))
    return note(qqCheck==='passed'?'凭据检查通过。再点「保存更改」，等连上 QQ，这里就会出现配对码。':'先点「测试 QQ 凭据」，通过后点「保存更改」。连上 QQ 后，这里会显示一次性配对指令。');
  if (stage==='draft') return note('你改了连接设置，工作台已隐藏原机器人的绑定信息。保存或撤销修改后就能看到。');
  if (state.bound) return `<div class="entry"><div><b>已绑定主人</b><div class="fine">只有绑定的 QQ 号能让这台电脑上的 Codex 做事。${stage==='bound'?'在私聊里发「怎么用」试试。':''}</div>
    ${stage==='bound'?button('qqGuideStep','查看试聊方法','chat','link','5')+button('nav','双向同步与自动推送','swap','link','help'):''}</div>${button('unbind','解除绑定','','danger')}</div>`;
  if (stage!=='pair' || !state.pair) return `<div class="entry"><div><b>尚未绑定</b><div class="fine">${esc(tip)}</div></div>${button('pair','生成配对码','refresh','', '',stage!=='pair')}</div>`;
  return `<p>只在自己机器人的私聊里手动输入下面一整行，中间留一个空格。10 分钟内有效，别粘贴密钥。</p>
    <div class="row"><span class="pairCode">/绑定 ${esc(state.pair.value)}</span>${button('pair','刷新配对码','refresh','ghost')}</div>`;
}
function setupGuide() {
  const progress=qqProgress();
  if (progress.stage==='bound' && config.workEnabled && config.localHistory) return '';
  const step=progress.stage==='bound'?2:progress.stage==='pair'?1:0;
  const steps=['连接机器人','绑定自己的 QQ','试发消息'];
  const tip=progress.stage==='empty'?'还没有 QQ 机器人？点「从零开始」，跟着提示创建一个。已经有了就点「配置教程」，从第 3 步开始。'
    :step===2?'在机器人私聊里发「怎么用」试试。想找电脑上聊过的内容，再去「项目与权限」打开历史会话。':progress.tip;
  const jump=step===2?button('qqGuideStep','试聊示例','chat','primary','5')+button('nav','项目与权限','folder','link','projects'):
    step===1?button('qqGuideStep','去绑定','lock','primary','5'):
    progress.stage==='empty'?button('startQQGuide','从零开始','book','primary'):'';
  return `<div class="setupGuide"><ol aria-label="首次连接">${steps.map((label,i)=>
    `<li ${i===step?'aria-current="step"':''} class="${i<step?'done':''}"><span>${icon(i<step?'check':['robot','lock','chat'][i],14)}</span>${label}</li>`).join('')}</ol>
    <div class="row"><span class="flex">${tip}</span>${jump}</div></div>`;
}
function testNote() {
  if (qqCheck==='failed') return '检查未通过。先确认 AppID 和 AppSecret 来自同一个机器人，再看「运行记录」里的提示。';
  if (qqCheck!=='passed') return '只检查编号和密钥，不会给 QQ 发消息。';
  return pendingQQ()?'检查通过。还未保存，请点右上角「保存更改」。':'编号和密钥可用。没有发消息。';
}
function refreshQQ() {
  if (page!=='qq') return;
  $('pairBox').innerHTML=makePairBox();
  $('setupGuide').innerHTML=setupGuide();
  $('qqTestNote').textContent=testNote();
  qqTutorial.refresh();
}
function clearQQError() {
  const field=$('qqError')?.closest('.field');
  if (!field) return;
  const input=field.querySelector('input');
  input.removeAttribute('aria-invalid');
  input.removeAttribute('aria-describedby');
  $('qqError').remove();
}
function validateQQ(testing) {
  const appId=draft.appId.trim(), secret=draft.secret?.trim();
  clearQQError();
  let error='', key='appId';
  if (!appId && (testing || secret)) error='还没填机器人的 AppID。找不到编号可以看第 3 步。';
  else if (appId && (draft.appId.length>24 || !/^\d{4,24}$/.test(appId))) error='AppID 是 4 到 24 位数字。请复制机器人的编号，别填自己的 QQ 号。';
  else {
    key='secret';
    if (!secret && !canReuseSecret() && (testing || (appId && draft.autoConnect && !draft.removeSecret)))
      error='还差 AppSecret。请从同一个机器人的页面复制密钥，别填 Token 或配对码。';
    else if (secret && (secret.length<8 || draft.secret.length>2048 || /\s/.test(secret)))
      error='请重新复制完整的 AppSecret，中间不能有空格。';
  }
  if (!error) return true;
  if (page!=='qq') go('qq');
  const input=$('field-'+key);
  input.setAttribute('aria-invalid','true');
  input.setAttribute('aria-describedby','qqError');
  input.closest('.field').insertAdjacentHTML('beforeend',
    `<div id="qqError" role="alert">${esc(error)} ${button('qqGuideStep','查看第 3 步','','link','2')}</div>`);
  input.focus({preventScroll:true});
  qqTutorial.scrollToQQField(input);
  return false;
}
function connectionLabel() {
  const connected = state.connected && state.status!=='error';
  if (page==='qq' && pendingQQ()) {
    const message=connected?'保存前仍使用原来的连接设置。':'保存后才能使用新的连接设置。';
    return `<div class="line"><i class="dot ${esc(state.status)}"></i>${esc(labels[state.status])}<span class="fine">${message}</span></div>`;
  }
  return `<div class="line"><i class="dot ${esc(state.status)}"></i>${esc(labels[state.status])}<div class="flex"></div>
    ${button('toggle',connected?'断开连接':'连接 QQ','power',connected?'':'primary','',page==='qq' && qqProgress().stage==='empty')}</div>` + (state.fault ? note(state.fault,'warn') : '');
}
function qqSettings() {
  const web = draft.transport==='webhook';
  return '<div id="setupGuide" aria-live="polite">'+setupGuide()+'</div>'+panel('QQ 连接','robot',`${qqTutorial.body()}<div class="formGrid">
    ${inputField('appId','AppID',{hint:'粘贴机器人的数字编号',help:'填机器人的编号，别填自己的 QQ 号或开发者 ID。'})}
    ${secretField('secret','AppSecret')}
    ${selectField('transport','接收方式',{websocket:'WebSocket 长连接',webhook:'Webhook 回调'},web?'需要自己准备公网 HTTPS 地址。':'新机器人用默认选项就行，电脑会主动连接 QQ。')}
    ${web?numberField('webhookPort','本地端口',1,65535):'<div class="field"><span class="caption">接入环境</span><select aria-label="接入环境" data-key="sandboxQQ" data-boolean="true"><option value="false">常规入口</option><option value="true" '+(draft.sandboxQQ?'selected':'')+'>旧版沙箱</option></select><small>第一次用选「常规入口」。只在旧机器人明确要求时才改。</small></div>'}
    ${web?toggleField('sandboxQQ','使用旧版沙箱','仅供仍有旧版沙箱的机器人。'):''}
    </div>${web?note('请将公网 HTTPS 回调转发至 http://127.0.0.1:'+draft.webhookPort+info.webhookPath):''}
    <div class="row">${button('test','测试 QQ 凭据','shield','','qq')}<span id="qqTestNote" class="fine" role="status">${testNote()}</span></div>
    <div class="bar" id="connection"></div>`,qqTutorial.controls())
    +panel('私聊绑定','lock','<div id="pairBox" tabindex="-1">'+makePairBox()+'</div>')
    +panel('桌面运行','tune',
      toggleField('autoConnect','打开应用时自动连接','启动 QQ Codex 后自动接收机器人消息。')
      +toggleField('minimizeToTray','关闭窗口时收至托盘','点右上角关闭后继续运行。右键托盘图标可退出。')
      +`<div class="entry"><div><b>本机数据目录</b><div class="fine">${esc(info.configDir)}</div></div><div class="actionRow">${button('restart','重启工作台','refresh')}${button('quit','退出应用','power')}</div></div>`);
}
function projectSettings() {
  const projects = draft.projects.map((p,i)=>
    `<div class="projectRow"><input data-project="${i}" data-attr="name" maxlength="24" aria-label="项目名称 ${i+1}" value="${esc(p.name)}" placeholder="项目名称">
      <input data-project="${i}" data-attr="path" aria-label="目录 ${i+1}" value="${esc(p.path)}" placeholder="选择或粘贴目录" title="${esc(p.path)}">
      ${button('folder','浏览','folder','',String(i))}${smallButton('removeProject','移除项目','trash',String(i))}</div>`).join('');
  return panel('访问范围','shield',
    toggleField('workEnabled','启用私聊任务','只有绑定的 QQ 号可以提问。关掉后，不能再通过 QQ 派任务或查历史。')
    +toggleField('localHistory','允许查看历史会话','打开后，你可以在 QQ 里查找以前的对话，查看标题、摘要和原文。')
    + selectField('historyScope','会话范围',{all:'当前 Codex 账号的本地会话',projects:'只显示下方已配置项目'},'只想看几个项目，就选「只显示下方已配置项目」，再添加文件夹。选全部本地会话，会让绑定的 QQ 看到其他项目的对话。',true))
    +panel('工作项目','folder',`<p class="help">点「添加项目」，再点「浏览」选文件夹。给它起个好记的名字，比如「论文」。从列表移除项目不会删掉文件。</p>
      ${projects}<div class="actionRow">${button('addProject','添加项目','plus','','',draft.projects.length>=20)}
      ${button('useExample','使用示例','','ghost')}<div class="flex"></div><span class="fine">${draft.projects.length} / 20</span></div>`)
    +panel('文件操作','lock',selectField('sandbox','已配置项目的执行权限',{'read-only':'只读','workspace-write':'允许写入工作区'},'第一次建议保留只读。允许写入后，Codex 可以修改上面所有项目的文件。接着桌面端的对话聊时，按原会话权限执行。',true)
      + (draft.sandbox==='workspace-write'?note('已开启写入。请只添加信任的项目目录，并在修改前做好版本备份。','warn'):''));
}
function desktopPanel() {
  const w=state.work;
  if (!w || !config.localHistory) return panel('原会话双向同步与自动推送','swap',
    '<p>想在 QQ 里继续电脑上的对话？先到「项目与权限」打开「启用私聊任务」和「允许查看历史会话」。选好项目并保存，再回这里打开自动连接。</p>'+
    button('nav','项目与权限','folder','ghost','projects'));
  const ds=w.desktopState;
  const label={ready:'已连接',connecting:'连接中',error:'连接异常'}[ds]||'未连接';
  return panel('Codex 桌面端','terminal',toggleField('autoDesktop','启动时自动连接，切换后直接续聊',
    '在 QQ 里选好对话就能直接问。回到 Codex 桌面端，打开同一条对话，就能看到手机上的问答。')+
    `<p>接着桌面端的对话聊时，Codex 会沿用原会话的权限。即使工作台设成了只读，也可能改文件。想改用工作台的权限，在 QQ 发 /退出接续。</p>
    ${w.desktopAvailable ? `${w.desktopIssue?note(w.desktopIssue,'warn'):''}<div class="row">
      ${button('connectDesktop',ds==='connecting'?'正在连接':'重新连接','refresh','ghost','',w.busy||ds==='connecting')}
      ${button('desktopLink',w.viaDesktop?'退出桌面接续':'接续当前会话','swap','',w.selected?.id||'',!w.selected?.id||w.selected?.fork||w.busy)}
      </div><p class="fine">${esc(w.selected ? (w.viaDesktop?'桌面端原权限 · ':'工作台权限 · ')+(w.selected.title||'当前会话') : '请先切换到已有会话')}</p>` :
      note('这台电脑暂时无法使用 Windows 桌面接续，普通桥接仍然可用。')}
    <details><summary>如何在两端继续同一段对话？</summary><p>打开上面的开关并保存。在 QQ 发「查看历史会话」，按列表编号选，比如「切换到第三个」。看完摘要，确认选对了就直接提问。想收到电脑上的新回复，打开下方的「QQ 私聊推送」。</p><p>标题里有「副本」时，发「回到原会话」可以切回去。两边的旧消息会各自保留。桌面端正在处理任务时，发 /停止 只能让工作台停止等待。</p></details>`,
    tag(label,ds==='ready'?'ok':ds==='error'?'gold':'gray'));
}
function pushNote() {
  const p=state.push;
  if (!p) return '';
  const current=p.state==='ready'?'推送中 · ':'';
  return note(current+p.label+(p.lastAccepted?' · 上次 QQ 受理 '+date(p.lastAccepted):''),p.state==='error'?'warn':'')+
    (p.storageIssue?note('本机未能保存加密收件地址，重启后请在 QQ 发“推送状态”。','warn'):'');
}
function codexSettings() {
  return panel('本机 Codex','terminal',`<div class="formGrid">
    ${inputField('codexBin','Codex 程序',{span:true,hint:'留空自动检测 codex.exe',action:button('binary','浏览','folder'),help:info.binary?'当前程序  '+info.binary:'未自动发现程序，可手动选择 codex.exe 或 codex.js。'})}
    ${inputField('model','工作模型',{hint:'留空跟随本机 Codex 设置',help:'填写本机账号支持的模型 ID。'})}
    ${numberField('timeoutMinutes','任务时限（分钟）',1,720,'1 到 720 分钟。桌面接续超时只停止等待。')}</div>
    <div class="row">${button('test','检查本机环境','shield','','codex')}<span class="fine">使用首个配置的项目检查登录与沙箱。</span></div>`)
    +'<div id="desktopPanel">'+desktopPanel()+'</div>'
    +(config.workEnabled && config.localHistory ? panel('QQ 私聊推送','phone',
      toggleField('pushReplies','自动推送当前会话的新回复','只把标有「QQ 当前」的对话里的最终回复发给你。在 QQ 里切换对话，推送也会跟着切换。预览不影响推送。')+
      '<div id="pushNote" aria-live="polite">'+pushNote()+'</div>'+
      '<p class="fine">保存后，给机器人发「推送状态」。看到「推送中」，在电脑上打开同一条对话，问一句话。答完后，QQ 里会收到「Codex · 桌面新回复」。</p>'+
      '<details><summary>怎样暂停或关闭？</summary><p>临时停一下，在 QQ 发「暂停推送」，想继续就发「恢复推送」。要彻底关掉，在这里关掉开关并保存。暂停或关闭会清除电脑上加密保存的收件地址。之前的消息不会补发，漏看了可以在原会话发「查看结果」。</p></details>'):'')
    +panel('旧版权限修复','chat',`<p>普通桥接完成后使用内置只读权限保存会话。旧版创建的会话如果提示找不到权限配置，可先在会话列表切换到该会话，再检查修复。</p>
    <div class="row">${button('repair','检查当前会话','refresh','', '',!state.work?.selected?.id)}<span class="fine">不会追加对话或重新执行任务。</span></div>`)
    +panel('本机环境','code',`<div class="entry"><b>运行时</b><span class="muted">Node.js ${esc(info.node)}</span></div>
      <div class="entry"><div><b>会话来源</b><div class="fine">本机 Codex App Server · 当前账号 · 未归档会话</div></div></div>`);
}
function jobInfo(job) {
  const receipt={accepted:'QQ 已受理',failed:'QQ 回传失败',pending:'回传中',unknown:'QQ 回执待核对',expired:'回复窗口已过',local:'本机任务'}[job.delivery];
  const facts=[date(job.at,true),job.source,receipt,job.recovery?'续聊设置待修复':''].filter(Boolean);
  return '<div class="fine">'+esc(facts.join(' · '))+'</div>';
}
function monitorPage() {
  const w=state.work,a=w?.active;
  const work = w ? (w.storageIssue?note(w.storageIssue,'warn'):'')+
    (w.needsSelection?note('QQ 正在等待选择。请在私聊中重新选择，或说“留在当前会话”。未发送的正文需要重新发送。','warn'):'')+
    panel('当前会话','chat',`<h2>${esc(w.needsProject?'原目录已变化，请选择项目':w.selected?.title || (w.selected?'已选择历史会话':'下一条消息将新建会话'))}</h2>
     <div class="sub">${tag(w.mode,'gray')}<span>${icon('folder',14)}${esc(w.project)}</span></div>
     <div class="row">${button('nav','进入会话','chat','primary','chats')}${button('chooseProject','切换项目','folder','','',!!a)}
     ${w.selected ? button('new','新建会话','plus','','',!!a):''}</div>`,tag(a?'任务运行中':w.needsSelection?'QQ 待选择':w.needsProject?'待选择项目':'空闲',a?'ok':w.needsSelection||w.needsProject?'gold':'gray'))
    +(a?panel('任务 #'+a.id,'terminal',`<div class="line"><b>${esc(a.stage)}</b><span class="muted" data-clock="${a.started}">${duration(a.started)}</span></div>
      ${a.progress?note(a.progress):''}<div>${a.activity.map(line=>'<div class="logRow">'+esc(line)+'</div>').join('')}</div>
      <div class="row">${button('steer','补充要求','plus','','',!a.canSteer)}${button('stop',w.viaDesktop?'停止等待':'停止任务','stop','danger')}
      ${w.queue?button('clearQueue','清空排队（'+w.queue+'）'):''}</div>`):'')
    +panel('最近任务','clock',w.recent.map(job=>`<div class="entry"><div><b>#${job.id}　${esc(job.state)}</b>${jobInfo(job)}</div>
      ${button('activity','步骤','','ghost',String(job.id))}${button('result','结果','right','',String(job.id))}</div>`).join('')||'<p>当前项目还没有任务。你可以在 QQ 私聊或会话页中发消息。</p>') :
      note(state.unavailableProjects?.length?'项目目录不可用，请到「项目与权限」重新选择。QQ 仍可接收消息。':'私聊任务已暂停，可在「项目与权限」中开启。');
  const c=state.counts;
  return work+panel('QQ 机器人','robot',`${connectionLabel()}<div class="metrics">${[['收到事件',c.received],['回复受理',c.delivered],['回复失败',c.failures]].map(([key,value])=>'<div><span class="muted">'+key+'</span><strong>'+value+'</strong></div>').join('')}</div>`);
}
function logPage() {
  return panel('本次运行','log',state.logs.map(log=>`<div class="logRow ${esc(log.type)}"><time>${esc(new Date(log.time).toLocaleTimeString('zh-CN',{hour12:false}))}</time><i class="dot ${esc(log.type)}"></i><div>${esc(log.text)}</div></div>`).join('')||'<p>目前没有记录。</p>',button('clearLogs','清空记录','trash','ghost'));
}
function helpPage() {
  const rows=list=>list.map(([cmd,text])=>`<div class="helpRow"><code>${esc(cmd)}</code><span>${esc(text)}</span></div>`).join('');
  return qqTutorial.help()+panel('原会话双向同步与自动推送','swap',
    '<p><b>1　选好想在 QQ 里看到的对话</b><br>在「项目与权限」打开「允许查看历史会话」。只有「示例」？添加平时用的项目文件夹，或选「当前 Codex 账号的本地会话」，再点「保存更改」。</p>'+
    '<p><b>2　在手机上接着聊</b><br>在「Codex」里打开自动连接并保存。给机器人发「查看历史会话」，按编号选一条，比如「切换到第二个」。看清标题和权限再提问。回到电脑，打开同一条对话就能看到刚才的问答。桌面端会沿用原会话的权限，可能改文件。</p>'+
    '<p><b>3　想收到电脑上的新回复？</b><br>在「QQ 私聊推送」里打开开关并保存。给机器人发「推送状态」。工作台显示「推送中」后，只会把标着「QQ 当前」的对话里的最终回复发到 QQ。</p>'+
    '<div class="row">'+button('nav','项目与权限','folder','ghost','projects')+button('nav','连接与推送设置','terminal','ghost','codex')+'</div>')
    +panel('在 QQ 里这样说','chat',rows([
    ['查看历史会话','按最近更新时间列出会话。说“下一页”可以翻页。'],
    ['看看昨天的会话','按本机日期筛选。也能说“本周的会话”“找昨天的论文会话”。'],
    ['查看示例项目的会话','把“示例”换成工作台中的项目名，只看这个项目的会话。'],
    ['看看第三个','只预览。看完说“接着这条聊”，或者“返回列表”。'],
    ['切换到第三个','按本页位置选择，自动回顾进展。刚看完列表，直接回编号也行。'],
    ['继续上次的论文修改','按标题、项目或第一句提问找。只找到一条就能接着聊，有好几条就选个编号。'],
    ['继续上次的论文修改，先检查摘要','只有一条符合时，切换后就开始检查摘要。有多条时会先让你选。'],
    ['回到上一个会话','返回上次切换前的会话。想留在原处就说“取消选择”。'],
    ['留在当前会话','选错编号或切换失败时，明确留在原会话。尚未发送的正文需重新发送。'],
    ['收藏当前会话','可在电脑点标题旁的星标。说“查看收藏”能看到同一份收藏夹。'],
    ['上次聊到哪了','回顾最新进展。说“查看详情”看原文。'],
    ['推送状态','先在「Codex → QQ 私聊推送」打开自动推送。只接收标有“QQ 当前”的会话新答复。说“暂停推送”或“恢复推送”可随时控制。'],
    ['现在进度怎么样','查看当前任务状态。说“查看结果”取回当前会话的答复。'],
    ['新建一个会话','保留旧记录，下一条消息开始新对话。']
  ])+'<p class="fine">机器人私聊中说“怎么用”也能看到例子。</p>')
    +panel('更多会话操作','chat',rows([
    ['/历史','按更新时间查看会话。序号保留 15 分钟。'],['/搜索 项目名','按标题、项目或开场提问筛选，支持关键词。'],
    ['/详情 2','阅读第 2 条会话。预览不会切换。'],['/下一页　/上一页','翻看列表或对话。详情页还可以发 /更早、/返回。'],
    ['/切换 2','切换到第 2 条并查看本机生成的摘要。接着直接发送文字。'],['/上下文','回顾当前会话的目标、最近提问与答复。'],
    ['/桌面接续','开启自动连接后，切换桌面会话即可直接发消息。/退出接续 恢复工作台权限。'],
    ['/分支 2','下一条消息从该会话复制出独立分支。'],['/新建','保留上一段会话，准备开始新会话。'],['/项目 名称','切换到已配置的工作项目。']]))
    +panel('远程控制任务','terminal',rows([
      ['/状态　/动态','查看任务进度和最近执行的步骤。'],['/补充 先写测试','调整正在运行的任务。'],['/排队 内容','在当前任务后继续，最多 3 条。'],
      ['/停止','普通任务请求停止并清空排队。桌面接续只停止等待，请到原会话核对。'],['/任务记录','查找当前项目的任务编号。'],['/结果 12 2','查看任务 12 的第 2 页。'],
    ]))
    +panel('使用提示','shield',`<p>标着「QQ 当前」的对话就是你在手机上选的那一条。等电脑上这一轮答完，再从手机接着问。</p>
      <details><summary>在外面使用时要注意什么？</summary><p>让电脑连着网，工作台保持打开。屏幕可以关，电脑别休眠。长任务做完了还没收到消息，可以在原会话发「查看结果」。</p></details>
      <details><summary>为什么只能看到示例会话？</summary><p>会话列表显示“仅显示已配置项目 · 示例”时，点「调整范围」，添加你实际使用的项目文件夹并保存。需要浏览更多项目时，再核对「会话范围」。已归档、临时、其他账号和云端独有会话不会列入列表。</p></details>
      <details><summary>在哪里管理所有设置？</summary><p>左侧「配置」下的几个页面可以一起保存。Windows 会为当前账号加密保存 AppSecret。请保管好本机的数据文件夹，里面可能有你的聊天记录。</p></details>`);
}
let savingSettings=false;
function refreshButtons() {
  if (page==='qq') qqTutorial.refreshNext();
  if (savingSettings && $('saveButtons')) {
    $('saveButtons').innerHTML=button('save','正在保存…','','primary','',true);
    return;
  }
  const emptyQQ=page==='qq' && !dirty && !config.hasSecret;
  if ($('saveButtons')) $('saveButtons').innerHTML = (dirty ? button('undo','撤销','','ghost'):'')+
    button('save',dirty?'保存更改':emptyQQ?'待配置':'已保存',emptyQQ?'':'check','primary','',!dirty);
}
function markDirty() {
  dirty = true;
  refreshButtons(); host();
}
function renderSettings() {
  const body = $('body');
  const fn = {qq:qqSettings,projects:projectSettings,codex:codexSettings,monitor:monitorPage,logs:logPage,help:helpPage}[page];
  if (!fn) return;
  const missing=state.unavailableProjects||[];
  const repair=missing.length && settingPages.includes(page)
    ? note('项目目录不可用 · '+missing.join('、')+'。在「项目与权限」中重新选择目录。QQ 凭据仍可单独测试。','warn'):'';
  body.innerHTML = (state.invalid ? note(state.invalid,'error'):'') + repair + fn();
  if (page==='qq') {
    $('connection').innerHTML=connectionLabel();
    $('connection').className='statusLine';
  }
  for (const key of ['secret']) if ($('field-'+key)) $('field-'+key).value=draft[key]??'';
}
function drawPage() {
  $('pageTop').innerHTML = `<div class="line"><div class="flex"><h1>${esc(navs[page][0])}</h1>
    <div class="muted">${esc(descriptions[page])}</div></div>
    ${page==='qq'?'<button id="qqGuideReturn" class="link" data-action="returnQQGuide" hidden></button>':''}
    <div class="actionRow" id="saveButtons" ${settingPages.includes(page)?'':'hidden'}></div></div>`;
  refreshButtons();
  renderSettings();
}
function updatePage(old) {
  const netChange=old.status!==state.status||old.fault!==state.fault||old.connected!==state.connected;
  if (page==='codex' && $('pushNote') && JSON.stringify(old.push)!==JSON.stringify(state.push)) {
    $('pushNote').innerHTML=pushNote();
  }
  if (page==='qq') {
    if (old.pair?.value!==state.pair?.value||old.bound!==state.bound||netChange) refreshQQ();
    else if (old.work?.cwd!==state.work?.cwd || old.work?.viaDesktop!==state.work?.viaDesktop ||
      old.work?.needsSelection!==state.work?.needsSelection || old.work?.needsProject!==state.work?.needsProject) qqTutorial.refresh();
    if (netChange) $('connection').innerHTML=connectionLabel();
  }
  if (page==='codex' && $('desktopPanel') && (old.work?.viaDesktop!==state.work?.viaDesktop ||
    old.work?.selected?.id!==state.work?.selected?.id || old.work?.selected?.fork!==state.work?.selected?.fork ||
    old.work?.desktopAvailable!==state.work?.desktopAvailable || old.work?.busy!==state.work?.busy ||
    old.work?.desktopState!==state.work?.desktopState || old.work?.desktopIssue!==state.work?.desktopIssue)) {
    $('desktopPanel').innerHTML=desktopPanel();
  }
  if (page==='monitor') {
    if (netChange || JSON.stringify(state.work)!==JSON.stringify(old.work)) renderSettings();
    else if (JSON.stringify(state.counts)!==JSON.stringify(old.counts)) {
      const values=[state.counts.received,state.counts.delivered,state.counts.failures];
      $('body').querySelectorAll('.metrics strong').forEach((node,i)=>{node.textContent=String(values[i]);});
    }
  }
  if (page==='logs' && JSON.stringify(old.logs)!==JSON.stringify(state.logs)) renderSettings();
  updateClock();
}
document.getElementById('body').addEventListener('input',e=>{
  const t=e.target, key=t.dataset.key;
  if (key) {
    const value=t.type==='checkbox'?t.checked:t.type==='number'?t.value===''?'':Number(t.value):t.dataset.boolean?t.value==='true':t.value;
    draft[key]=value;
    if (qqFields.includes(key)) {
      resetQQCheck();
      clearQQError();
      if (key==='secret' && value && draft.removeSecret) {
        draft.removeSecret=false;
        t.closest('.field').querySelector('button').textContent='清除';
      }
      const secret=$('field-secret');
      secret.placeholder=secretHint();
      secret.closest('.field').querySelector('small').textContent=secretHelp();
      refreshQQ();
      $('connection').innerHTML=connectionLabel();
    }
    markDirty();
    if (['transport','sandbox'].includes(key)) renderSettings();
    return;
  }
  if (t.dataset.project!==undefined) {
    draft.projects[Number(t.dataset.project)][t.dataset.attr]=t.value;
    markDirty();
  }
});
async function saveAll() {
  if (savingSettings || !dirty) return;
  if (pendingQQ() && !validateQQ(false)) return;
  if (info.confirmReset && !await modal('备份后重新配置','原设置无法读取。继续会把原文件备份到数据目录，再保存新配置。','备份并保存','取消')) return;
  if (!info.confirmReset && config.appId && draft.appId.trim()!==config.appId &&
    !await modal('切换机器人','新的 AppID 使用独立的绑定和历史。请重新填写对应密钥。','切换并保存','取消')) return;
  if (draft.sandbox==='workspace-write' && draft.workEnabled && (!config.workEnabled || config.sandbox!=='workspace-write' || JSON.stringify(config.projects)!==JSON.stringify(draft.projects)) &&
    !await modal('确认项目写入范围','QQ 主人可以通过 Codex 修改下列项目文件。\n\n'+draft.projects.map(p=>p.name+'    '+p.path).join('\n'),'允许并保存','取消')) return;
  if (draft.workEnabled && draft.localHistory && draft.historyScope==='all' &&
      (!config.workEnabled || !config.localHistory || config.historyScope!=='all') &&
      !await modal('扩大历史范围','QQ 将可以查看当前账号其他本地项目的标题、摘要和问答原文。桌面接续沿用各会话原有权限。','使用全部本地会话','取消')) return;
  const submitted=structuredClone(draft);
  savingSettings=true;
  refreshButtons();
  let data;
  try { data=await rpc('save',{draft:submitted,confirm:info.confirmReset}); }
  finally { savingSettings=false; refreshButtons(); }
  // A slow reconnect must never replace edits made after Save was clicked.
  const changes=Object.entries(draft).filter(([key,value])=>key!=='hasSecret' &&
    JSON.stringify(value)!==JSON.stringify(submitted[key]));
  const keepDrafts=data.draft.appId===config.appId && data.draft.sandboxQQ===config.sandboxQQ && data.draft.localHistory && data.draft.workEnabled;
  resetQQCheck();
  applyInfo(data);
  if (changes.length) {
    for (const [key,value] of changes) draft[key]=value;
    dirty=true;
    host();
  }
  clearBook(keepDrafts);
  if (page==='chats') go('chats'); else drawPage();
  if (page==='qq' && !dirty) qqTutorial.afterSave();
  nav(); net(); toast(dirty?'先前的设置已保存，新编辑的内容仍待保存。':'设置已保存并应用');
}
const settingsActions = {
  ...qqTutorial.actions,
  connectDesktop:async()=>{try {toast(await rpc('connectDesktop'));}finally{await sync();}},
  save:saveAll,
  undo:()=>{ resetQQCheck(); draft=structuredClone(config); dirty=false; host(); drawPage(); toast('已撤销所有未保存的设置'); },
  addProject:()=>{draft.projects.push({name:'',path:''});markDirty();renderSettings();$('body').querySelector('input[data-project="'+(draft.projects.length-1)+'"]')?.focus();},
  removeProject:value=>{draft.projects.splice(Number(value),1);markDirty();renderSettings();},
  useExample:()=>{
    if (draft.projects.some(p=>isSampleDirectory(p.path))) return toast('示例目录已在列表中');
    if (draft.projects.length>=20) return toast('最多配置 20 个项目，请先移除不用的目录。',true);
    let name='示例';
    for(let n=2;draft.projects.some(p=>p.name===name);n++) name='示例'+n;
    draft.projects.push({name,path:info.sampleDir});markDirty();renderSettings();
  },
  folder:async value=>{
    const p=draft.projects[Number(value)];
    const path=await rpc('folder',{path:p.path});
    if (!path) return;
    p.path=path;
    if (!p.name) p.name=path.split(/[\\/]/g).filter(Boolean).at(-1)?.replace(/[^\p{L}\d_.-]/gu,'-').slice(0,24)||'项目';
    markDirty();renderSettings();
  },
  binary:async()=>{
    const path=await rpc('binary',{path:draft.codexBin||info.binary});
    if (path) {draft.codexBin=path;markDirty();renderSettings();}
  },
  test:async(name,t)=>{
    const qq=name==='qq';
    if (qq && !validateQQ(true)) return;
    if (qq) { resetQQCheck(); qqCheck='checking'; refreshQQ(); }
    const revision=qqRevision;
    const label=t.innerHTML;
    t.innerHTML='<span class="spin">'+icon('refresh',15)+'</span>检查中…';
    try {
      const result=await rpc('test',{name,draft});
      if (qq) {
        if (revision!==qqRevision) return;
        qqCheck='passed';
        refreshQQ();
      }
      await modal('检查通过',result+(qq && pendingQQ()?'\n\n检查不会保存设置。点「知道了」，再点「保存更改」。看到「QQ 已连接」后就能绑定自己的 QQ。':''));
    } catch (error) {
      if (qq && revision!==qqRevision) return;
      if (qq) { qqCheck='failed'; refreshQQ(); }
      throw error;
    }
    finally { t.innerHTML=label; }
  },
  repair:async()=>modal('桌面续聊检查',await workAction('/修复续聊')),
  forget:key=>{resetQQCheck();draft[key]=!draft[key];draft.secret='';markDirty();renderSettings();},
  pair:async()=>{await rpc('pair');await sync();},
  unbind:async()=>{
    if (await modal('解除主人绑定','解除后，这个 QQ 号就不能再使用这台电脑上的 Codex。下次使用要重新配对。','解除绑定','取消',true)) {
      await rpc('unbind',{confirm:true});
      clearBook();await sync();toast('已解除绑定');
    }
  },
  quit:()=>webview.postMessage({id:0,method:'quit'}),
  restart:()=>webview.postMessage({id:0,method:'restart'}),


  clearLogs:async()=>{await rpc('clearLogs');await sync();},
  clearQueue:async()=>toast(await workAction('/清队列')),
  steer:async()=>{
    const form='<textarea rows="4" id="extra" placeholder="例如，先验证只读测试，再开始修改。" maxlength="8000"></textarea>';
    if (await modal('补充当前任务','','发送补充','取消',false,form)) toast(await workAction('/补充',$('extra').value.trim()));
  },
  activity:async id=>modal('任务步骤',await workAction('/动态',id)),
  result:async id=>modal('任务结果',await rpc('jobResult',{id})),
};
