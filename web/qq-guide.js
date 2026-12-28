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
        '点右上方的 <b>QQ 开放平台</b>，在浏览器确认域名是 <b>q.qq.com</b>，选「QQ 登录」。',
        '手机 QQ 点 <b>＋ → 扫一扫</b>，扫电脑上的登录码并确认。首次使用按提示注册，绑定管理员 QQ。',
        '电脑点 <b>机器人 → 去创建或管理我的 QQ 机器人</b>。看到「我的机器人」列表就可以继续。',
      ],
      question:'已经注册，或网页要求认证？',
      answer:'用原管理员 QQ 登录。若要求验证邮箱或主体，按腾讯页面提示在官网完成。工作台不需要你的 QQ 密码、验证码或身份证信息。',
    },
    {
      name:'创建机器人', where:'电脑浏览器', title:'给自己建一个私聊机器人',
      instructions:[
        '点下方 <b>机器人管理</b>。如果回到首页，先用管理员 QQ 扫码登录，再选「机器人 → 去创建或管理我的 QQ 机器人」。',
        '在「我的机器人」点 <b>＋ 创建机器人</b>，填写昵称和简介并创建。已有机器人就点它的卡片，记住头像和昵称。',
        '看到「设置 AI 服务」时选 <b>手动绑定参数</b>。密钥若只显示一次，先保存在密码管理器中，保留网页，按第 3 步填写。<b>下一步只翻页，不保存。</b>',
      ],
      question:'只看到了 AppID 和 AppSecret？',
      answer:'先留在这页，按第 3 步填好两项凭据，再在网页点「稍后连接」。快速创建页可能直接把机器人加进手机消息列表。现在显示离线也正常。',
    },
    {
      name:'获取凭据', where:'浏览器 → 工作台', title:'把两项凭据填到下方同名输入框',
      instructions:[
        '点下方 <b>机器人管理</b>，用管理员 QQ 登录。打开机器人卡片，点 <b>开发设置 → AppID 接入凭证</b>。创建页「手动绑定参数」里也可能显示这两项。',
        '<b>AppID</b> 填机器人的数字编号，别填自己的 QQ 号。<b>AppSecret</b> 填同一机器人的密钥，旧版 Token 不能代替它。',
        '<b>不要把 AppSecret 发到 QQ 或截图分享。</b> 填好后点顶部「返回第 3 步」，继续设置私聊。保持工作台打开，到第 5 步再保存。',
      ],
      question:'密钥显示为星号怎么办？',
      answer:'按腾讯提示验证管理员身份并查看。工作台显示「已保存，留空不变」时，同一 AppID 可留空。重置密钥会让依赖旧密钥的服务失效。',
      jump:['field-appId','去填凭据'],
    },
    {
      name:'设置私聊', where:'电脑 + 手机 QQ', title:'接收私聊，找到聊天窗口',
      instructions:[
        '在 <b>开发设置 → 事件订阅与回调地址</b> 选 <b>WebSocket</b>。切换前确认没有其他服务在用，再点「保存并切换接入方式」。无需填写回调地址。',
        '若有事件列表，勾选「单聊事件」里的 <b>C2C 消息事件</b>。没有列表可继续。IP 白名单为空可先跳过，已限制时核对本机的公网出口 IPv4。',
        '用管理员 QQ 在消息列表找机器人。找不到就去网页的 <b>服务范围 → 好友（私聊）</b>，用手机 QQ 扫机器人的名片码。',
      ],
      question:'提示不在体验范围，或只看到快速创建页？',
      answer:'点「机器人管理」回到首页时，先用管理员 QQ 扫码登录，再选「机器人 → 去创建或管理我的 QQ 机器人」。管理员可先直接测试。换了自己的另一个 QQ 时，可在「开发设置 → 开发体验号设置」添加。快速创建页若已能打开私聊，可直接用默认长连接尝试下一步。无需公开上架或建群。',
    },
    {
      name:'连接工作台', where:'QQ Codex', title:'先测试，再保存并连接',
      instructions:[
        '核对下方 AppID 和 AppSecret。接收方式选 <b>WebSocket 长连接</b>，接入环境保持 <b>常规入口</b>。',
        '点 <b>测试 QQ 凭据</b>。看到「检查通过」后关闭提示，再点右上角 <b>保存更改</b>。测试本身不保存，也不会发消息。',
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
      question:'没有回复，或想确认 Codex 也能工作？',
      answer:'没回复时先看「任务与状态 → 收到事件」的数值，再核对机器人、接入方式和配对码。首次使用默认「示例」项目时，可发「请只读当前项目的验收.txt，只回复电台呼号。不要修改文件。」预期为 Q7-LANTERN。这一步会使用 Codex 额度。',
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
      '打开手机 QQ，按头像和昵称找到刚才的机器人。<b>不用再次绑定</b>，也不用清除原来的密钥。',
      '在它的私聊里发「<b>怎么用</b>」。收到中文帮助，说明这次收发正常。此消息不会调用 Codex。',
      '想从 QQ 继续本机的历史对话？到 <b>项目与权限</b> 开启「允许查看历史会话」，选好会话范围后保存。保持工作台运行。',
    ],
  };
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
      status:current===4 || (current===5 && copy!==verify) ? progress.tip : ''};
  }
  function refresh() {
    if (!expanded || !$('qqGuideTitle')) return;
    const {title,list,status} = guidance();
    // Do not replace the form, an expanded FAQ or a focused control on a status update.
    if ($('qqGuideTitle').textContent!==title) {
      $('qqGuideTitle').textContent=title;
      $('qqGuideInstructions').innerHTML=list;
    }
    if ($('qqGuideStatus').textContent!==status) $('qqGuideStatus').textContent=status;
  }
  function content() {
    const step = steps[current], {title,list,status}=guidance();
    return `<div class="guideMenu"><ol aria-label="QQ 机器人配置步骤">${steps.map((s,i)=>
      `<li><button data-action="qqGuideStep" data-value="${i}" ${i===current?'aria-current="step"':''}><span>${i+1}</span>${s.name}</button></li>`).join('')}</ol>
      ${link('guide','link')}</div>
      <div class="guideContent">
        <div class="row"><h3 id="qqGuideTitle" tabindex="-1">${title}</h3>${tag(step.where,'gray')}</div>
        <div id="qqGuideStatus" role="status">${esc(status)}</div>
        <ol id="qqGuideInstructions">${list}</ol>
        <details><summary>${step.question}</summary><p>${step.answer}</p></details>
        <div class="row guideActions">
          ${step.jump ? button('qqGuideJump',step.jump[1],'down',current===steps.length-1?'primary':'') :
            current===0 ? button('qqGuideStep','已有机器人，去找凭据','','link','2') : link('bots')}
          ${current===2?link('bots','link'):''}
          <div class="flex"></div>
          ${current ? button('qqGuideStep','上一步','','',String(current-1)) : ''}
          ${current<steps.length-1 ? button('qqGuideStep','下一步','right','primary',String(current+1)) : button('toggleQQGuide','收起教程')}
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
  function help() {
    return panel('QQ 机器人配置教程','book',
      `<p class="help">第一次用 QQ 开放平台？按六步完成注册、创建、连接和私聊绑定。教程可以离线阅读，点带箭头的链接才会打开浏览器。</p>
       <div class="row">${button('startQQGuide','打开配置教程','book','primary')}${link('platform')}${link('guide','link')}</div>`);
  }
  return {controls, body, help, refresh, afterSave, scrollToQQField, actions:{
    openGuideLink, toggleQQGuide, qqGuideJump, returnQQGuide,
    startQQGuide:()=>{if (page!=='qq') go('qq');showStep(0);},
    qqGuideStep:value=>showStep(Number(value)),
  }};
})();
