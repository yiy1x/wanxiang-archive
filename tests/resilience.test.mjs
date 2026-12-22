import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, append, materialize, merge, validate } from '../app/js/engine.js';
import { GitHubSync } from '../app/js/sync.js';
import * as storage from '../app/js/storage.js';
import { ruleDraft,draftTask } from '../app/js/director.js';

const taskData=(id,kind='glimpse',parents=[])=>({id,kind,title:'测试任务',prompt:'',career:'intel',parents,archived:false});
const slotData=(taskId)=>({taskId,slot:'done',note:'完整测试笔记',source:'原始来源',active:true});
const event=(clock,type,data)=>({id:`event-${clock}`,clock,type,data,at:'2026-12-22T00:00:00Z',device:'fixture'});
test('原型键和非字符串类型不能混入任务或结算',()=>{
  for(const kind of ['constructor','toString','__proto__',['glimpse']])assert.throws(()=>append(emptyState(),'task.put',taskData('task',kind),'test'));
  assert.throws(()=>append(emptyState(),'slot.put',{...slotData('task'),slot:['done']},'test'));
});
test('新委托与旧任务使用相同结算规则，不信任额外XP',()=>{
  const draft=draftTask(ruleDraft('认识工具'));
  let state=append(emptyState(),'task.put',{...taskData('task'),...draft,xp:9999},'test');
  state=append(state,'slot.put',slotData('task'),'test');
  assert.equal(materialize(state).xp,12);
  assert.equal(materialize(state).entries.get('task').length,1);
  state.events[0].data.steps=['字'.repeat(301)];assert.throws(()=>validate(state));
});
test('两万事件上限、逆序依赖长链、孤环均有界解析',()=>{
  const events=[];
  const add=(type,data)=>events.push(event(events.length+1,type,data));
  for(let index=9999;index>=0;index--){
    const kind=index<2?'glimpse':'fusion';
    add('task.put',taskData(`task-${index}`,kind,index<2?[]:[`task-${index-1}`,'task-0']));
    add('slot.put',slotData(`task-${index}`));
  }
  const started=performance.now();
  const state={schema:1,events};const view=materialize(state);
  assert.equal(view.done.size,10000);assert.equal(view.xp,24+9998*30);
  const elapsed=performance.now()-started;
  assert.ok(elapsed<4000,`20k events took ${elapsed}ms`);
  assert.throws(()=>append(state,'slot.put',slotData('task-0'),'test'));
  const cycle={schema:1,events:[event(1,'task.put',taskData('root')),event(2,'slot.put',slotData('root')),event(3,'task.put',taskData('left','fusion',['right','root'])),event(4,'task.put',taskData('right','fusion',['left','root'])),event(5,'slot.put',slotData('left')),event(6,'slot.put',slotData('right'))]};
  assert.equal(materialize(cycle).xp,12);
});
test('相同Lamport时钟使用与地区无关的编号排序，合并满足交换、结合、幂等',()=>{
  const first={schema:1,events:[{...event(1,'task.put',taskData('task')),id:'Z-id'}]};
  const second={schema:1,events:[{...event(1,'task.put',{...taskData('task'),archived:true}),id:'a-id'}]};
  const third={schema:1,events:[event(2,'slot.put',slotData('task'))]};
  assert.deepEqual(merge(first,second,third),merge(third,second,first));
  assert.deepEqual(merge(merge(first,second),third),merge(first,merge(second,third)));
  assert.deepEqual(merge(first,first),first);
  assert.equal(materialize(merge(first,second)).tasks[0].archived,true);
});
test('断开前未发送的云上传不再执行，内存凭证清空',async()=>{
  let release,entered,writes=0;
  const ready=new Promise(resolve=>entered=resolve);
  const gate=new Promise(resolve=>release=resolve);
  const client=new GitHubSync({owner:'test',repo:'vault',token:'synthetic-token',password:'synthetic-password',fetcher:async(url,options)=>{
    if(!url.includes('contents'))return Response.json({private:true});
    if(options.method==='PUT'){writes++;return Response.json({});}
    entered();await gate;return new Response('',{status:404});
  }});
  const request=client.sync(()=>emptyState(),()=>{});
  await ready;client.close();release();await assert.rejects(request);
  assert.equal(writes,0);assert.equal(client.token,'');assert.equal(client.password,'');
});
test('配额失败保留原存档和恢复快照，同样内容不重复写',context=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const values=new Map();let writes=0,fail='';
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>values.get(key)||null,
    setItem:(key,value)=>{writes++;if(key===fail)throw new DOMException('quota','QuotaExceededError');values.set(key,value);},
  }});
  context.after(()=>{if(original)Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage;});
  const first=append(emptyState(),'task.put',taskData('first'),'fixture');storage.save(first);
  const before=writes;storage.save(first);assert.equal(writes,before);
  const next=append(first,'task.put',taskData('next'),'fixture');
  fail='wanxiang-state-v1';assert.throws(()=>storage.save(next),/空间不足/);
  assert.deepEqual(storage.load(),first);assert.deepEqual(JSON.parse(storage.lastBackup()),first);
  fail='';storage.save(next);assert.deepEqual(storage.load(),next);
});
