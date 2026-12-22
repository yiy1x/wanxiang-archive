import { ACHIEVEMENTS, CAREERS, RANKS, TASKS, challengeFor } from './catalog.js';
import { draftTask } from './director.js';

const TYPES = new Set(['task.put','slot.put','proof.put','link.put']);
const validId=value=>typeof value==='string'&&/^[a-zA-Z0-9_.-]{1,120}$/.test(value);
const DAY = 86400000;
export const MAX_EVENTS = 20000;
export const emptyState = () => ({ schema: 1, events: [] });
const compare = (left,right) => left.clock - right.clock || (left.id===right.id?0:left.id<right.id?-1:1);
export function validate(state) {
  if (!state || state.schema !== 1 || !Array.isArray(state.events) || state.events.length > MAX_EVENTS) throw new Error('存档格式或大小不支持，请使用万象档案 v1 导出的文件。');
  const seen = new Map();
  for (const event of state.events) {
    if (!event || typeof event.id !== 'string' || event.id.length > 120 || !TYPES.has(event.type) || !Number.isSafeInteger(event.clock) || event.clock < 1 || event.clock > 100000000 || !Number.isFinite(Date.parse(event.at)) || typeof event.device !== 'string' || !event.data || typeof event.data !== 'object') throw new Error('存档含损坏的事件。');
    if (JSON.stringify(event).length > 48000) throw new Error('一条记录过大，请缩短内容。');
    if (seen.has(event.id) && JSON.stringify(seen.get(event.id)) !== JSON.stringify(event)) throw new Error('发现相同编号的不同事件，已停止合并以保护数据。');
    seen.set(event.id,event);
    const data = event.data;
    if (event.type === 'task.put' && (!validId(data.id) || typeof data.kind!=='string' || !Object.hasOwn(TASKS,data.kind) || typeof data.title !== 'string' || !data.title.trim() || data.title.length > 160 || typeof data.prompt !== 'string' || data.prompt.length > 4000 || !CAREERS.some(item => item.id === data.career) || typeof data.archived!=='boolean' || !Array.isArray(data.parents) || data.parents.length > 8 || data.parents.some(id=>!validId(id)))) throw new Error('任务资料不完整。');
    if (event.type === 'task.put' && ('steps' in data || 'deliverable' in data)) draftTask(data);
    if (event.type === 'slot.put' && (!validId(data.taskId) || typeof data.slot!=='string' || !/^(done|p[0-4]|r[1-3])$/.test(data.slot) || typeof data.active !== 'boolean' || typeof data.note !== 'string' || data.note.length > 12000 || typeof data.source !== 'string' || data.source.length > 3000)) throw new Error('结算记录不完整。');
    if (event.type==='slot.put' && 'answers' in data && (!Array.isArray(data.answers)||data.answers.length>4||data.answers.some(answer=>typeof answer!=='string'||answer.length>1000)))throw new Error('问答记录不完整。');
    if (event.type === 'proof.put' && (!ACHIEVEMENTS.some(item=>item.id===data.code) || typeof data.active !== 'boolean' || !validId(data.taskId) || typeof data.note !== 'string' || data.note.length > 4000)) throw new Error('成就记录不完整。');
    if(event.type==='proof.put'&&'evidenceId' in data&&!validId(data.evidenceId))throw new Error('成就引用记录不完整。');
    if (event.type === 'link.put' && (!validId(data.from) || !validId(data.to) || typeof data.label !== 'string' || data.label.length > 400)) throw new Error('知识关系不完整。');
  }
  return state;
}
export function merge(...states) {
  const events = new Map();
  for (const state of states) {
    validate(state);
    for (const event of state.events) {
      const old = events.get(event.id);
      if (old && JSON.stringify(old) !== JSON.stringify(event)) throw new Error('事件冲突：原档案未被覆盖，请导出备份。');
      events.set(event.id,event);
    }
  }
  return validate({ schema: 1, events: [...events.values()].sort(compare) });
}
export function append(state, type, data, device, now = new Date().toISOString()) {
  validate(state);
  const event = { id: crypto.randomUUID(), type, data, device, at: now, clock: Math.max(0,...state.events.map(item=>item.clock)) + 1 };
  return merge(state, {schema:1, events:[event]});
}
export function nextLevelCost(level) {
  if (level <= 10) return 24 + 6 * (level-1);
  if (level <= 30) return 84 + 4 * (level-10);
  return Math.min(164 + 2 * (level-30),180);
}
export function levelAt(xp) {
  let level = 1, floor = 0;
  while (level < 50 && xp >= floor + nextLevelCost(level)) { floor += nextLevelCost(level); level++; }
  return {level, floor, progress: xp-floor, need: level === 50 ? 0 : nextLevelCost(level)};
}
export function challengeNote(task,slot,answers,crosscheck=false){
  const {questions}=challengeFor(task,slot,crosscheck);
  const parts=answers.map(answer=>answer.trim());
  if(parts.length!==questions.length||parts.some(part=>part.length<2)||new Set(parts).size!==parts.length)return '';
  return questions.map((question,index)=>`${question}\n${parts[index]}`).join('\n\n');
}
export function materialize(state) {
  validate(state);
  const tasks = new Map(), slots = new Map(), proofs = new Map(), links = new Map();
  for (const event of [...state.events].sort(compare)) {
    const data = event.data;
    if (event.type==='task.put') tasks.set(data.id,{...data,event});
    if (event.type==='slot.put') slots.set(`${data.taskId}:${data.slot}`,event);
    if (event.type==='proof.put') proofs.set(data.code,event);
    if (event.type==='link.put') links.set(`${data.from}:${data.to}`,data);
  }
  const complete = [], rejected = [], done = new Map();
  const orderedTasks = [...tasks.values()].sort((left,right)=>compare(left.event,right.event));
  const dependents=new Map(),missing=new Map(),entries=new Map();
  const validSlot=key=>{
    const data=slots.get(key)?.data;
    return data?.active && data.note.trim().length>=4;
  };
  for(const task of orderedTasks){
    if(task.kind==='project'){
      if([0,1,2,3,4].every(index=>validSlot(`${task.id}:p${index}`)))done.set(task.id,true);
    }else if(validSlot(`${task.id}:done`)){
      if(task.kind!=='fusion'){done.set(task.id,true);continue;}
      const parents=new Set(task.parents);
      if(parents.size<2)continue;
      missing.set(task.id,parents.size);
      for(const parent of parents){
        if(!dependents.has(parent))dependents.set(parent,[]);
        dependents.get(parent).push(task.id);
      }
    }
  }
  for(const parent of done.keys()){
    for(const child of dependents.get(parent)||[]){
      const left=missing.get(child)-1;
      missing.set(child,left);
      if(!left)done.set(child,true);
    }
  }
  for (const task of orderedTasks) {
    const count = task.kind==='project' ? 5 : 1;
    const accepted = [];
    for (let index=0; index<count; index++) {
      const slot = task.kind==='project' ? `p${index}` : 'done';
      const event = slots.get(`${task.id}:${slot}`);
      if (!event?.data.active || event.data.note.trim().length<4) break;
      if (task.kind==='fusion' && !done.has(task.id)) break;
      const xp = task.kind==='project' ? (index===4?12:24) : TASKS[task.kind].xp;
      accepted.push({...event, xp, task, key:`${task.id}:${slot}`});
    }
    complete.push(...accepted);
    let lastReview = null;
    if (accepted.length===count) {
      const baseDate = Math.max(...accepted.map(item=>Date.parse(item.at)));
      for (let index=1;index<=3;index++) {
        const event=slots.get(`${task.id}:r${index}`);
        if (!event?.data.active) break;
        const date=Date.parse(event.at);
        if (event.data.note.trim().length<4 || date-baseDate<DAY || (lastReview!==null && date-lastReview<7*DAY)) { rejected.push(event); break; }
        complete.push({...event,xp:6,task,key:`${task.id}:r${index}`});
        lastReview=date;
      }
    }
  }
  const xp=complete.reduce((total,item)=>total+item.xp,0);
  for(const item of complete){
    if(!entries.has(item.task.id))entries.set(item.task.id,[]);
    entries.get(item.task.id).push(item);
  }
  const awards=new Map(), proofReady=new Map();
  for(const [code,event] of proofs) {
    if (event.data.active && entries.has(event.data.taskId) && event.data.note.trim().length>=4 && (!event.data.evidenceId||entries.get(event.data.taskId).some(item=>item.id===event.data.evidenceId))) proofReady.set(code,event);
  }
  for(const item of complete){
    const {slot,answers,note,crosscheck}=item.data;
    if(!answers||challengeNote(item.task,slot,answers,crosscheck===true)!==note)continue;
    const {code}=challengeFor(item.task,slot,crosscheck===true);
    const existing=proofReady.get(code)||proofs.get(code);
    if(!existing||compare(existing,item)<0)proofReady.set(code,item);
  }
  if (complete.some(item=> item.data.source.trim() && item.data.note.trim().length>=4)) awards.set('A01',true);
  let rankIndex=0;
  for(let index=1;index<RANKS.length;index++) {
    if (!awards.has('A01') || xp<RANKS[index].xp || !proofReady.has(RANKS[index].id)) break;
    awards.set(RANKS[index].id,true); rankIndex=index;
  }
  for(const [code,event] of proofReady) if (!code.startsWith('A')) awards.set(code,event);
  const careers=CAREERS.map(career=>{
    const careerXp=complete.filter(item=>item.task.career===career.id).reduce((total,item)=>total+item.xp,0);
    const unlocked=awards.has(career.gate);
    const level=unlocked ? [0,60,150,280,450].filter(threshold=>careerXp>=threshold).length : 0;
    return {...career,xp:careerXp,level,unlocked};
  });
  return {tasks:orderedTasks,complete,entries,done,slots,proofReady,awards,careers,xp,rankIndex,rank:RANKS[rankIndex],level:levelAt(xp),links:[...links.values()],rejected};
}
export function reviewAvailability(view, taskId, now=Date.now()) {
  const completed=view.entries.get(taskId)||[];
  const reviews=completed.filter(item=>item.data.slot.startsWith('r'));
  if(!view.done.has(taskId)) return {allowed:false,reason:'先完成这项探索，再进行间隔复习。'};
  if(reviews.length>=3) return {allowed:false,reason:'本卡三次复习奖励已领取；仍可查看笔记，自主复习。'};
  const base=Math.max(...completed.filter(item=>!item.data.slot.startsWith('r')).map(item=>Date.parse(item.at)));
  const next=reviews.length ? Math.max(...reviews.map(item=>Date.parse(item.at)))+7*DAY : base+DAY;
  return {allowed:now>=next,next,slot:`r${reviews.length+1}`,reason:now>=next?'现在可以闭卷复习。':`可领奖时间：${new Date(next).toLocaleString('zh-CN')}`};
}
