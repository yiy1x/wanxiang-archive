import test from 'node:test';
import assert from 'node:assert/strict';
import { ACHIEVEMENTS, RANKS } from '../app/js/catalog.js';
import { journey, achievementPresentation, recommendation, completionGuidance } from '../app/js/presentation.js';

const fixture=(rankIndex=0)=>({rankIndex,xp:RANKS[rankIndex].xp,awards:new Map(RANKS.slice(0,rankIndex+1).map(rank=>[rank.id,true])),proofReady:new Map(),tasks:[],complete:[],done:new Map()});
test('只揭晓当前和下一阶，后续名称与条件不泄露到成就展示',()=>{
  for(let index=0;index<8;index++){
    const view=fixture(index),path=journey(view);
    assert.equal(path.next?.id,RANKS[index+1]?.id);
    assert.equal(path.hidden,Math.max(0,6-index));
    const displayed=ACHIEVEMENTS.map(item=>achievementPresentation(item,view));
    assert.equal(displayed.length,60);
    for(let future=index+2;future<8;future++){
      assert.equal(displayed[future].hidden,true);
      assert.notEqual(displayed[future].title,RANKS[future].title);
      assert.notEqual(displayed[future].rule,RANKS[future].rule);
    }
  }
});
test('已存后期证据不提前剧透、不删除，历史只包含已解锁身份',()=>{
  const view=fixture(1);view.proofReady.set('A08',true);
  const path=journey(view);assert.equal(path.history.length,2);
  assert.equal(view.proofReady.has('A08'),true);
  assert.equal(achievementPresentation(ACHIEVEMENTS[7],view).hidden,true);
});
test('终阶不再提供不存在的晋升，第一份成果可作为当下目标',()=>{
  assert.equal(journey(fixture(7)).next,null);
  const fresh=fixture();fresh.awards.clear();assert.equal(journey(fresh).needsFirst,true);
});
test('下一阶经验和成果分别计算，当前积累不被隐藏或改动',()=>{
  const view=fixture();view.xp=12;assert.equal(journey(view).remaining,24);
  view.xp=120;view.proofReady.set('A02',true);
  assert.equal(journey(view).remaining,0);assert.equal(journey(view).proofSaved,true);
});
test('推荐跟随当前任务，而不是始终推第一条成就',()=>{
  const view=fixture();view.tasks=[{id:'p',kind:'project',title:'方法前沿'}];
  assert.equal(recommendation(view).item.id,'D01');
  view.awards.set('D01',true);assert.equal(recommendation(view).item.id,'D03');
  view.tasks[0].kind='practice';assert.equal(recommendation(view).item.id,'F02');
  assert.match(recommendation(view).reason,/方法前沿/);
});
test('专题每一步有不同过程说明，无新奖励、虚构好友或自动判断',()=>{
  const task={kind:'project',prompt:'某课题'};
  const steps=Array.from({length:5},(_,index)=>completionGuidance(task,`p${index}`));
  assert.equal(new Set(steps).size,5);
  assert.match(steps[1],/原始资料/);assert.match(steps[4],/本卷/);
  assert.match(completionGuidance(task,'r1'),/回忆/);
});
