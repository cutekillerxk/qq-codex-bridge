'use strict';
// Keep the tutorial independent from the connection form. Moving between
// steps must not submit, serialize or re-create the user's edit fields.
const qqTutorial = (() => {
  const links = {
    platform: ['QQ 开放平台', 'https://q.qq.com/#/apps'],
    bots: ['机器人管理', 'https://q.qq.com/#/app/bot'],
    guide: ['GitHub 图文教程', 'https://github.com/cutekillerxk/qq-codex-bridge/blob/main/docs/qq-bot-setup.md'],
  };
  const steps = [
    {
      name:'注册平台', where:'电脑 + 手机 QQ', title:'用自己的 QQ 登录开放平台',
      instructions:[
        '点右上方 <b>QQ 开放平台</b>，确认网址是 <b>q.qq.com</b>。在首页找 <b>QQ 登录</b>，跳过横幅上的「立即使用」。',
        '手机 QQ 点 <b>＋ → 扫一扫</b>，扫电脑登录码并确认。已有 QQ 号就用原号，首次登录按提示注册开发者。',
        '登录后选 <b>机器人 → 去创建或管理我的 QQ 机器人</b>。看到「我的机器人」就点下一步。',
      ],
      question:'点「机器人管理」也回到首页，或网页要求认证？',
      answer:'未登录时两个入口都可能先到首页。用管理员 QQ 登录后再进「机器人」。若要求验证邮箱、绑定管理员或认证主体，请在腾讯官网完成。工作台不需要 QQ 密码、验证码或证件。',
    },
    {
      name:'创建机器人', where:'电脑浏览器', title:'给自己建一个私聊机器人',
      instructions:[
        '点下方 <b>机器人管理</b>。在「我的机器人」点 <b>＋ 创建机器人</b>，按要求填写头像、昵称和简介。已有机器人就点它的卡片。',
        '看到「设置 AI 服务」可以选 <b>稍后连接</b>。QQ Codex 负责接收消息，无需另接 AI 服务。',
        '若「手动绑定参数」已显示 <b>AppID 和 AppSecret</b>，先保管好密钥，保持网页打开，直接按第 3 步填写。',
      ],
      question:'只看到了两项凭据，或机器人显示离线？',
      answer:'快速创建页可能直接把机器人加进手机消息列表。记住头像和昵称，保持网页打开，按第 3 步继续。工作台连上之前，机器人显示离线也正常。',
    },
    {
      name:'获取凭据', where:'浏览器 → 工作台', title:'把两项凭据填到下方同名输入框',
      instructions:[
        '点下方 <b>机器人管理</b>，用管理员 QQ 登录。打开机器人卡片，点 <b>开发设置 → AppID 接入凭证</b>。创建页「手动绑定参数」里也可能显示这两项。',
        '<b>AppID</b> 填机器人的数字编号，别填自己的 QQ 号。<b>AppSecret</b> 填同一机器人的密钥，旧版 Token 不能代替它。',
        '<b>不要把 AppSecret 发到 QQ 或截图分享。</b> 填好后点「下一步」。若看不到教程，先点顶部「返回第 3 步」。保持窗口打开，到第 5 步再保存。',
      ],
      question:'密钥显示为星号怎么办？',
      answer:'按腾讯提示验证管理员身份并查看。工作台显示「已保存，留空不变」时，同一 AppID 可留空。重置密钥会让依赖旧密钥的服务失效。',
      jump:['field-appId','去填凭据'],
    },
    {
      name:'设置私聊', where:'电脑 + 手机 QQ', title:'接收私聊，找到聊天窗口',
      instructions:[
        '在 <b>开发设置 → 事件订阅与回调地址</b> 选 <b>WebSocket</b>。切换前确认没有其他服务在用，再点「保存并切换接入方式」。无需填写回调地址。',
        '若有事件列表，勾选「单聊事件」里的 <b>C2C 消息事件</b>。没有列表可继续。IP 白名单为空可先跳过，已限制时核对电脑的公网出口 IPv4。',
        '手机 QQ 在消息列表找机器人。找不到就去网页 <b>服务范围 → 好友（私聊）</b>，扫机器人名片码，核对头像和昵称，打开私聊。',
      ],
      question:'提示不在体验范围，或只看到快速创建页？',
      answer:'扫码后若弹出登录提示，说明扫的是登录码。请改扫机器人的名片码。先用管理员 QQ 试聊，换了自己的另一个 QQ 时，在「开发设置」找「内部体验号码」或「开发体验号设置」。快速创建页已能打开私聊时，可用默认长连接尝试下一步。',
    },
    {
      name:'连接工作台', where:'QQ Codex', title:'先测试，再保存并连接',
      instructions:[
        '核对下方 AppID 和 AppSecret。接收方式选 <b>WebSocket 长连接</b>，接入环境保持 <b>常规入口</b>。',
        '点 <b>测试 QQ 凭据</b>，看到「检查通过」后关闭提示，再点 <b>保存更改</b>。检查本身不保存，也不会发消息。',
        '等工作台显示 <b>QQ 已连接</b>。仍显示「未连接」时，点卡片下方的「连接 QQ」。',
      ],
      question:'检查失败或一直连不上？',
      answer:'确认凭据来自同一个机器人，粘贴时没带引号或空格。回第 4 步检查接入方式和 IP 白名单。再看左侧「运行记录」中的连接提示。',
      jump:['field-transport','检查连接设置'],
    },
    {
      name:'绑定验证', where:'手机 QQ', title:'只在自己机器人的私聊里绑定',
      instructions:[
        '电脑向下找到 <b>私聊绑定</b>。没有指令就先连接，再点「生成配对码」。已显示「已绑定主人」可直接试发消息。',
        '在手机上照着电脑输入 <b>/绑定</b>，加一个空格和 12 位配对码，整行一次发出。10 分钟内有效，过期可刷新。别转发配对码或粘贴密钥。',
        '收到「<b>绑定成功</b>」后，发「<b>怎么用</b>」。收到中文帮助就说明 QQ 收发正常。请保持工作台运行。',
      ],
      question:'发了消息没有回复，先查哪一步？',
      answer:'看「任务与状态 → 收到事件」。再发一次「怎么用」，数字不变就回第 4 步检查账号、接收方式和单聊事件。数字增加但未绑定，刷新配对码，手输整行重发。帮助正常但试聊失败，去「任务与状态」看任务结果。',
      jump:['pairBox','查看私聊绑定'],
    },
  ];
  const connected = {
    title:'工作台已经连上 QQ',
    instructions:[
      '请在手机 QQ 里确认你打开的是同一个机器人的私聊窗口。连接状态只能说明工作台已连上，下一步还要检查收发。',
      '使用原来的机器人时，<b>AppSecret 留空</b>就能保留已保存的密钥。无需重新填表或断开连接。',
      '点<b>下一步</b>，查看当前绑定状态并用手机验证。',
    ],
  };
  const verify = {
    title:'已绑定主人，试发「怎么用」',
    instructions:[
      '在机器人私聊发「<b>怎么用</b>」。收到帮助就说明 QQ 能收发，这句不调用 Codex。',
      '平时保持工作台运行。想接着旧对话聊，再去 <b>项目与权限</b> 开启「允许查看历史会话」。',
    ],
  };
  const practice = [
    '请只读当前项目的验收.txt，只回复电台呼号。不要修改文件。',
    '不要调用工具，也不要重新读文件。只重复你上一轮回复的电台呼号。',
  ];
  function canPractice() {
    const work=state.work;
    return isSampleDirectory(work?.cwd) && config.workEnabled &&
      config.sandbox==='read-only' && !work.viaDesktop && !work.needsProject && !work.needsSelection;
  }
  function practiceCard() {
    return `<div class="guidePractice">
      <b>可选 · 用只读示例试聊两轮</b>
      <p>在同一个私聊里逐条发，等第一条回复后再发第二条。两次都会使用 Codex 额度。</p>
      ${practice.map(line=>`<code tabindex="0">${esc(line)}</code>`).join('')}
      <p>两次都应收到 <b>Q7-LANTERN</b>。第一条验证读文件，第二条验证能接着聊。</p>
    </div>`;
  }
  let expanded = false, current = 0;

  function link(key, cls='') {
    const [label,url] = links[key];
    return `<button data-action="openGuideLink" data-value="${key}" class="guideLink ${cls}" title="在默认浏览器打开 ${esc(url)}" aria-description="在默认浏览器中打开">${label}${icon('external',14)}</button>`;
  }
  async function openGuideLink(target) {
    if (!Object.hasOwn(links,target)) return;
    try {
      if (await rpc('openGuideLink',{target}) === true) return;
    } catch { /* Older hosts may not support the browser handoff. */ }
    const [label,url] = links[target];
    const closed = modal('请在浏览器中打开'+label,'未能启动默认浏览器。请按 Ctrl+C 复制下方网址，粘贴到浏览器地址栏。','知道了','',false,
      `<input aria-label="${label}网址" class="guideURL" readonly value="${esc(url)}">`);
    $('modalBody').querySelector('.guideURL').select();
    await closed;
  }
  function controls() {
    return `<button id="qqGuideToggle" data-action="toggleQQGuide" aria-expanded="${expanded}" aria-controls="qqGuide">${toggleLabel()}</button>`+link('platform');
  }
  function toggleLabel() {
    return icon('book',16)+(expanded?'收起教程':'配置教程')+icon(expanded?'up':'down',13);
  }
  function guidance() {
    const step = steps[current], progress = qqProgress();
    const copy = current===5 && progress.stage==='bound' ? verify :
      current===4 && ['pair','bound'].includes(progress.stage) ? connected : step;
    return {title:copy.title, list:copy.instructions.map(s=>`<li>${s}</li>`).join(''),
      practice:copy===verify && canPractice(),
      status:current===4 || (current===5 && copy!==verify) ? progress.tip : ''};
  }
  function nextAction() {
    if (current===5) return ['toggleQQGuide','收起教程','',qqProgress().stage==='bound'?'primary':''];
    if (current===4) {
      const {stage}=qqProgress();
      if (stage==='draft' || stage==='empty') {
        if (savingSettings) return ['qqGuideSave','正在保存…','','primary','',true];
        if (qqCheck==='passed' && stage==='draft') return ['qqGuideSave','保存更改','check','primary'];
        if (qqCheck==='checking') return ['qqGuideTest','检查中…','','primary','',true];
        return ['qqGuideTest','测试 QQ 凭据','shield','primary'];
      }
      if (stage==='offline') return ['qqGuideConnect','连接 QQ','power','primary'];
      if (stage==='waiting') return ['qqGuideConnect','正在连接…','','primary','',true];
    }
    return ['qqGuideStep','下一步','right','primary',String(current+1)];
  }
  function refreshNext() {
    const next=$('qqGuideNext');
    if (!expanded || !next || current<4) return;
    const def=nextAction(), old=next.firstElementChild;
    if (current===5) $('qqGuide').querySelector('[data-action="qqGuideJump"]').hidden=qqProgress().stage==='bound';
    if (old.dataset.action===def[0] && old.textContent===def[1] && old.className===def[3]) return;
    const focused=next.contains(document.activeElement);
    next.innerHTML=button(...def);
    if (focused) next.querySelector('button').focus({preventScroll:true});
  }
  function refresh() {
    if (!expanded || !$('qqGuideTitle')) return;
    const {title,list,status,practice} = guidance();
    // Do not replace the form, an expanded FAQ or a focused control on a status update.
    if ($('qqGuideTitle').textContent!==title) {
      $('qqGuideTitle').textContent=title;
      $('qqGuideInstructions').innerHTML=list;
    }
    if ($('qqGuideStatus').textContent!==status) $('qqGuideStatus').textContent=status;
    const example=$('qqGuidePractice');
    if (example && !!example.firstElementChild!==practice) example.innerHTML=practice?practiceCard():'';
    refreshNext();
  }
  function content() {
    const step = steps[current], {title,list,status,practice}=guidance();
    return `<div class="guideMenu"><ol aria-label="QQ 机器人配置步骤">${steps.map((s,i)=>
      `<li><button data-action="qqGuideStep" data-value="${i}" ${i===current?'aria-current="step"':''}><span>${i+1}</span>${s.name}</button></li>`).join('')}</ol>
      ${link('guide','link')}</div>
      <div class="guideContent">
        <div class="row"><h3 id="qqGuideTitle" tabindex="-1">${title}</h3>${tag(step.where,'gray')}</div>
        <div id="qqGuideStatus" role="status">${esc(status)}</div>
        <ol id="qqGuideInstructions">${list}</ol>
        ${current===5?`<div id="qqGuidePractice">${practice?practiceCard():''}</div>`:''}
        <details><summary>${step.question}</summary><p>${step.answer}</p></details>
        <div class="row guideActions">
          ${step.jump ? `<button data-action="qqGuideJump" class="${current===5?'primary':''}" ${current===5 && qqProgress().stage==='bound'?'hidden':''}>${icon('down',16)}${step.jump[1]}</button>` :
            current===0 ? button('qqGuideStep','已有机器人，去找凭据','','link','2') : link('bots')}
          ${current===2?link('bots','link'):''}
          <div class="flex"></div>
          ${current ? button('qqGuideStep','上一步','','',String(current-1)) : ''}
          <span id="qqGuideNext">${button(...nextAction())}</span>
        </div>
      </div>`;
  }
  function body() {
    return `<section id="qqGuide" aria-label="QQ 机器人配置教程" ${expanded?'':'hidden'}>${expanded?content():''}</section>`;
  }
  function showStep(index) {
    if (!Number.isInteger(index) || !steps[index]) return;
    current = index;
    expanded = true;
    const guide = $('qqGuide'), toggle = $('qqGuideToggle');
    toggle.setAttribute('aria-expanded','true');
    toggle.innerHTML = toggleLabel();
    guide.hidden = false;
    guide.innerHTML = content();
    returnQQGuide();
  }
  function returnQQGuide() {
    $('qqGuideTitle').focus({preventScroll:true});
    $('qqGuideToggle').closest('.sectionTitle').scrollIntoView({block:'start'});
    $('qqGuideReturn').hidden=true;
  }
  function showReturn() {
    const back = $('qqGuideReturn');
    if (!back) return;
    const label = '返回第 '+(current+1)+' 步';
    if (back.textContent!==label) back.innerHTML=icon('up',14)+label;
    back.hidden=false;
  }
  document.getElementById('scroll').addEventListener('scroll',()=>{
    if (page!=='qq' || !expanded || !$('qqGuideTitle')) return;
    if ($('qqGuideTitle').getBoundingClientRect().bottom < $('scroll').getBoundingClientRect().top) showReturn();
    else if ($('scroll').scrollTop<24) $('qqGuideReturn').hidden=true;
  },{passive:true});
  function afterSave() {
    if (expanded && current===4 && state.connected && !state.bound) showStep(5);
  }
  function toggleQQGuide() {
    if (!expanded) return showStep(current);
    expanded = false;
    $('qqGuide').hidden = true;
    $('qqGuideReturn').hidden=true;
    const toggle = $('qqGuideToggle');
    toggle.setAttribute('aria-expanded','false');
    toggle.innerHTML = toggleLabel();
    toggle.focus();
  }
  function qqGuideJump() {
    const target = $(steps[current].jump[0]);
    target.focus({preventScroll:true});
    scrollToQQField(target);
    showReturn();
  }
  function scrollToQQField(target) {
    const group = target.closest('.formGrid');
    if (group) group.scrollIntoView({block:'start'});
    else target.scrollIntoView({block:'center'});
  }
  // The two sample lines can be selected without reading or replacing the clipboard.
  document.getElementById('body').addEventListener('focusin',e=>{
    if (e.target.matches('.guidePractice code')) window.getSelection()?.selectAllChildren(e.target);
  });
  function help() {
    return panel('QQ 机器人配置教程','book',
      `<p class="help">第一次用 QQ 开放平台？按六步完成注册、创建、连接和私聊绑定。教程可以离线阅读，点带箭头的链接才会打开浏览器。</p>
       <div class="row">${button('startQQGuide','打开配置教程','book','primary')}${link('platform')}${link('guide','link')}</div>`);
  }
  return {controls, body, help, refresh, refreshNext, afterSave, scrollToQQField, actions:{
    openGuideLink, toggleQQGuide, qqGuideJump, returnQQGuide,
    qqGuideTest:()=>document.querySelector('[data-action="test"][data-value="qq"]')?.click(),
    qqGuideSave:()=>{if (qqCheck==='passed' && pendingQQ()) return saveAll();},
    qqGuideConnect:()=>{if (qqProgress().stage==='offline') return connect();},
    startQQGuide:()=>{if (page!=='qq') go('qq');showStep(0);},
    qqGuideStep:value=>showStep(Number(value)),
  }};
})();
