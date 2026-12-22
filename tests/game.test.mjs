import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState,append,materialize } from '../app/js/engine.js';
import { attributes,questBoard,tutorialStage,settlement,reviewCandidates,homePlan } from '../app/js/game.js';
import { reviewInput,reviewResult,askReview } from '../app/js/review.js';

const task={id:'first',title:'一种新工具',kind:'glimpse',career:'intel',prompt:'',parents:[],archived:false};
const note='这是一个新工具，可以整理笔记，但不能核验原始来源。';
const fresh=()=>append(emptyState(),'task.put',task,'test');
const finish=state=>append(state,'slot.put',{taskId:'first',slot:'done',note,source:'官方资料',active:true},'test');
const input={task:{title:task.title,kind:task.kind},note,source:'官方资料',codes:['B01','C01']};
const suggestion={code:'B01',status:'ready',quote:'可以整理笔记，但不能核验原始来源',reason:'说明了用途与边界。',missing:''};
test('四象1–20，重复结算不膨胀，无日期或休息惩罚',()=>{
  assert.deepEqual(attributes(materialize(emptyState())).map(item=>item.value),[1,1,1,1]);
  const state=finish(fresh()),current=materialize(state);
  assert.deepEqual(attributes(current).map(item=>item.value),[2,1,1,1]);
  assert.deepEqual(attributes(current),attributes(materialize(finish(state))));
  assert.equal(attributes({...current,complete:[{...current.complete[0],xp:999999}]}).every(item=>item.value<=20),true);
  const revoke=append(state,'slot.put',{...state.events.at(-1).data,active:false},'test');
  assert.equal(attributes(materialize(revoke))[0].value,1);
});
test('新手阶段依据真实记录，不点任命就送经验',()=>{
  assert.equal(tutorialStage(materialize(emptyState())),0);
  assert.equal(tutorialStage(materialize(fresh())),1);
  assert.equal(tutorialStage(materialize(finish(fresh()))),3);
});
test('四类委托、特殊解锁、当前和下一职业，无未来剧透',()=>{
  const initial=questBoard(materialize(emptyState()));
  assert.equal(initial.length,4);assert.equal(initial[3].locked,true);
  assert.equal(initial[2].title,'观测者');assert.equal(JSON.stringify(initial).includes('万象之主'),false);
  let state=finish(fresh());
  state=append(state,'task.put',{...task,id:'second'},'test');
  state=append(state,'slot.put',{...state.events[1].data,taskId:'second'},'test');
  const current=materialize(state);assert.equal(questBoard(current)[3].locked,false);
  const active=materialize(fresh());assert.equal(questBoard(active)[0].taskId,'first');
});
test('首页一次一项，已选任务保持，无重复当前建议',()=>{
  let state=fresh();state=append(state,'task.put',{...task,id:'second',title:'另一个问题'},'test');
  const current=materialize(state);
  assert.equal(homePlan(current).task.id,'second');
  const plan=homePlan(current,'first');assert.equal(plan.task.id,'first');assert.equal(plan.others[0].id,'second');
  assert.equal(plan.alternatives.some(card=>card.taskId==='first'),false);
  assert.equal(plan.alternatives.some(card=>card.locked),false);
  state=append(state,'task.put',{...task,archived:true},'test');
  assert.equal(homePlan(materialize(state),'first').task.id,'second');
});
test('无在途任务时指向可接晋升；终阶不捏造未来任务',()=>{
  const current=materialize(finish(fresh()));
  assert.equal(homePlan(current).focus.id,'rank');
  const ready={...current,proofReady:new Map([['A02',true]])};
  assert.equal(homePlan(ready).focus.id,'main');
  const capped={...current,rankIndex:7};
  const plan=homePlan(capped);assert.equal(plan.focus.id,'main');assert.equal(plan.alternatives.find(card=>card.id==='rank').action,'achievements');
});
test('到期复习只在备选项提供，不打断进行中的探索',()=>{
  const state=finish(fresh()),current=materialize(state),at=Date.parse(state.events.at(-1).at);
  assert.equal(homePlan(current,'',at+3600000).review,null);
  assert.equal(homePlan(current,'',at+86400001).review.taskId,'first');
  const next=append(state,'task.put',{...task,id:'active'},'test');
  const plan=homePlan(materialize(next),'',at+86400001);
  assert.equal(plan.task.id,'active');assert.equal(plan.review.taskId,'first');
});
test('切换后不会把另一个进行中的晋升任务重复列为新方向',()=>{
  let state=finish(fresh());const follow=questBoard(materialize(state)).find(card=>card.id==='rank').draft;
  state=append(state,'task.put',{...task,...follow,id:'rank-task'},'test');
  state=append(state,'task.put',{...task,id:'ordinary'},'test');
  const plan=homePlan(materialize(state),'ordinary');
  assert.equal(plan.others.some(item=>item.id==='rank-task'),true);
  assert.equal(plan.alternatives.some(item=>item.taskId==='rank-task'),false);
});
test('专题当前奖励取有效阶段；查证已归档不继续推荐它',()=>{
  let state=append(emptyState(),'task.put',{...task,kind:'project'},'test');
  for(let index=0;index<4;index++)state=append(state,'slot.put',{taskId:'first',slot:`p${index}`,note:'有效的阶段成果',source:'原始资料',active:true},'test');
  const current=materialize(state);assert.equal(questBoard(current)[0].reward,12);
  state=append(state,'task.put',{...task,kind:'project',archived:true},'test');
  assert.equal(homePlan(materialize(state)).task,null);
});
test('结算列出精确增量，不将副职业贡献重复加XP',()=>{
  const before=materialize(fresh()),after=materialize(finish(fresh()));
  const result=settlement(before,after,'first','done');
  assert.equal(result.xp,12);assert.equal(result.knowledgeNew,true);assert.equal(result.stats[0].name,'洞察');
  assert.equal(result.badges[0].id,'A01');assert.equal(result.rankUp,null);
  assert.equal(reviewCandidates(after,task).some(item=>item.id==='A03'),false);
});
test('AI成果输入白名单，移除档案与奖励字段',()=>{
  const safe=reviewInput({...input,password:'secret',events:['private'],xp:999});
  assert.deepEqual(Object.keys(safe),['task','note','source','codes']);
  for(const malformed of [{...input,codes:['A01']},{...input,codes:['B01','B01']},{...input,note:''},{...input,task:{title:'topic',kind:'constructor'}}])assert.throws(()=>reviewInput(malformed));
});
test('只接受精确引用与候选成就，拒绝发明证据',()=>{
  const raw={summary:'找到一条线索',suggestions:[suggestion],xp:9999};
  assert.equal(reviewResult(raw,input).suggestions[0].code,'B01');assert.equal(reviewResult(raw,input).xp,undefined);
  for(const bad of [{...suggestion,quote:'我已经读过十篇论文'},{...suggestion,code:'A08'},{...suggestion,quote:''},{...suggestion,status:'partial',missing:''}])assert.throws(()=>reviewResult({...raw,suggestions:[bad]},input));
  assert.throws(()=>reviewResult({...raw,suggestions:[suggestion,suggestion]},input));
});
test('真实请求协议只发本次笔记，错误不会伪装AI成功',async()=>{
  let sent;
  const result=await askReview(input,{endpoint:'https://example.com/api/director',token:'test',fetcher:async(url,options)=>{sent=options;return Response.json({review:{summary:'找到线索',suggestions:[suggestion]}});}});
  assert.equal(result.suggestions.length,1);assert.deepEqual(JSON.parse(sent.body),{operation:'review',...input});assert.equal(sent.credentials,'omit');
  await assert.rejects(askReview(input,{endpoint:'https://example.com/api/director',fetcher:async()=>new Response('',{status:503})}),/模型/);
});
test('AI证据绑定具体结算，改写或撤销后不会保留过期成就',()=>{
  let state=finish(fresh());const evidenceId=state.events.at(-1).id;
  state=append(state,'proof.put',{code:'B01',taskId:'first',evidenceId,note:'已确认引用与条件对应',active:true},'test');
  assert.equal(materialize(state).awards.has('B01'),true);assert.equal(materialize(state).xp,12);
  state=finish(state);assert.equal(materialize(state).awards.has('B01'),false);assert.equal(materialize(state).xp,12);
});
