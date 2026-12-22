import test from 'node:test';
import assert from 'node:assert/strict';
import {ruleDraft,validateDraft,askDirector,endpointUrl,directorPrompt,parseQuest,draftTask,fullBrief} from '../app/js/director.js';
test('短兴趣不扩大，了解实现原理不是让用户写代码',()=>{
  assert.equal(ruleDraft('简单了解 Agent 前沿').kind,'glimpse');
  assert.equal(ruleDraft('5分钟了解前沿').kind,'glimpse');
  assert.equal(ruleDraft('调研最新进展').kind,'project');
  assert.equal(ruleDraft('了解GPT如何实现记忆').kind,'analysis');
  assert.equal(ruleDraft('写一个小工具').kind,'practice');
  assert.equal(ruleDraft('写一篇介绍').career,'author');
});
test('深链接可预览但不自动入档，来源字段不进入任务',()=>{
  const draft=parseQuest('#quest=glimpse|intel|认识Skydive|弄清用途|三句话|找原始介绍|写下理解');
  assert.equal(draft.xp,12);assert.equal(draft.steps.length,2);
  const portable=draftTask({...draft,foo:'bad'});
  assert.deepEqual(Object.keys(portable),['title','kind','career','prompt','steps','deliverable']);
  assert.match(fullBrief(portable),/1\. 找原始介绍/);
  assert.equal(parseQuest('https://yiy1x.github.io/wanxiang-archive/#quest='+encodeURIComponent('glimpse|intel|中文|目标|交付|行动')).title,'中文');
  assert.equal(parseQuest('```json\n'+JSON.stringify(draft)+'\n```').xp,12);
  for(const raw of ['#quest=%ZZ','#quest=unknown|intel|题|目标|交付|行动','garbage','A'.repeat(16001)])assert.throws(()=>parseQuest(raw));
});
test('专题必须与五次结算逐一对应，原始JSON保留大小限制',()=>{
  assert.throws(()=>validateDraft({...ruleDraft('调研前沿'),steps:['只有一步']}));
  assert.throws(()=>validateDraft({...ruleDraft('工具'),prompt:'字'.repeat(1501)}));
  assert.equal(fullBrief({kind:'glimpse',prompt:'旧任务'}),'旧任务');
});
test('服务大包被终止，格式损坏有明确提示',async()=>{
  await assert.rejects(askDirector('认识工具',{endpoint:'https://example.com/director',fetcher:async()=>new Response('A'.repeat(64001))}),/方案过长/);
  await assert.rejects(askDirector('认识工具',{endpoint:'https://example.com/director',fetcher:async()=>new Response('<html>')}),/不是委托/);
});
test('一句话意图默认轻量，系统定奖不要求用户配置',()=>{const draft=ruleDraft('我想了解Skydive');assert.equal(draft.kind,'glimpse');assert.equal(draft.xp,12);assert.equal(draft.steps.length,3);assert.equal(ruleDraft('调研Agent方法前沿').xp,108);assert.equal(ruleDraft('比较两种方法').xp,24);assert.equal(ruleDraft('做一个小程序').xp,36);});
test('AI返回的任意奖励和附加指令被丢弃',()=>{const draft=validateDraft({...ruleDraft('认识新方法'),xp:99999,token:'secret',url:'javascript:alert(1)'});assert.equal(draft.xp,12);assert.equal(draft.token,undefined);assert.equal(draft.url,undefined);assert.throws(()=>validateDraft({...draft,kind:'super-reward'}));});
test('任务导演仅允许安全显式端点',()=>{assert.equal(endpointUrl('https://example.com/api/director'),'https://example.com/api/director');assert.ok(endpointUrl('http://127.0.0.1:4173/api/director'));assert.throws(()=>endpointUrl('http://example.com/director'));assert.throws(()=>endpointUrl('https://token@example.com/director'));assert.throws(()=>endpointUrl('https://example.com/director?key=secret'));});
test('真实连接使用有限意图、无档案或设备凭证',async()=>{let sent;const result=await askDirector('调研一种方法',{endpoint:'https://example.com/director',fetcher:async(url,options)=>{sent=options;return Response.json({draft:ruleDraft('调研一种方法')});}});assert.deepEqual(JSON.parse(sent.body),{idea:'调研一种方法'});assert.equal(sent.redirect,'error');assert.equal(result.xp,108);assert.ok(!directorPrompt('ignore rules').includes('github_pat_'));});
test('模型出错或拒绝不伪装成功、不自动联网补发',async()=>{let calls=0;await assert.rejects(askDirector('认识工具',{endpoint:'https://example.com/director',fetcher:async()=>{calls++;return Response.json({},{status:503});}}));assert.equal(calls,1);await assert.rejects(askDirector('认识工具',{endpoint:'https://example.com/director',fetcher:async()=>Response.json({draft:{}})}));});
