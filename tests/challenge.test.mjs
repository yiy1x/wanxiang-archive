import test from 'node:test';
import assert from 'node:assert/strict';
import { append,emptyState,materialize,challengeNote } from '../app/js/engine.js';
import { challengeFor } from '../app/js/catalog.js';
import { followUp } from '../app/js/presentation.js';
const addTask=(state,id,kind='glimpse')=>append(state,'task.put',{id,title:kind==='analysis'?'查证：新工具':'新工具',kind,career:'intel',prompt:'',parents:[],archived:false},'test');
function complete(state,id,slot,answers,crosscheck=false){
  const task=materialize(state).tasks.find(item=>item.id===id);
  return append(state,'slot.put',{taskId:id,slot,answers,crosscheck,note:challengeNote(task,slot,answers,crosscheck),source:'测试原始来源',active:true},'test');
}
test('问答直接记录成就，但不增加奖励，也不冒充语义判断',()=>{
  let state=addTask(emptyState(),'first');
  state=complete(state,'first','done',['工具定义','可用场景','不能做的事']);
  const view=materialize(state);
  assert.equal(view.xp,12);assert.equal(view.awards.has('B01'),true);assert.equal(view.awards.has('A01'),true);
  assert.equal(view.proofReady.get('B01').data.taskId,'first');
  assert.equal(challengeNote(view.tasks[0],'done',['相同内容','相同内容','相同内容']),'');
});
test('不完整/不匹配问答不点亮，自由笔记不靠关键词误判',()=>{
  let state=addTask(emptyState(),'task');
  state=append(state,'slot.put',{taskId:'task',slot:'done',answers:['foo','bar','baz'],note:'我是什么，有何用处和边界',source:'',active:true},'test');
  assert.equal(materialize(state).awards.has('B01'),false);
  state=append(state,'slot.put',{taskId:'task',slot:'done',note:'我是什么，有何用处和边界',source:'',active:true},'test');
  assert.equal(materialize(state).awards.has('B01'),false);
});
test('完成见闻后给查证委托，三十六XP和来源答案一起晋升',()=>{
  let state=complete(addTask(emptyState(),'first'),'first','done',['工具定位','适合场景','重要边界']);
  const next=followUp(materialize(state));assert.equal(next.kind,'analysis');assert.match(next.title,/查证：/);
  state=addTask(state,'second','analysis');
  state=complete(state,'second','done',['待核对说法','论文甲及其说法','文档乙及其说法','两个来源一致'],true);
  assert.equal(materialize(state).xp,36);assert.equal(materialize(state).rankIndex,1);
  assert.equal(followUp(materialize(state)),null);
});
test('手工撤回优先于旧问答，重新提交后可以恢复，撤销结算也撤销徽章',()=>{
  let state=complete(addTask(emptyState(),'first'),'first','done',['工具定位','适合场景','重要边界']);
  state=append(state,'proof.put',{code:'B01',taskId:'first',note:'撤回测试',active:false},'test');
  assert.equal(materialize(state).awards.has('B01'),false);
  state=complete(state,'first','done',['新的定位','不同用途','另一边界']);
  assert.equal(materialize(state).awards.has('B01'),true);assert.equal(materialize(state).xp,12);
  const previous=state.events.at(-1).data;
  state=append(state,'slot.put',{...previous,active:false},'test');
  assert.equal(materialize(state).awards.has('B01'),false);assert.equal(materialize(state).xp,0);
});
test('专题逐步成就不发额外XP，缺前置的后续问答仍无效',()=>{
  let state=addTask(emptyState(),'project','project');
  state=complete(state,'project','p4',['已有结论','更强说法','仍缺证据']);
  assert.equal(materialize(state).awards.has('C08'),false);
  state=complete(state,'project','p0',['研究范围','2026-12-22','原始论文','重复资料']);
  assert.equal(materialize(state).awards.has('D01'),true);assert.equal(materialize(state).xp,24);
  assert.equal(materialize(state).awards.has('C08'),false);
  assert.equal(challengeFor({kind:'project'},'p2').code,'D03');
});
test('解析里的高阶成果可先保存，但不会跳过前阶',()=>{
  let state=addTask(emptyState(),'analysis','analysis');
  state=complete(state,'analysis','done',['问题定位','实现方法','适用条件']);
  const view=materialize(state);assert.equal(view.proofReady.has('A03'),true);assert.equal(view.awards.has('A03'),false);assert.equal(view.rankIndex,0);
});
