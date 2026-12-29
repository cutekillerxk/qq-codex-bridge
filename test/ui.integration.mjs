// Render our own static workbench against a synthetic host in an isolated, offline
// Chromium context. This test cannot access the user's QQ, WebView profile or files.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const edge = [process.env.QQ_TEST_BROWSER, process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'],'Microsoft','Edge','Application','msedge.exe'),
  process.env.ProgramFiles && join(process.env.ProgramFiles,'Google','Chrome','Application','chrome.exe')].find(path=>path&&existsSync(path));
if (!edge) throw new Error('Set QQ_TEST_BROWSER to a Chromium executable.');
const root=resolve(import.meta.dirname,'..');
const output=join(root,'local','preview');
mkdirSync(output,{recursive:true});
const browser=await chromium.launch({executablePath:edge,headless:true});
const files=new Set(['app.js','icons.js','sessions.js','qq-guide.js','settings.js','app.css','index.html']);
const errors=[];
try {
  const page=await browser.newPage({viewport:{width:1230,height:786},locale:'zh-CN',serviceWorkers:'block'});
  page.on('pageerror',e=>{errors.push(e.message);console.log('UI issue',e.message);});
  page.setDefaultTimeout(6000);
  await page.route('**/*',r=>{
    const url=new URL(r.request().url());
    const name=url.pathname.slice(1);
    if(url.origin==='https://app.qqcodex.local' && files.has(name)) return r.fulfill({path:join(root,'web',name)});
    return r.abort();
  });
  await page.addInitScript(()=>{
    const now=Date.now();
    const names=['电台呼号与会话连续性验证','优化数据导出和错误提示','论文实验数据整理','给实验结果添加对照表格，再检查图例与说明文字的顺序','梳理接口调用日志','重构项目目录和单元测试','整理未完成事项','工作台图标和窗口布局','验证临时权限修复','设计结果汇总流程'];
    const rows=names.map((title,i)=>({id:'s'+i,title,updated:now-[12,50,123,410,590,1500,1800,3000,5550,17000][i]*60000,
      cwd:'D:\\demo\\'+i,project:['示例','数据面板','论文写作','实验报告'][i%4],chatOnly:i%4!==0,active:false}));
    const state={status:'online',connected:true,bound:true,tray:true,version:'2.4.8',logs:[{type:'ok',time:now,text:'QQ 网关已连接'}],
      counts:{delivered:8,received:7,failures:0},
      work:{desktopAvailable:true,desktopState:'ready',viaDesktop:false,autoDesktop:false,project:'示例',cwd:rows[0].cwd,mode:'只读',selected:{id:'s0',title:names[0]},recent:[{id:12,state:'完成',at:now}]}};
    const draft={appId:'12340000',hasSecret:true,sandboxQQ:false,transport:'websocket',webhookPort:8787,
      projects:[{name:'示例',path:rows[0].cwd}],workEnabled:true,localHistory:true,historyScope:'all',sandbox:'read-only',timeoutMinutes:45,
      codexBin:'',model:'',autoConnect:true,autoDesktop:false,minimizeToTray:true};
    const info={state,draft,configDir:'D:\\demo\\QQCodex',program:'D:\\demo\\QQ Codex.exe',sampleDir:rows[0].cwd,node:'v24.16.0',binary:'D:\\demo\\codex.exe',webhookPath:'/qqbot/webhook'};
    let listener;
    state.work.favoriteRevision=0;
    const fresh=location.search==='?fresh';
    if (fresh) {
      Object.assign(state,{bound:false,status:'offline',connected:false,logs:[],counts:{received:0,delivered:0,failures:0}});
      Object.assign(state.work,{desktopState:'offline',recent:[],selected:undefined});
      Object.assign(draft,{localHistory:false,appId:'',hasSecret:false});
      info.binary='D:\\示例安装位置\\codex.exe';
      info.sampleDir=draft.projects[0].path='D:\\QQ-Codex-Bridge\\sample-project';
      // Windows may canonicalize letter case even on a clean, unmodified install.
      state.work.cwd='d:\\qq-codex-bridge\\sample-project';
    }
    window.expirePairing=()=>{
      delete state.pair;
      listener({data:{event:'change'}});
    };
    window.completePairing=()=>{
      state.bound=true;delete state.pair;
      listener({data:{event:'change'}});
    };
    window.practiceTarget=(kind)=>{
      state.work.cwd=kind==='other'?'D:\\练习\\sample-project':info.sampleDir.toLowerCase();
      state.work.viaDesktop=kind==='desktop';
      state.work.needsSelection=kind==='pending';
      state.work.needsProject=kind==='blocked';
      listener({data:{event:'change'}});
    };
    window.qqFavorite=(id,enabled)=>{
      rows.find(row=>row.id===id).favorite=enabled;
      state.work.favoriteRevision++;
      listener({data:{event:'change'}});
    };
    window.setPendingThread=running=>{
      if (running) {
        state.work.selected={id:'waiting',title:'第一轮尚在写入'};
        state.work.active={id:13,started:Date.now(),stage:'正在分析',activity:[]};
      } else {
        rows.unshift({...rows[0],id:'waiting',title:'已写入的第一轮',preview:'溯源测试关键字'});
        delete state.work.active;
        state.work.selected={id:'waiting',title:rows[0].title};
      }
      listener({data:{event:'change'}});
    };
    window.testCalls=[];
    window.receiveFailure=()=>{
      state.counts.received++;state.counts.failures++;state.counts.lastIn=Date.now();
      listener({data:{event:'change'}});
    };
    const externalReplies=new Map();
    window.desktopResponse=(id,text,focus=true)=>{
      const row=rows.find(item=>item.id===id);
      row.updated+=3000;
      externalReplies.set(id,text);
      if (focus) window.dispatchEvent(new Event('focus'));
    };
    window.setDesktopAvailable=enabled=>{state.work.desktopAvailable=enabled;listener({data:{event:'change'}});};
    window.setWaiting=flag=>{state.work.needsSelection=flag;listener({data:{event:'change'}});};
    const existingWork=state.work;
    window.pushState=(mode,label,sent=true)=>{
      state.push=mode?{state:mode,label,lastAccepted:sent && mode==='ready'?Date.now():undefined}:undefined;
      listener({data:{event:'change'}});
    };
    window.projectsUnavailable=flag=>{
      state.work=flag?undefined:existingWork;
      state.unavailableProjects=flag?['示例']:[];
      listener({data:{event:'change'}});
    };
    const host={
      addEventListener(_,callback){listener=callback;},
      postMessage({id,method,params:p}){
        if (!id) return;
        window.testCalls.push({method,p});
        let result;
        switch(method) {
          case 'info':result=info;break;
          case 'state':result=state;break;
          case 'library':result=rows;break;
          case 'selectedEdited':result=rows.find(r=>r.id===p.id)?.updated||0;break;
          case 'detail': {
            const item=rows.find(r=>r.id===p.id);
            const turns=p.cursor?[{user:'初始请求',assistant:'最早的内容',at:now-1800000,status:'completed'}]:[
              {user:'还记得上一轮的电台呼号吗？',assistant:'Q7-LANTERN',at:now-120000,status:'completed'},
              {user:'请只读验收文件，告诉我里面的电台呼号。',assistant:'验收文件中的电台呼号是 **Q7-LANTERN**。',at:now-300000,status:'completed'}];
            if(p.id==='s1' && !p.cursor) turns[0].assistant='<img src=x onerror=alert(1)> 这是一条未执行的文本。';
            result={item,turns,next:p.cursor?undefined:'older',summary:'目标  测试历史会话切换后，Codex 是否保留上下文。\n最近提问  还记得上一轮的电台呼号吗？\n进展  已确认呼号为 Q7-LANTERN。'};
            if (!p.cursor && externalReplies.has(p.id)) {
              const answer=externalReplies.get(p.id);
              turns.unshift({user:'桌面端更新',assistant:answer,at:item.updated,status:'completed'});
              result.summary='进展  '+answer;
            }
            break;
          }
          case 'favorite': {
            const item=rows.find(r=>r.id===p.id && r.cwd===p.cwd);
            if (!item) throw Error('favorite target missing');
            window.qqFavorite(item.id,p.confirm);
            result=p.confirm?'已收藏':'已取消收藏';
            break;
          }
          case 'select': {
            const item=rows.find(r=>r.id===p.id);
            state.work.selected={id:item.id,title:item.title,fork:p.fork};
            state.work.viaDesktop=!!item.autoResume && !p.fork;
            state.work.mode=state.work.viaDesktop?'Codex 桌面端原权限':item.chatOnly?'仅对话':'只读';
            state.work.project=item.project;state.work.cwd=item.cwd;result='已切换到「'+item.title+'」';
            break;
          }
          case 'pair':
            if (!fresh || state.bound || state.status!=='online') throw new Error('Unexpected pairing request');
            state.pair={value:'DEMO00000001'};result=state;break;
          case 'save': {
            const {secret,...saved}=p.draft;
            info.draft={...saved,hasSecret:!!secret||saved.hasSecret};
            if (fresh && secret) Object.assign(state,{status:'online',connected:true,pair:{value:'DEMO00000000'}});
            if (fresh && state.bound && saved.autoDesktop) state.work.desktopState='ready';
            state.work.autoDesktop=!!saved.autoDesktop;
            rows[2].autoResume=state.work.autoDesktop;result=info;break;
          }
          case 'connectDesktop':result='Codex 桌面端已连接。';break;
          case 'openGuideLink':result=!window.noBrowser && ['platform','bots','guide'].includes(p.target);break;
          case 'test': result=p.name==='qq'?'AppID 和 AppSecret 可以用。这次检查没有给 QQ 发消息。':'示例版本 · chatgpt · 示例模型 · readOnly';break;
          case 'folder': result=fresh?'D:\\我的项目\\练习':'D:\\demo\\检验';break;
          case 'desktopLink':state.work.viaDesktop=p.viaDesktop; result='接续方式已更新';break;
          case 'task':result=true;break;
          case 'action':result='已处理';break;
          case 'jobResult':result='#'+p.id+' 完成\n'+'这是长回复。'.repeat(260)+'最后一行 <img src=x>';break;
          case 'connect':case 'disconnect':state.status=method==='connect'?'online':'offline';state.connected=state.status==='online';result=state;break;
          default:result='操作已完成';
        }
        const reply=()=>listener({data:{id,ok:true,result:structuredClone(result)}});
        if (method==='save' && window.delaySave) {window.resumeSave=reply;return;}
        if (method==='test' && window.delayQQCheck && p.name==='qq') { window.heldCheck=reply;return; }
        setTimeout(reply,10);
      },
    };
    if(!window.chrome) window.chrome={};
    Object.defineProperty(window.chrome,'webview',{value:host});
  });
  await page.goto('https://app.qqcodex.local/index.html');
  const action=(which,value)=>page.locator('button[data-action="'+which+'"]'+(value!==undefined?'[data-value="'+value+'"]':'')).first();
  const nav=key=>page.locator('#nav [data-value="'+key+'"]').click();
  const shot=name=>page.screenshot({path:join(output,name+'.png')});
  await page.locator('#summaryButton').waitFor();
  await page.locator('#input').waitFor();
  await shot('chats');
  const beforeSaved=await page.evaluate(()=>{
    const field=document.getElementById('input');
    field.focus();
    field.value='不要因手机操作而丢失草稿';
    field.dispatchEvent(new Event('input'));
    field.setSelectionRange(2,6);
    // The QQ window is in front of the embedded WebView. There is no
    // visible-page polling or focus event to rescue a lost notification.
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    window.qqFavorite('s0',true);
    return window.testCalls.filter(c=>c.method==='detail').length;
  });
  await page.locator('#heading .savedStar').waitFor({timeout:2500});
  await page.locator('.thread.selected .savedStar').waitFor();
  await page.evaluate(()=>window.qqFavorite('s0',false));
  await page.locator('#heading .savedStar').waitFor({state:'detached',timeout:2500});
  assert.deepEqual(await page.evaluate(()=>{
    delete document.hidden;
    const field=document.getElementById('input');
    return [field.value,field===document.activeElement,field.selectionStart,field.selectionEnd,
      window.testCalls.filter(c=>c.method==='detail').length,window.testCalls.filter(c=>c.method==='task').length];
  }),['不要因手机操作而丢失草稿',true,2,6,beforeSaved,0]);
  await page.locator('#input').fill('');
  await action('favorite').click();
  await page.locator('#heading .savedStar').waitFor();
  await action('starred').click();
  assert.equal(await page.locator('.thread').count(),1);
  await page.locator('#when').selectOption('seven');
  assert.equal(await page.locator('.thread').count(),1);
  await shot('favorites');
  await action('favorite').click();
  await page.getByText('收藏夹还是空的',{exact:true}).waitFor();
  await action('resetFilter').click();
  assert.equal(await page.locator('.thread').count(),10);
  assert.equal(await page.locator('#when').inputValue(),'');
  assert.equal(await page.locator('#starred').getAttribute('aria-pressed'),'false');
  assert.equal(await page.locator('.thread').count(),10);
  await page.locator('#search').fill('数据导出');
  assert.equal(await page.locator('.thread').count(),1);
  await action('thread','s1').click();
  await page.getByText('正在预览').waitFor();
  assert.equal(await page.locator('.bubble img').count(),0);
  assert.equal(await page.locator('button[data-action=send]').count(),0);
  await action('older').click();
  await page.getByText('最早的内容').waitFor({timeout:1200}).catch(async e=>{
    console.log('最近请求',await page.evaluate(()=>[window.testCalls.slice(-5),document.querySelector('#toast').textContent]));
    await shot('older'); throw e;
  });
  await action('select').click();
  await page.locator('#input').waitFor();
  await page.locator('#input').fill('测试旧会话');
  await page.locator('#input').press('Enter');
  await page.waitForFunction(()=>window.testCalls.some(x=>x.method==='task'&&x.p.id==='s1'&&x.p.cwd==='D:\\demo\\1'&&x.p.text==='测试旧会话'));
  await action('dismiss').click();
  await action('desktopLink','s1').click();
  await action('cancelDialog').click();
  assert.equal(await page.evaluate(()=>window.testCalls.filter(x=>x.method==='desktopLink').length),0);
  await action('desktopLink','s1').click();
  await action('okDialog').click();
  await page.locator('#foot').getByText('由 Codex 桌面端处理 · 使用原权限',{exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>window.testCalls.some(x=>x.method==='desktopLink'&&x.p.id==='s1'&&x.p.confirm)));
  await action('desktopLink','s1').click();
  await page.getByText('与 QQ 共用当前会话').waitFor();
  await nav('qq');
  assert.equal(await page.locator('#field-secret').inputValue(),'');
  await shot('qq');
  await action('test','qq').click();
  await action('okDialog').click();
  await page.locator('#field-transport').selectOption('webhook');
  assert.equal(await page.locator('#field-webhookPort').inputValue(),'8787');
  await action('undo').click();
  await nav('projects');
  await shot('projects');
  await action('addProject').click();
  await action('folder','1').click();
  await page.waitForFunction(()=>document.querySelector('input[data-project="1"]').value==='检验');
  await nav('codex');
  await page.locator('#field-model').fill('demo-model');
  await page.locator('[data-key=autoDesktop]').check();
  assert.equal(await page.locator('[data-key=pushReplies]').isChecked(),false);
  await page.locator('[data-key=pushReplies]').check();
  await page.evaluate(()=>window.setDesktopAvailable(false));
  await page.getByText(/这台电脑暂时无法使用 Windows/).waitFor();
  assert.equal(await page.locator('#field-model').inputValue(),'demo-model');
  await page.evaluate(()=>window.setDesktopAvailable(true));
  await page.locator('#desktopPanel button[data-action=desktopLink]').waitFor();
  assert.ok(await page.locator('[data-key=autoDesktop]').isChecked());
  assert.ok(await page.locator('[data-key=pushReplies]').isChecked());
  assert.equal(await page.locator('button[data-action=copyDesktopLaunch]').count(),0);
  await action('connectDesktop').click();
  await page.waitForFunction(()=>window.testCalls.some(x=>x.method==='connectDesktop'));
  assert.equal(await page.locator('#field-model').inputValue(),'demo-model');
  await action('save').click();
  await page.waitForFunction(()=>window.testCalls.some(x=>x.method==='save'&&x.p.draft.projects.length===2&&x.p.draft.model==='demo-model'&&x.p.draft.autoDesktop===true&&x.p.draft.pushReplies===true));
  await page.locator('button[data-action=save]:disabled').waitFor();
  await shot('desktop-connect');
  await nav('chats');
  await page.locator('#search').fill('');
  assert.equal(await page.locator('#scopeHint').isVisible(),false);
  await page.evaluate(()=>window.pushState('ready','只推送当前会话的新回复'));
  await page.locator('#heading').getByText('推送中',{exact:true}).waitFor();
  await action('thread','s2').click();
  await page.locator('#heading').getByText('切换后用桌面权限').waitFor();
  assert.equal(await page.locator('#heading').getByText('推送中',{exact:true}).count(),0);
  await action('select').click();
  await page.locator('#foot').getByText('由 Codex 桌面端处理 · 使用原权限',{exact:true}).waitFor();
  await page.locator('#heading').getByText('推送中',{exact:true}).waitFor();
  await page.evaluate(()=>window.pushState('paused','推送已暂停'));
  await page.locator('#heading').getByText('推送已暂停',{exact:true}).waitFor();
  await page.evaluate(()=>window.pushState());
  await page.locator('#heading').getByText('推送已暂停',{exact:true}).waitFor({state:'detached'});
  // The desktop may append a reply while the editor owns focus. Preserve
  // the editor node and selection, as well as a reader's position further up.
  await page.locator('#input').fill('保留尚未提交的草稿');
  await page.evaluate(()=>{
    const input=document.querySelector('#input');
    input.setSelectionRange(2,5);
    window.desktopResponse('s2','桌面端已同步第一轮');
  });
  await page.locator('#turns').getByText('桌面端已同步第一轮',{exact:true}).waitFor();
  assert.ok((await page.locator('#context').innerText()).includes('桌面端已同步第一轮'));
  assert.deepEqual(await page.locator('#input').evaluate(el=>[document.activeElement===el,el.value,el.selectionStart,el.selectionEnd]),
    [true,'保留尚未提交的草稿',2,5]);
  for (const waiting of [true,false]) {
    await page.evaluate(flag=>window.setWaiting(flag),waiting);
    await page.locator('#qqTargetHint').waitFor({state:waiting?'visible':'hidden'});
    assert.deepEqual(await page.locator('#input').evaluate(el=>[document.activeElement===el,el.value,el.selectionStart,el.selectionEnd]),
      [true,'保留尚未提交的草稿',2,5]);
  }
  await page.locator('#turns').evaluate(el=>{el.scrollTop=0;});
  await page.evaluate(()=>window.desktopResponse('s2','桌面端已同步第二轮'));
  await page.locator('#latestUpdate').waitFor();
  assert.equal(await page.locator('#turns').evaluate(el=>el.scrollTop),0);
  assert.ok(!(await page.locator('#turns').innerText()).includes('桌面端已同步第二轮'));
  await action('latest').click();
  await page.locator('#turns').getByText('桌面端已同步第二轮',{exact:true}).waitFor();
  assert.equal(await page.locator('#input').inputValue(),'保留尚未提交的草稿');
  assert.equal(await page.locator('#latestUpdate').count(),0);
  const numReads=()=>page.evaluate(()=>window.testCalls.filter(x=>x.method==='detail'||x.method==='library').length);
  const idleCount=await numReads();
  await page.evaluate(async()=>{await window.checkSelectedUpdate();});
  assert.equal(await numReads(),idleCount);
  await page.evaluate(async()=>{
    window.desktopResponse('s2','保持前台时也更新',false);
    await Promise.all([window.checkSelectedUpdate(),window.checkSelectedUpdate()]);
  });
  await page.locator('#turns').getByText('保持前台时也更新',{exact:true}).waitFor();
  assert.equal(await page.locator('#input').inputValue(),'保留尚未提交的草稿');
  assert.equal(await page.evaluate(()=>window.testCalls.filter(x=>x.method==='task'&&x.p.id==='s2').length),0);
  await page.locator('#input').fill('直接续聊，无需确认');
  await page.locator('#input').press('Enter');
  await page.waitForFunction(()=>window.testCalls.some(x=>x.method==='task'&&x.p.id==='s2'&&x.p.viaDesktop&&x.p.text==='直接续聊，无需确认'));
  assert.equal(await page.evaluate(()=>window.testCalls.filter(x=>x.method==='desktopLink').length),2);
  await page.locator('#net .deskState').click();
  await page.locator('#desktopPanel').waitFor();
  await page.locator('[data-key=autoDesktop]').isChecked().then(checked=>assert.ok(checked));
  assert.equal(await page.locator('[data-page=games], #field-gameKey').count(),0);
  await nav('monitor');await shot('monitor');
  await page.evaluate(()=>window.setWaiting(true));
  await page.locator('#body').getByText('QQ 待选择',{exact:true}).waitFor();
  await page.evaluate(()=>window.setWaiting(false));
  await page.locator('#body').getByText('QQ 待选择',{exact:true}).waitFor({state:'hidden'});
  await page.evaluate(()=>window.receiveFailure());
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('.metrics strong')).map(e=>e.textContent).join(',')==='8,8,1');
  await action('result','12').click();
  await page.locator('#modal .bodyText').filter({hasText:'最后一行 <img src=x>'}).waitFor();
  assert.equal(await page.locator('#modal img').count(),0);
  assert.ok(await page.locator('#modal .bodyText').evaluate(t=>t.scrollHeight>t.clientHeight));
  await action('okDialog').click();
  await nav('codex');
  await page.evaluate(()=>{window.delaySave=true;});
  await page.locator('#field-model').fill('model-a');
  await action('save').click();
  await page.waitForFunction(()=>!!window.resumeSave);
  await page.locator('#field-model').fill('model-b');
  await page.keyboard.press('Control+s');
  await page.evaluate(()=>{window.delaySave=false;window.resumeSave();});
  await page.locator('button[data-action=save]:enabled').waitFor();
  assert.equal(await page.locator('#field-model').inputValue(),'model-b');
  assert.equal(await page.evaluate(()=>window.testCalls.filter(c=>c.method==='save'&&c.p.draft.model==='model-b').length),0);
  await action('save').click();
  await page.waitForFunction(()=>document.querySelector('[data-action=save]')?.textContent.includes('已保存'));
  assert.equal(await page.locator('#field-model').inputValue(),'model-b');
  await nav('help');
  await page.getByText('在 QQ 里这样说',{exact:true}).waitFor();
  await page.getByText('继续上次的论文修改，先检查摘要',{exact:true}).waitFor();
  await shot('natural-chat');
  // Both entry points must stay available after the original owner setup is complete.
  await action('openGuideLink','platform').click();
  await action('openGuideLink','guide').click();
  await action('startQQGuide').click();
  const guide=page.locator('#qqGuide'), toggleGuide=page.locator('#qqGuideToggle');
  await guide.getByRole('heading',{name:'用自己的 QQ 登录开放平台'}).waitFor();
  assert.equal(await page.locator('.setupGuide').count(),0);
  await action('openGuideLink','platform').click();
  await action('openGuideLink','guide').click();
  for (const i of [1,2,3]) {
    await guide.locator('.guideMenu li button').nth(i).click();
    await action('openGuideLink','bots').click();
  }
  assert.deepEqual(await page.evaluate(()=>window.testCalls.filter(c=>c.method==='openGuideLink').map(c=>c.p)),
    ['platform','guide','platform','guide','bots','bots','bots'].map(target=>({target})));
  await toggleGuide.click();
  assert.equal(await guide.isHidden(),true);
  assert.equal(await action('openGuideLink','platform').isVisible(),true);
  await nav('monitor');
  await nav('logs');await nav('help');
  await nav('chats');
  await page.locator('#summaryButton').waitFor();
  await page.evaluate(()=>window.setPendingThread(true));
  await page.getByText('正在处理第一条消息',{exact:false}).waitFor();
  await action('stop').waitFor();
  assert.equal(await page.locator('#input').count(),0);
  await page.evaluate(()=>window.setPendingThread(false));
  await page.locator('#heading h2').filter({hasText:'已写入的第一轮'}).waitFor();
  await page.locator('#input').waitFor();
  await page.evaluate(()=>window.projectsUnavailable(true));
  await page.locator('#turns').getByText('发送已暂停',{exact:true}).waitFor();
  assert.equal(await page.locator('#input').count(),0);
  await page.locator('#turns').getByText('打开项目设置',{exact:true}).click();
  await page.locator('#body').getByText(/项目目录不可用.*示例/).waitFor();
  await page.evaluate(()=>window.projectsUnavailable(false));
  await page.waitForFunction(()=>!!state.work);
  await nav('chats');await page.locator('#input').waitFor();
  await page.locator('#search').fill('溯源测试关键字');
  assert.equal(await page.locator('.thread').count(),1);
  await page.locator('#search').fill('');
  for (const size of [{width:890,height:570},{width:1030,height:680},{width:1550,height:940}]) {
    await page.setViewportSize(size);
    for (const key of ['chats','qq','projects','codex','monitor','help']) {
      await nav(key);
      const overflows=await page.locator('#reader:visible,#main,#listPane:visible,#body:visible,#pageTop:visible').evaluateAll(els=>els.filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.id));
      assert.deepEqual(overflows,[],key+' 水平溢出 '+size.width);
      if (key==='qq') {
        await toggleGuide.click();
        for (let step=0;step<6;step++) {
          await guide.locator('.guideMenu li button').nth(step).click();
          await guide.locator('summary').click();
          const overflow=await page.locator('#body,#qqGuide,.guideContent,.guideActions,.guideMenu').evaluateAll(
            els=>els.filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.id||e.className));
          assert.deepEqual(overflow,[],size.width+' 配置教程 '+step);
        }
        if (size.width===890) await shot('compact-guide');
        await toggleGuide.click();
      }
      if (size.width===890 && key==='chats') await shot('compact');
    }
  }
  await page.setViewportSize({width:1230,height:786});
  await page.goto('https://app.qqcodex.local/index.html?fresh');
  const activeStep=page.locator('.setupGuide [aria-current="step"]');
  await activeStep.filter({hasText:'连接机器人'}).waitFor();
  await shot('onboarding');
  // Screenshots use the shipped UI with only the isolated test host above.
  const guideShot=async (name,locator)=>{
    assert.equal(await page.locator('#field-secret').count() ? await page.locator('#field-secret').inputValue() : '','');
    await locator.screenshot({path:join(output,name+'.png'),animations:'disabled'});
  };
  await toggleGuide.focus();
  await page.keyboard.press('Enter');
  assert.equal(await toggleGuide.getAttribute('aria-expanded'),'true');
  assert.equal(await guide.locator('.guideMenu li').count(),6);
  assert.equal(await page.evaluate(()=>window.testCalls.filter(c=>c.method==='openGuideLink').length),0);
  await page.setViewportSize({width:1230,height:910});
  await guideShot('first-guide',page.locator('#body .panel').first());
  assert.deepEqual(await guide.locator('.guideMenu li button').allTextContents(),
    ['1登录平台','2创建机器人','3填编号和密钥','4打开私聊','5连接工作台','6绑定账号']);
  for (const [i,pattern] of [/扫一扫/,/先别关/,/刚创建[\s\S]*以前建过[\s\S]*不要把 AppSecret 发到 QQ/,/创建机器人的账号[\s\S]*先别发消息/,/检查通过[\s\S]*保存更改/].entries()) {
    await guide.locator('.guideMenu li button').nth(i).click();
    const text=await guide.locator('#qqGuideInstructions').innerText();
    assert.match(text,pattern);
    assert.doesNotMatch(text,/Webhook|白名单|网关|事件订阅|回调地址/);
  }
  await guide.locator('.guideMenu li button').first().click();
  await page.setViewportSize({width:1230,height:786});
  await guide.getByRole('button',{name:'已有机器人，从第 3 步开始'}).click();
  await page.locator('#qqGuideTitle').filter({hasText:'AppID 和 AppSecret'}).waitFor();
  await page.setViewportSize({width:1120,height:630});
  await action('qqGuideJump').click();
  await page.locator('#field-appId').fill('12340000');
  await action('test','qq').click();
  await page.locator('#qqError').filter({hasText:'AppSecret'}).waitFor();
  await page.locator('#qqGuideReturn').waitFor();
  assert.ok(await page.evaluate(()=>{
    const area=document.getElementById('scroll').getBoundingClientRect();
    const group=document.querySelector('#qqGuide + .formGrid').getBoundingClientRect();
    return group.top>=area.top && group.top<=area.top+25 && document.getElementById('connection').getBoundingClientRect().bottom<=area.bottom;
  }));
  await guideShot('first-credentials',page.locator('#page'));
  await action('returnQQGuide').click();
  assert.equal(await page.evaluate(()=>document.activeElement.id),'qqGuideTitle');
  await action('undo').click();
  await page.setViewportSize({width:1230,height:786});
  await guide.locator('.guideMenu li button').first().click();
  const stepTitle=page.locator('#qqGuideTitle');
  const nextStep=guide.getByRole('button',{name:'下一步'});
  const previousStep=guide.getByRole('button',{name:'上一步'});
  for (const expected of ['用自己的 QQ','给机器人起个','AppID 和 AppSecret','找到刚才的机器人','保存并连接']) {
    await stepTitle.filter({hasText:expected}).waitFor();
    if (await nextStep.count()) await nextStep.click();
  }
  assert.equal(await nextStep.count(),0);
  await guide.getByRole('button',{name:'测试 QQ 凭据'}).click();
  await page.locator('#qqError').filter({hasText:'AppID'}).waitFor();
  assert.equal(await page.evaluate(()=>document.activeElement.id),'field-appId');
  await guide.locator('.guideMenu li button').last().click();
  await stepTitle.filter({hasText:'先连上 QQ'}).waitFor();
  assert.equal(await action('qqGuideJump').isHidden(),true);
  assert.match(await guide.locator('#qqGuideInstructions').innerText(),/第 3 步.*第 5 步/);
  assert.equal(await guide.locator('.guidePractice').count(),0);
  await previousStep.click();
  assert.equal(await guide.locator('[aria-current="step"]').innerText().then(s=>s.includes('连接工作台')),true);
  await action('qqGuideJump').click();
  assert.equal(await page.evaluate(()=>document.activeElement.id),'field-transport');
  await toggleGuide.click();
  await nav('codex');
  assert.equal(await page.locator('#field-codexBin').inputValue(),'');
  assert.equal(await page.locator('#field-model').inputValue(),'');
  assert.equal(await page.locator('#field-timeoutMinutes').inputValue(),'45');
  await guideShot('first-codex',page.locator('#body .panel').first());
  await action('test','codex').click();
  await page.getByRole('heading',{name:'检查通过'}).waitFor();
  assert.match(await page.locator('#modal .bodyText').innerText(),/readOnly/);
  await action('okDialog').click();

  // A first-time QQ user starts on the robot page without visiting Codex.
  await page.reload();
  await activeStep.filter({hasText:'连接机器人'}).waitFor();
  assert.equal(await page.locator('#field-appId').inputValue(),'');
  assert.equal(await page.locator('#field-secret').getAttribute('type'),'password');
  assert.equal(await page.locator('#field-transport').inputValue(),'websocket');
  assert.equal(await page.locator('[data-key=sandboxQQ]').inputValue(),'false');
  await page.locator('#field-appId').fill('12340000');
  await page.locator('#field-secret').fill('synthetic-value-never-saved');
  // Never pass a draft to the default browser, even if a malicious target
  // is substituted, the user changes pages, or the native host fails.
  const linkCalls=()=>page.evaluate(()=>window.testCalls.filter(c=>c.method==='openGuideLink').map(c=>c.p));
  const editField=await page.locator('#field-secret').elementHandle();
  await toggleGuide.click();
  await guide.locator('.guideMenu li button').nth(2).click();
  await action('qqGuideJump').click();
  assert.equal(await page.evaluate(()=>document.activeElement.id),'field-appId');
  assert.equal(await editField.evaluate(el=>el===document.querySelector('#field-secret')),true);
  assert.equal(await page.locator('#field-secret').getAttribute('value'),null);
  assert.doesNotMatch(await page.content(),/synthetic-value-never-saved/);
  await action('openGuideLink','platform').click();
  await action('openGuideLink','guide').click();
  await guide.locator('.guideMenu li button').nth(3).click();
  await action('openGuideLink','bots').click();
  assert.deepEqual(await linkCalls(),[{target:'platform'},{target:'guide'},{target:'bots'}]);
  assert.equal(await page.evaluate(()=>window.testCalls.filter(c=>['test','save','pair','task','connect'].includes(c.method)).length),0);
  assert.equal(await page.evaluate(()=>window.testCalls.some(c=>JSON.stringify(c).includes('synthetic-value-never-saved'))),false);
  await page.evaluate(async()=>{
    await settingsActions.openGuideLink('https://example.org/');
    await settingsActions.openGuideLink('constructor');
    window.noBrowser=true;
  });
  assert.equal((await linkCalls()).length,3);
  await action('openGuideLink','platform').click();
  const fallback=page.getByRole('textbox',{name:'QQ 开放平台网址'});
  assert.equal(await fallback.inputValue(),'https://q.qq.com/#/apps');
  assert.equal(await fallback.isEditable(),false);
  assert.ok(await fallback.evaluate(input=>input.selectionStart===0 && input.selectionEnd===input.value.length));
  await action('okDialog').click();
  await nav('help');
  await action('startQQGuide').click();
  await toggleGuide.click();
  assert.equal(await page.locator('#field-appId').inputValue(),'12340000');
  assert.equal(await page.locator('#field-secret').inputValue(),'synthetic-value-never-saved');
  assert.equal(await action('save').isEnabled(),true);
  // Do not apply the status of a completed test to different credentials.
  await toggleGuide.click();
  await guide.locator('.guideMenu li button').nth(4).click();
  await page.evaluate(()=>window.delayQQCheck=true);
  await action('qqGuideTest').click();
  assert.ok(await action('qqGuideTest').isDisabled());
  await page.locator('#field-appId').fill('12341111');
  await page.evaluate(()=>{window.delayQQCheck=false;window.heldCheck();});
  await page.locator('[data-action="test"][data-value="qq"]:not([aria-busy])').waitFor();
  assert.ok(await page.locator('#modal').isHidden());
  assert.doesNotMatch(await page.locator('#qqTestNote').innerText(),/通过/);
  assert.equal(await action('qqGuideSave').count(),0);
  assert.ok(await action('qqGuideTest').isEnabled());
  await page.locator('#field-appId').fill('12340000');
  await action('test','qq').click();
  await page.getByText('AppID 和 AppSecret 可以用。这次检查没有给 QQ 发消息。').waitFor();
  await action('okDialog').click();
  assert.ok(await action('qqGuideSave').isEnabled());
  // Capture the guide alone, never the form containing the synthetic credential.
  assert.equal(await guide.locator('input,textarea').count(),0);
  assert.doesNotMatch(await guide.innerText(),/12340000|synthetic-value-never-saved/);
  await guide.screenshot({path:join(output,'first-connect.png'),animations:'disabled'});
  await toggleGuide.click();
  assert.equal(await page.locator('.pairCode').count(),0);
  await action('save').click();
  await activeStep.filter({hasText:'绑定自己的 QQ'}).waitFor();
  assert.equal(await page.locator('#field-secret').inputValue(),'');
  assert.equal(await page.locator('#field-secret').getAttribute('placeholder'),'已保存，留空不变');
  await page.locator('.pairCode').waitFor();
  await nav('monitor');await nav('qq');
  assert.equal(await page.locator('.pairCode').innerText(),'/绑定 DEMO00000000');
  await guideShot('first-pair',page.locator('.panel').filter({has:page.locator('#pairBox')}));
  await toggleGuide.click();
  await guide.locator('.guideMenu li button').last().click();
  await action('qqGuideJump').click();
  assert.equal(await page.evaluate(()=>document.activeElement.id),'pairBox');
  const pairBox=page.locator('#pairBox');
  await pairBox.getByRole('button',{name:'刷新配对码'}).waitFor();
  await page.evaluate(()=>window.expirePairing());
  const generate=pairBox.getByRole('button',{name:'生成配对码'});
  await generate.waitFor();
  assert.equal(await page.locator('.pairCode').count(),0);
  await generate.click();
  await pairBox.getByRole('button',{name:'刷新配对码'}).waitFor();
  assert.equal(await page.locator('.pairCode').innerText(),'/绑定 DEMO00000001');
  await page.evaluate(()=>window.completePairing());
  await page.locator('#pairBox').getByText('已绑定主人').waitFor();
  assert.match(await stepTitle.innerText(),/已绑定主人，试发「怎么用」/);
  assert.match(await guide.locator('summary').innerText(),/收到用法说明/);
  assert.doesNotMatch(await guide.locator('#qqGuideInstructions').innerText(),/配对码|刷新配对/);
  await toggleGuide.click();
  await activeStep.filter({hasText:'试发消息'}).waitFor();
  await page.locator('#setupGuide').getByRole('button',{name:'试聊示例'}).click();
  await guide.locator('.guidePractice').filter({hasText:'Q7-LANTERN'}).waitFor();
  assert.match(await guide.locator('.guidePractice').innerText(), /正在执行.*完成.*再发第二条/);
  const prompts=guide.locator('.guidePractice code');
  assert.equal(await prompts.count(),2);
  assert.equal(await action('qqGuideJump').isHidden(),true);
  await guideShot('first-practice',guide);
  for (const line of await prompts.all()) {
    await line.focus();
    assert.equal(await page.evaluate(()=>window.getSelection().toString()),await line.innerText());
  }
  await guide.locator('summary').click();
  for (const target of ['other','desktop','pending','blocked']) {
    await page.evaluate(kind=>window.practiceTarget(kind),target);
    await prompts.first().waitFor({state:'detached'});
    await page.evaluate(()=>window.practiceTarget('sample'));
    await prompts.first().waitFor();
    assert.ok(await guide.locator('details').evaluate(el=>el.open));
  }
  assert.equal(await page.evaluate(()=>window.testCalls.filter(c=>c.method==='task').length),0);
  await toggleGuide.click();
  assert.equal(await page.locator('.pairCode').count(),0);
  await page.locator('#pairBox').getByText('已绑定主人').waitFor();
  await page.locator('#setupGuide button[data-value="projects"]').click();
  assert.equal(await page.locator('[data-key=localHistory]').isChecked(),false);
  assert.equal(await page.locator('#field-sandbox').inputValue(),'read-only');
  await page.setViewportSize({width:1120,height:965});
  await action('addProject').click();
  await action('folder','1').click();
  await page.waitForFunction(()=>document.querySelector('input[data-project="1"]').value==='练习');
  await page.locator('#field-historyScope').selectOption('projects');
  await page.locator('[data-key=localHistory]').check();
  await page.locator('#pageTop h1').click();
  await guideShot('first-projects',page.locator('#page'));
  await action('save').click();
  await page.locator('button[data-action=save]:disabled').waitFor();
  await nav('qq');
  await page.locator('#pairBox').getByRole('button',{name:'双向同步与自动推送'}).click();
  await page.getByText('原会话双向同步与自动推送',{exact:true}).waitFor();
  await page.getByRole('button',{name:'连接与推送设置'}).click();
  assert.equal(await page.locator('[data-key=autoDesktop]').isChecked(),false);
  await page.locator('[data-key=autoDesktop]').check();
  assert.equal(await page.locator('[data-key=pushReplies]').isChecked(),false);
  await page.locator('[data-key=pushReplies]').check();
  await action('save').click();
  await page.locator('button[data-action=save]:disabled').waitFor();
  await nav('qq');
  assert.equal(await page.locator('.setupGuide').count(),0);
  await nav('codex');
  await page.locator('#desktopPanel').getByText('已连接',{exact:true}).waitFor();
  await guideShot('first-desktop',page.locator('#desktopPanel .panel'));
  await page.evaluate(()=>window.pushState('ready','只推送当前会话的新回复',false));
  await page.locator('#pushNote').getByText('推送中 · 只推送当前会话的新回复').waitFor();
  assert.ok(await page.locator('[data-key=pushReplies]').isChecked());
  await guideShot('first-push',page.locator('.panel').filter({has:page.locator('#pushNote')}));
  await nav('chats');
  await page.locator('#scopeHint').getByText('仅显示已配置项目 · 示例、练习').waitFor();
  await page.locator('#scopeHint').getByText('调整范围').click();
  assert.equal(await page.locator('#field-historyScope').inputValue(),'projects');
  assert.deepEqual(await page.evaluate(()=>window.testCalls.filter(c=>c.method==='test').map(c=>c.p.name)),['qq','qq']);
  assert.equal(await page.evaluate(()=>window.testCalls.filter(c=>c.method==='save' && c.p.draft.historyScope==='projects' &&
    c.p.draft.localHistory && c.p.draft.sandbox==='read-only' && c.p.draft.projects[1]?.name==='练习').length),2);
  assert.equal(await page.evaluate(()=>window.testCalls.filter(c=>c.method==='task').length),0);
  assert.deepEqual(errors,[]);
  console.log('工作台离线交互通过 · 7 个页面 · 4 种窗口大小 · 六步教程/外链/首次配置/预览/收藏/切换/续聊/长结果/权限');
  await page.close();
  if (process.platform==='win32') {
    const { verifyOnboarding }=await import('./qq-onboarding.integration.mjs');
    await verifyOnboarding(browser,root,files);
  } else console.log('已跳过仅 Windows 支持的密钥保护与首次安装闭环测试。');
} finally { await browser.close(); }
