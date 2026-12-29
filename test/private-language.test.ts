import test from 'node:test';
import assert from 'node:assert/strict';
import { matchTopics, spoken } from '../src/private-language.ts';

test('按日期回看口语问法、收藏及临时改口都在本地处理',()=>{
  for (const phrase of ['昨天有哪些会话？','昨天聊了什么','我们昨天都聊了啥','看看昨天有什么聊天记录']) {
    assert.deepEqual(spoken(phrase),{name:'/历史',period:'昨天'},phrase);
  }
  assert.deepEqual(spoken('这周我们聊过哪些话题'),{name:'/历史',period:'本周'});
  assert.deepEqual(spoken('最近七天有哪些对话'),{name:'/历史',period:'最近7天'});
  assert.equal(spoken('昨天聊了什么是机器学习？'),undefined);
  for (const phrase of ['收藏当前的会话','加入收藏','收藏此会话','收藏起来']) {
    assert.deepEqual(spoken(phrase),{name:'/收藏'},phrase);
  }
  assert.deepEqual(spoken('取消收藏'),{name:'/取消收藏'});
  assert.equal(spoken('取消收藏按钮有问题'),undefined);
  assert.equal(spoken('收藏这个网址'),undefined);
  assert.deepEqual(spoken('切换到第三个，先别切换，等一下'),{name:'/取消选择'});
});

test('口语私聊识别完整的操作请求，包括礼貌表达、中英文标点和手机全角输入',()=>{
  const examples:Record<string,string[]>={
    '/历史':['查看历史会话','列出我的会话','能不能帮我看一下历史会话？','我有哪些会话','看看之前的聊天记录','把最近的会话列出来','历史对话','查看聊天记录','查看历史','最近有哪些会话','看看我的历史'],
    '/详情':['查看详情','看看原文','展开这条会话的详情','回看当前对话','查看聊天原文'],
    '/上下文':['上次聊到哪了','我们上次说到哪儿了？','帮我看看上次聊到哪了','总结一下当前会话','我现在在哪个会话','看看上下文'],
    '/进度':['现在进度怎么样？','完成了吗','当前状态','任务还在跑吗','现在在做什么'],
    '/新建':['新建一个会话','请开个新对话','新开一段聊天','开始新的对话'],
    '/下一页':['下一页','看看下一页'],'/上一页':['上一页','翻到上一页'],
    '/返回':['回到列表','返回会话列表'],'/更早':['更早的消息'],
    '/口语帮助':['怎么用','你能做什么？'],
  };
  for(const [key,phrases] of Object.entries(examples))for(const phrase of phrases)assert.equal(spoken(phrase)?.name,key,phrase);
  for(const phrase of ['切换到第三个','请切到第三条会话吧','切换到第 ３ 个','第三个','就选第三个']){
    assert.deepEqual(spoken(phrase,true),{name:'/切换',arg:'3',by:'position'},phrase);
  }
  for(const [s,n] of [['两个','2'],['十二个','12'],['二十一条','21'],['一百零三条','103']]){
    assert.equal(spoken('切换到第'+s)?.arg,n);
  }
  assert.deepEqual(spoken('继续上次的论文修改'),{name:'/切换',by:'topic',arg:'论文修改'});
  assert.deepEqual(spoken('我要继续上次的论文修改'),{name:'/切换',by:'topic',arg:'论文修改'});
  assert.deepEqual(spoken('继续上次的论文修改，别改文件，只检查 Abstract!'),{name:'/切换',by:'topic',arg:'论文修改',task:'别改文件，只检查 Abstract!'});
  assert.deepEqual(spoken('看看第三个'),{name:'/详情',by:'position',arg:'3'});
  assert.deepEqual(spoken('找一下论文相关的会话'),{name:'/搜索',arg:'论文'});
  assert.deepEqual(spoken('帮我找一下上次关于论文的历史会话'),{name:'/搜索',arg:'论文'});
  assert.deepEqual(spoken('帮我找一下灯塔练习相关的会话'),{name:'/搜索',arg:'灯塔练习'});
  assert.deepEqual(spoken('切换到第三个，不对，先别换'),{name:'/取消选择'});
  assert.deepEqual(spoken('算了',true),{name:'/取消选择'});
  assert.equal(spoken('算了'),undefined);
  assert.deepEqual(spoken('3',true),{name:'/切换',arg:'3',by:'number'});
});

test('普通提问、否定、代码、引用和旧版指令不能触发隐式切换或新任务',()=>{
  const prompts=['3','第三个','继续原会话','继续原来的会话','接着当前的对话','继续','继续修改论文','请继续上次的思路','请继续上次的任务','怎么实现查看历史会话',
    '你能解释下“切换到第三个”是什么意思吗？','“继续上次的论文修改”','不要切换到第三个','不要查看历史会话','/任务 切换到第三个','／任务 查看历史会话',
    '如何切换到第三个？','查看历史会话的代码','查看历史会话失败了怎么办？','切换到第三个是什么意思？','切换到第3行','切换到第三个模型',
    '切换到深色模式','切换到 main 分支','看看第三章','搜索论文并总结','帮我新建一个对话框','新建对话框','换成第三人称写作',
    '你能帮我检查下这个代码吗？','git switch feature','const title = "查看历史会话";','总结这段代码\n切换到第三个'];
  for (const phrase of prompts) assert.equal(spoken(phrase),undefined,phrase);
});

test('话题用本机标题、开场提问和项目匹配，词序、大小写、空格和常见改写可兼容',()=>{
  const row=(title:string,updated=1,preview='',project='')=>({id:title,title,updated,preview,project,active:false});
  for(const title of ['毕业论文修改','论文 · 修改','修改毕业论文','毕业论文润色','论文的第三章修改']) {
    assert.equal(matchTopics([row(title)],'论文修改').unique,true,title);
  }
  assert.equal(matchTopics([row('实验报告',1,'接着上次做论文修改')],'论文修改').unique,true);
  assert.equal(matchTopics([row('验收',1,'','QQ-Codex')],'qqcodex').unique,true);
  assert.equal(matchTopics([row('论文选题')],'论文修改').unique,false);
  assert.equal(matchTopics([row('测量记录')],'论文修改').rows.length,0);
  const hits=matchTopics([row('学位论文修改',1),row('论文修改计划',4)],'论文修改');
  assert.deepEqual(hits.rows.map(r=>r.updated),[4,1]);
  assert.equal(hits.unique,false);
  assert.equal(matchTopics([row('论文修改',2),row('论文修改',4)],'论文修改').unique,false);
  assert.equal(matchTopics([row('论文修改',2),row('论文修改计划',4)],'论文修改').unique,true);
});
