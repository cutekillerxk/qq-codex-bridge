// Exercise the app's real settings, Windows DPAPI, owner database, QQ SDK and
// WebSocket restart. Only the WebView host and Tencent endpoints are local doubles.
import assert from 'node:assert/strict';
import { existsSync, mkdtempDisposableSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { QQBot } from '@tencent-connect/qqbot-nodejs';
import { appId, appSecret, attachGateway, c2c, fakeQQ, until } from './fixtures/qq.ts';

export async function verifyOnboarding(browser, root, files) {
  const temp=realpathSync(tmpdir());
  using profile=mkdtempDisposableSync(join(temp,'qq-onboarding-'));
  assert.equal(dirname(realpathSync(profile.path)),temp);
  assert.match(basename(profile.path),/^qq-onboarding-[\w-]+$/);
  // This is the last suite in the UI test process. Bind config paths before
  // the first service import and abort before initialization if already bound.
  process.env.QQ_CODEX_HOME=profile.path;
  process.env.CODEX_HOME=join(profile.path,'codex');
  delete process.env.QQBOT_APP_SECRET;
  delete process.env.QQBOT_APP_ID;
  const { configDir,configPath }=await import('../src/config.ts');
  assert.equal(configDir,profile.path);
  assert.equal(configPath,join(profile.path,'settings.json'));
  const { DesktopService }=await import('../src/desktop.ts');
  const mock=await fakeQQ(), gateway=attachGateway(mock,false);
  const errors=[], links=[];
  let page, service, pulse, checks=0;
  const start=async()=>{
    page=await browser.newPage({viewport:{width:960,height:610},locale:'zh-CN',serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    page.on('pageerror',error=>errors.push(error.name));
    await page.route('**/*',route=>{
      const url=new URL(route.request().url()), name=url.pathname.slice(1);
      if (url.origin==='https://app.qqcodex.local' && files.has(name)) return route.fulfill({path:join(root,'web',name)});
      errors.push('unexpected network request');
      return route.abort();
    });
    service=new DesktopService(()=>{
      pulse??=setTimeout(()=>{
        pulse=undefined;
        if (!page.isClosed()) void page.evaluate(()=>window.notifyChange?.()).catch(()=>{});
      },30);
    },settings=>new QQBot({...mock.options,appId:settings.appId,appSecret:settings.secret}));
    service.initialize();
    await page.exposeFunction('desktopCall',async ({id,method,params})=>{
      if (!id) return;
      if (method==='openGuideLink') { links.push(params); return {id,ok:true,result:true}; }
      if (method==='test') checks++;
      try {
        const result=await service.dispatch(method,params);
        if (JSON.stringify(result)?.includes(appSecret)) errors.push('secret returned to WebView');
        return {id,ok:true,result};
      } catch (error) { return {id,ok:false,error:error.message}; }
    });
    await page.addInitScript(()=>{
      let listener;
      window.notifyChange=()=>listener?.({data:{event:'change'}});
      window.chrome.webview={
        addEventListener:(_,fn)=>{listener=fn;},
        postMessage:request=>{if (request.id) void window.desktopCall(request).then(data=>listener({data}));},
      };
    });
    await page.goto('https://app.qqcodex.local/index.html');
    await page.locator('#pageTop h1').waitFor();
  };
  const stop=async()=>{
    if (page && !page.isClosed()) await page.close();
    await service?.close();
    clearTimeout(pulse);
    pulse=undefined;
  };
  const click=selector=>page.locator(selector).click();
  const focus=()=>page.evaluate(()=>document.activeElement.id);
  const step=n=>click('.guideMenu li:nth-child('+n+') button');
  const shown=(selector,hasText)=>page.locator(selector).filter({hasText}).waitFor();
  const test='[data-action="test"][data-value="qq"]', save='#saveButtons [data-action="save"]';
  const jump='[data-action="qqGuideJump"]';
  const present=async()=>assert.equal(await page.locator('.pairCode').count(),0);
  try {
    await start();
    const id=page.locator('#field-appId'), secret=page.locator('#field-secret');
    await shown('#saveButtons','待配置');
    assert.ok(await page.locator('#connection [data-action="toggle"]').isDisabled());
    await click('#setupGuide button');
    await shown('#qqGuideTitle','用自己的 QQ 登录');
    await click('#qqGuideToggle');
    await click(test);
    await shown('#qqError','AppID');
    assert.equal(await focus(),'field-appId');
    await click('#qqError button');
    await shown('#qqGuideTitle','AppID 和 AppSecret');
    await click('#qqGuide [data-value="bots"]');
    assert.deepEqual(links,[{target:'bots'}]);
    await click('#qqGuide summary');
    await click(jump);
    assert.equal(await focus(),'field-appId');
    await id.fill('QQ号');
    await click(save);
    await shown('#qqError','数字');
    await id.fill(appId);
    await click(test);
    await shown('#qqError','AppSecret');
    await shown('#pairBox','一次性配对指令');
    assert.doesNotMatch(await page.locator('#pairBox').innerText(),/原机器人/);
    assert.equal(await focus(),'field-secret');
    await secret.fill('a b c d e');
    await click(test);
    await shown('#qqError','空格');
    assert.equal(checks,0);
    await secret.fill(appSecret);
    await click('#qqGuideReturn');
    assert.equal(await focus(),'qqGuideTitle');
    assert.equal(await page.locator('#qqGuide details[open]').count(),1);
    assert.ok(await secret.inputValue()===appSecret);
    await step(4);
    await step(5);
    await click(jump);
    assert.equal(await focus(),'field-transport');
    // Reject an insecure gateway response. Then test valid credentials without
    // creating a settings file, connecting a socket, or delivering a message.
    await click(test);
    await shown('#toast','没有获得可用的 QQ 网关');
    await shown('#qqTestNote','检查未通过');
    await click('#toast button');
    mock.probeOnly(true);
    await click('#qqGuide [data-action="qqGuideTest"]');
    await shown('#modal','检查不会保存设置');
    await click('[data-action="okDialog"]');
    await shown('#qqTestNote','还未保存');
    await shown('#qqGuideTitle','检查通过，再点一下「保存更改」');
    assert.doesNotMatch(await page.locator('#qqGuideInstructions').innerText(),/点「测试 QQ 凭据」/);
    await shown('#pairBox','凭据检查通过');
    assert.equal(checks,2);
    assert.ok(!existsSync(configPath));
    assert.equal(gateway.identify.length,0);
    assert.equal(mock.sent.length,0);
    mock.probeOnly(false);
    await click('#qqGuide [data-action="qqGuideSave"]');
    await until(()=>gateway.identify.length===1);
    await shown('#qqGuideStatus','正在连接');
    await shown('.guideMenu [aria-current]','绑定账号');
    assert.ok(!readFileSync(configPath,'utf8').includes(appSecret));
    assert.ok(service.info().draft.hasSecret);
    assert.equal(await secret.inputValue(),'');
    await present();
    assert.ok(await page.locator('#pairBox [data-action="pair"]').isDisabled());
    await assert.rejects(service.dispatch('pair'),/QQ 已连接/);
    gateway.ready();
    await shown('#qqGuideStatus','QQ 已连接');
    await shown('#qqGuideTitle','绑定自己的 QQ');
    await shown('#qqGuideInstructions','12 位配对码');
    await click(jump);
    assert.equal(await focus(),'pairBox');
    const code=page.locator('.pairCode');
    const original=await code.innerText();
    assert.ok(/^\/绑定 [A-F0-9]{12}$/.test(original));
    await id.fill('12349999');
    await present();
    await shown('#pairBox','已隐藏');
    assert.match(await secret.getAttribute('placeholder'),/新 AppID/);
    await click(test);
    await shown('#qqError','AppSecret');
    assert.equal(checks,2);
    await click('[data-action="undo"]');
    assert.ok(await code.innerText()===original);
    await page.locator('[data-key="sandboxQQ"]').selectOption('true');
    await present();
    await page.locator('[data-key="sandboxQQ"]').selectOption('false');
    assert.ok(await code.innerText()===original);
    await click('[data-action="undo"]');
    gateway.terminate();
    await until(()=>gateway.identify.length===2);
    await shown('#qqGuideStatus','正在连接');
    await present();
    assert.ok(!service.state().pair);
    gateway.ready();
    await code.waitFor();
    await click('#pairBox [data-action="pair"]');
    await until(()=>!original.endsWith(service.state().pair?.value??''));
    await page.waitForFunction(old=>document.querySelector('.pairCode')?.innerText!==old,original);
    gateway.send(c2c('pair-screen',await code.innerText()));
    await until(()=>mock.sent.length===1);
    assert.match(mock.sent[0].content,/绑定成功/);
    await shown('#qqGuideTitle','已绑定主人');
    await shown('#qqGuidePractice','Q7-LANTERN');
    assert.equal(await page.locator('#qqGuidePractice code').count(),2);
    assert.ok(await page.locator(jump).isHidden());
    await present();
    await assert.rejects(service.dispatch('pair'),/已绑定/);
    await secret.fill('another-test-only');
    assert.equal(await page.locator('#qqGuidePractice code').count(),0);
    assert.equal(await page.locator('#pairBox [data-action="unbind"]').count(),0);
    await click('[data-action="undo"]');
    await shown('#pairBox','已绑定主人');
    await stop();
    await start();
    await until(()=>gateway.identify.length===3);
    gateway.ready();
    await shown('#net','QQ 已连接');
    await click('#nav [data-value="qq"]');
    await shown('#pairBox','已绑定主人');
    await click('#qqGuideToggle');
    await step(5);
    await shown('#qqGuideTitle','工作台已经连上 QQ');
    await step(6);
    await shown('#qqGuideTitle','已绑定主人');
    assert.equal(await page.locator('#field-secret').inputValue(),'');
    assert.ok(mock.credentials()?.clientSecret===appSecret);
    gateway.send(c2c('help-after-restart','怎么用'));
    await until(()=>mock.sent.length===2);
    assert.match(mock.sent[1].content,/查看历史会话/);
    assert.match(mock.sent[1].content,/查看试聊方法/);
    assert.ok(mock.sent.every(m=>m.route==='/v2/users/owner/messages'));
    // A saved, disconnected bot should offer Connect, never Save or re-pair.
    await click('#connection [data-action="toggle"]');
    await shown('#net','QQ 未连接');
    await shown('#qqGuideTitle','先回第 5 步连接 QQ');
    assert.ok(await page.locator(jump).isHidden());
    assert.equal(await page.locator('#qqGuidePractice code').count(),0);
    await present();
    await click('.guideActions [data-action="qqGuideStep"][data-value="4"]');
    await shown('#qqGuideTitle','编号和密钥已经保存');
    await click('#qqGuide [data-action="qqGuideConnect"]');
    await until(()=>gateway.identify.length===4);
    await shown('#qqGuideStatus','正在连接');
    assert.ok(await page.locator('#qqGuideNext button').isDisabled());
    gateway.ready();
    await shown('#qqGuideTitle','工作台已经连上 QQ');
    await click('#qqGuideNext button');
    await shown('#qqGuideTitle','已绑定主人');
    await present();
    assert.equal(mock.sent.length,2);
    assert.deepEqual(errors,[]);
    console.log('首次安装闭环通过 · 隔离配置 / Windows 密钥保护 / 腾讯 SDK 本机网关 / 重连 / 配对 / 重启后私聊帮助');
  } finally {
    await stop();
    gateway.close();
    mock.close();
  }
}
