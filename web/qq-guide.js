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
      name:'登录平台', where:'电脑浏览器和手机 QQ', title:'用自己的 QQ 登录开放平台',
      instructions:[
        '点右上方的 <b>QQ 开放平台</b>。在电脑网页上选 <b>QQ 登录</b>，等二维码出现。用平时的 QQ 号就行。',
        '手机 QQ 点右上角 <b>＋ → 扫一扫</b>，扫电脑上的登录码。确认是 QQ 开放平台，再同意登录。',
        '在网页上点 <b>去创建或管理我的 QQ 机器人</b>。找不到就先点左侧的「机器人」。新标签页里看到「我的机器人」，就可以点下一步了。',
      ],
      question:'又回到了首页，或者网页让我注册，怎么办？',
      answer:'第一次登录可能要登记开发者信息。按网页提示绑定自己的 QQ、验证邮箱。只在腾讯官网填写，工作台用不到 QQ 密码和验证码。登录后回到首页，再点「机器人」。',
    },
    {
      name:'创建机器人', where:'电脑浏览器', title:'给机器人起个在 QQ 里好认的名字',
      instructions:[
        '在「我的机器人」里点 <b>创建机器人</b>。已经有机器人可以直接看第 3 步。',
        '填昵称，比如「晴窗读书助手」。头像可以用默认的，简介可以留空。添加官方机器人小助手是可选的，它只负责发平台通知。',
        '点表单底部的 <b>创建机器人</b>。看到 <b>设置 AI 服务</b> 就留在这页，先别关。跳过推荐的安装教程，显示「离线」也可以继续。',
      ],
      question:'按钮点不了，或者提示「机器人资料不符合平台规范」？',
      answer:'先等列表加载完。进了表单要填昵称，按钮才会亮。如果提交时被退回，检查头像、昵称和简介。可以保留默认头像，换个普通昵称再试。有了 AppID 就不用再建一次。',
    },
    {
      name:'填编号和密钥', where:'浏览器和工作台', title:'AppID 和 AppSecret 在哪里？选一种找法就行',
      instructions:[
        '<b>刚创建</b>　在「设置 AI 服务」页滚到底，点右下角的 <b>查看手动连接参数</b>。看到「收起」就再向下滚，两个复制按钮在下面。',
        '<b>以前建过，或已经关了网页</b>　点下方的 <b>机器人管理</b>，选自己的机器人，打开 <b>开发设置 → AppID 接入凭证</b>。',
        '找到这两项就点 <b>去填写</b>。AppID 是机器人的编号，AppSecret 是它的密钥。分别复制到同名输入框。<b>不要把 AppSecret 发到 QQ。</b>',
        '填好后点上方的「返回第 3 步」，再点「下一步」。第 5 步才保存，先别关工作台。',
      ],
      question:'只看到星号，或者工作台写着「已保存，留空不变」？',
      answer:'网页上的星号会遮住密钥，按腾讯提示验证身份后查看。工作台显示「已保存，留空不变」时，继续用原来的机器人就留空。重置会让旧密钥失效。',
      jump:['field-appId','去填写'],
    },
    {
      name:'打开私聊', where:'手机或电脑 QQ', title:'在 QQ 里找到刚才的机器人',
      instructions:[
        '先点 QQ 头像，确认登录的是创建机器人的账号。浏览器里换了号，手机或电脑 QQ 可能还在用旧号。',
        '在消息列表找 <b>机器人已成功创建</b>。点开通知，看看聊天窗口顶部是不是刚才起的昵称。',
        '就在这里聊。不用点消息里的「去机器人管理页」。先别发消息，回工作台点 <b>下一步</b>。',
      ],
      question:'找不到通知，或者提示不在体验范围？',
      answer:'先搜机器人的昵称。还找不到，点下方「机器人管理」，选机器人，在「服务范围 → 好友（私聊）」用手机 QQ 扫名片码。先用创建机器人的 QQ 试。已经能打开私聊却收不到回复，再按图文教程检查「开发设置 → 事件订阅与回调地址」。',
    },
    {
      name:'连接工作台', where:'电脑工作台', title:'先测试，再保存并连接',
      instructions:[
        '新机器人保持默认的 <b>WebSocket 长连接</b> 和 <b>常规入口</b> 就行，不用填服务器地址。',
        '点 <b>测试 QQ 凭据</b>，看看 AppID 和 AppSecret 能不能用。看到「检查通过」后点「知道了」。手机这时还不会收到消息。',
        '再点 <b>保存更改</b>。等工作台显示「QQ 已连接」，再去绑定自己的 QQ。',
      ],
      question:'检查没通过，先看哪里？',
      answer:'回第 3 步，确认两项都来自同一个机器人。AppID 不能填自己的 QQ 号或网页上的开发者 ID。AppSecret 要复制完整，不能用旧版 Token 代替。如果之前能用，换网络后才失败，再看图文教程里的 IP 白名单。',
      jump:['field-transport','查看连接设置'],
    },
    {
      name:'绑定账号', where:'手机或电脑 QQ', title:'绑定自己的 QQ，之后只有它能给 Codex 发任务',
      instructions:[
        '点 <b>查看私聊绑定</b>，找到以 <b>/绑定</b> 开头的那一行。没看到就点「生成配对码」。',
        '只在自己机器人的私聊里手动输入 <b>/绑定</b>、一个空格和 <b>12 位配对码</b>，一次发出。别直接粘贴，剪贴板里可能还是密钥。',
        '收到「<b>绑定成功</b>」后，发「<b>怎么用</b>」。能看到用法说明，就配好了。',
      ],
      question:'配对码不见了，或者发完没反应？',
      answer:'配对码 10 分钟内有效。「已绑定主人」表示已经成功。还没绑定就点「生成配对码」或「刷新配对码」，只发最新的一行。若仍没回复，去「任务与状态」看「收到事件」有没有增加。',
      jump:['pairBox','查看私聊绑定'],
    },
  ];
  const passed = {
    title:'检查通过，再点一下「保存更改」',
    instructions:[
      '现在点右下角的 <b>保存更改</b>。工作台会记住编号和密钥，下次不用再填。',
      '看到 <b>QQ 已连接</b>，就去第 6 步绑定自己的 QQ。只有「检查通过」时，手机还收不到消息。',
    ],
    question:'保存后怎么知道连上了？',
    answer:'看工作台左下角，或「QQ 连接」卡片底部。如果仍显示「未连接」，点「连接 QQ」。密钥框显示「已保存，留空不变」就不用重填。',
  };
  const connected = {
    title:'工作台已经连上 QQ',
    instructions:[
      '继续用这台电脑上原来的机器人，<b>AppSecret 留空</b>就行。',
      '点 <b>下一步</b> 看绑定状态。已经绑过的账号，可以直接在原来的机器人私聊里发「怎么用」。',
    ],
  };
  const saved = {
    title:'编号和密钥已经保存，点「连接 QQ」就行',
    instructions:['等左下角显示「QQ 已连接」，再点「下一步」。以前绑过的 QQ 不用重新绑定。'],
  };
  const waiting = {
    title:'等工作台连上 QQ',
    instructions:['等几秒，先别改编号和密钥。一直连不上，可以看左侧「运行记录」里的提示。'],
  };
  const reconnect = {
    title:'先回第 5 步连接 QQ',
    instructions:['之前的设置还在。点「上一步」，再点「连接 QQ」。连上后可以在这里查看绑定状态。'],
  };
  const beforePair = {
    title:'先连上 QQ，才会有配对码',
    instructions:['还没填 AppID 和 AppSecret 就点第 3 步。已经填好了，回第 5 步测试并保存。'],
  };
  const verify = {
    title:'已绑定主人，试发「怎么用」',
    instructions:[
      '在刚才的机器人私聊里发「<b>怎么用</b>」。收到用法说明就可以聊天了。这句话由工作台直接回复，不消耗 Codex 额度。',
      '想继续电脑上聊过的话题？先在 <b>项目与权限</b> 打开「允许查看历史会话」并保存，再到 <b>Codex</b> 打开自动连接并保存。',
      '在 QQ 里发「查看历史会话」，选好对话就能接着问。想自动收到电脑上的新回复，看「使用指南」里的推送设置。',
    ],
    question:'收到用法说明了，为什么提问后还没看到答案？',
    answer:'看到「正在执行」时，先等同一编号的「完成」。如果只收到进度，在同一条对话里发「查看结果」，或去工作台的「任务与状态」看结果。不用再绑定。',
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
      <b>想试试 Codex 能不能接着聊？</b>
      <p>在同一私聊里分两次发。看到「正在执行」就等一等，收到「完成」后再发第二条。两条都会用到 Codex 额度。</p>
      ${practice.map(line=>`<code tabindex="0">${esc(line)}</code>`).join('')}
      <p>第一次让 Codex 读示例文件，第二次看它记不记得。两次都应该收到 <b>Q7-LANTERN</b>。</p>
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
    const closed = modal('请在浏览器中打开'+label,'浏览器没有打开。按 Ctrl+C 复制下方网址，粘贴到浏览器地址栏，再按回车。','知道了','',false,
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
    const step = steps[current], {stage, tip} = qqProgress();
    let copy = step;
    if (current===4) {
      if (stage==='draft' && qqCheck==='passed') copy=passed;
      if (stage==='pair' || stage==='bound') copy=connected;
      if (stage==='offline') copy=saved;
      if (stage==='waiting') copy=waiting;
    }
    if (current===5) {
      if (stage==='bound') copy=verify;
      else if (stage==='waiting') copy=waiting;
      else if (stage==='offline') copy=reconnect;
      else if (stage!=='pair') copy=beforePair;
    }
    const faq=copy.question ? copy : steps[4];
    return {title:copy.title, list:copy.instructions.map(s=>`<li>${s}</li>`).join(''),
      question:faq.question, answer:faq.answer, practice:copy===verify && canPractice(),
      status:current>=4 && copy!==verify && copy!==passed ? tip : ''};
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
    if (current===5) $('qqGuide').querySelector('[data-action="qqGuideJump"]').hidden=qqProgress().stage!=='pair';
    if (old.dataset.action===def[0] && old.textContent===def[1] && old.className===def[3]) return;
    const focused=next.contains(document.activeElement);
    next.innerHTML=button(...def);
    if (focused) next.querySelector('button').focus({preventScroll:true});
  }
  function refresh() {
    if (!expanded || !$('qqGuideTitle')) return;
    const {title,list,status,practice,question,answer} = guidance();
    // Do not replace the form, an expanded FAQ or a focused control on a status update.
    if ($('qqGuideTitle').textContent!==title) {
      $('qqGuideTitle').textContent=title;
      $('qqGuideInstructions').innerHTML=list;
      $('qqGuide').querySelector('details summary').textContent=question;
      $('qqGuide').querySelector('details p').textContent=answer;
    }
    if ($('qqGuideStatus').textContent!==status) $('qqGuideStatus').textContent=status;
    const example=$('qqGuidePractice');
    if (example && !!example.firstElementChild!==practice) example.innerHTML=practice?practiceCard():'';
    refreshNext();
  }
  function content() {
    const step = steps[current], {title,list,status,practice,question,answer}=guidance();
    return `<div class="guideMenu"><ol aria-label="QQ 机器人配置步骤">${steps.map((s,i)=>
      `<li><button data-action="qqGuideStep" data-value="${i}" ${i===current?'aria-current="step"':''}><span>${i+1}</span>${s.name}</button></li>`).join('')}</ol>
      ${link('guide','link')}</div>
      <div class="guideContent">
        <div class="row"><h3 id="qqGuideTitle" tabindex="-1">${title}</h3>${tag(step.where,'gray')}</div>
        <div id="qqGuideStatus" role="status">${esc(status)}</div>
        <ol id="qqGuideInstructions">${list}</ol>
        ${current===5?`<div id="qqGuidePractice">${practice?practiceCard():''}</div>`:''}
        <details><summary>${esc(question)}</summary><p>${esc(answer)}</p></details>
        <div class="row guideActions">
          ${step.jump ? `<button data-action="qqGuideJump" class="${current===5?'primary':''}" ${current===5 && qqProgress().stage!=='pair'?'hidden':''}>${icon('down',16)}${step.jump[1]}</button>` :
            current===0 ? button('qqGuideStep','已有机器人，从第 3 步开始','','link','2') : link('bots')}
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
      `<p class="help">第一次用？打开教程，跟着提示建一个自己的 QQ 机器人。已经建过就从第 3 步开始。点带箭头的按钮会打开浏览器。</p>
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
