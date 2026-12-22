import { TASKS, RANKS, ACHIEVEMENTS } from './catalog.js';
import { followUp, achievementPresentation } from './presentation.js';
import { ruleDraft } from './director.js';
import { reviewAvailability } from './engine.js';

export const ATTRIBUTES=[
  {id:'insight',name:'洞察',symbol:'◉',hint:'见闻与来源查证'},
  {id:'reason',name:'推演',symbol:'◇',hint:'解析与研究判断'},
  {id:'craft',name:'实作',symbol:'⌘',hint:'动手验证与复现'},
  {id:'spark',name:'灵感',symbol:'✧',hint:'连接旧知识'},
];
export function attributes(current){
  const points={insight:0,reason:0,craft:0,spark:0};
  for(const entry of current.complete){
    const kind=entry.task.kind;
    const attribute=kind==='glimpse'?'insight':kind==='practice'?'craft':kind==='fusion'?'spark':kind==='project'&&entry.data.slot==='p1'?'insight':'reason';
    points[attribute]+=entry.xp;
  }
  return ATTRIBUTES.map(attribute=>{
    const value=Math.min(20,1+Math.floor(Math.sqrt(points[attribute.id]/6)));
    const floor=6*(value-1)**2,ceiling=6*value**2;
    return {...attribute,value,points:points[attribute.id],remaining:value===20?0:ceiling-points[attribute.id],progress:value===20?1:(points[attribute.id]-floor)/(ceiling-floor)};
  });
}
export function tutorialStage(current){
  if(current.rankIndex>0)return 4;
  if(current.awards.has('A01'))return 3;
  if(current.complete.length)return 2;
  if(current.tasks.some(task=>!task.archived))return 1;
  return 0;
}
export function questBoard(current){
  const active=current.tasks.findLast(task=>!task.archived&&!current.done.has(task.id));
  const latest=current.complete.filter(entry=>current.done.has(entry.task.id)&&!entry.task.archived)
    .sort((left,right)=>right.clock-left.clock)[0]?.task;
  const finished=current.tasks.filter(task=>current.done.has(task.id)&&!task.archived);
  const next=RANKS[current.rankIndex+1];
  const records=[];
  records.push(active?{id:'main',track:'主线',title:active.title,text:active.kind==='project'?`第 ${(current.entries.get(active.id)||[]).filter(entry=>!entry.data.slot.startsWith('r')).length+1} 步 · 接着上次的线索`:'继续你已经接取的探索',action:'continue',taskId:active.id,reward:active.kind==='project'?((current.entries.get(active.id)||[]).length===4?12:24):TASKS[active.kind].xp}
    :{id:'main',track:'主线',title:latest?'让一条知识成为作品':'从一个问题开始',text:latest?`围绕「${latest.title}」做一次最小验证。`:'选一个此刻真正想弄懂的问题。',action:'draft',draft:latest?ruleDraft(`用「${latest.title.slice(0,110)}」做一个最小案例`):ruleDraft('认识一个你感兴趣的新工具')});
  records.push({id:'side',track:'支线',title:latest?'再问一个为什么':'五分钟的好奇',text:latest?`从「${latest.title}」找出一个尚未解开的疑问。`:'认识一个陌生概念，留下用途和边界。',action:'draft',draft:ruleDraft(latest?`简单了解「${latest.title.slice(0,110)}」的一处使用限制`:'5分钟了解一个陌生概念')});
  if(next){
    const follow=followUp(current);
    const ready=current.proofReady.has(next.id);
    const draft=follow||(!current.awards.has('A01')?ruleDraft('完成一项带来源的见闻'):ruleDraft(next.rule,{kind:current.rankIndex>=4?'project':'analysis',career:'research',prompt:next.rule}));
    const pending=current.tasks.findLast(task=>!task.archived&&!current.done.has(task.id)&&task.title===draft.title);
    records.push({id:'rank',track:'晋升',title:next.name,text:ready?'代表成果已存，继续积累经验即可晋升。':next.rule,
      action:ready?'career':pending?'continue':'draft',draft,taskId:pending?.id,badge:next.id});
  }else records.push({id:'rank',track:'全收集',title:'万象全鉴',text:'回到成就录，寻找尚未点亮的印记。',action:'achievements'});
  records.push({id:'special',track:'特殊',title:'两条知识，一次新联系',text:finished.length>=2?'任选两条已完成的知识，提出想法并验证。':`图鉴已有 ${finished.length}/2 条完成记录，集齐后开启。`,action:'fusion',locked:finished.length<2,missing:Math.max(0,2-finished.length),reward:30});
  return records;
}
export function homePlan(current,selectedTaskId='',now=Date.now()){
  const cards=questBoard(current);
  const active=current.tasks.filter(task=>!task.archived&&!current.done.has(task.id)).reverse();
  const task=active.find(item=>item.id===selectedTaskId)||active[0]||null;
  const rank=cards.find(card=>card.id==='rank');
  const focus=task?{id:'main',title:task.title,action:'continue',taskId:task.id}:
    current.awards.has('A01')&&rank?.action==='draft'?rank:cards[0];
  const alternatives=cards.filter(card=>card.id!==focus.id&&!card.locked&&card.action!=='continue');
  let review=null;
  for(const item of current.tasks){
    if(item.archived||!current.done.has(item.id))continue;
    const available=reviewAvailability(current,item.id,now);
    if(available.allowed&&(!review||available.next<review.next))review={taskId:item.id,title:item.title,next:available.next};
  }
  return {focus,task,others:active.filter(item=>item.id!==task?.id),alternatives,locked:cards.filter(card=>card.locked),review};
}
export function settlement(before,after,taskId,slot){
  const task=after.tasks.find(item=>item.id===taskId);
  const entry=(after.entries.get(taskId)||[]).find(item=>item.data.slot===slot);
  const previous=attributes(before),next=attributes(after);
  return {
    task,entry,xp:Math.max(0,after.xp-before.xp),level:after.level.level,
    levelUp:after.level.level>before.level.level,rankUp:after.rankIndex>before.rankIndex?after.rank.name:null,
    badges:ACHIEVEMENTS.filter(item=>after.awards.has(item.id)&&!before.awards.has(item.id)),
    stats:next.filter((item,index)=>item.value>previous[index].value).map(item=>({...item,from:previous.find(old=>old.id===item.id).value})),
    knowledgeNew:!before.done.has(taskId)&&after.done.has(taskId),
  };
}
const GROUP_ORDER={glimpse:['B','C','E','S'],analysis:['D','E','C','B','S'],practice:['F','S','E','C'],project:['D','C','S','E'],fusion:['F','E','S','C']};
export function reviewCandidates(current,task){
  const groups=GROUP_ORDER[task.kind];
  const next=RANKS[current.rankIndex+1];
  const possible=ACHIEVEMENTS.filter(item=>item.id!=='A01'&&!current.awards.has(item.id)&&!current.proofReady.has(item.id)&&!achievementPresentation(item,current).hidden);
  possible.sort((left,right)=>{
    const score=item=>item.id===next?.id?-1:groups.indexOf(item.id[0])<0?99:groups.indexOf(item.id[0]);
    return score(left)-score(right);
  });
  return possible.map(({id,title,rule})=>({id,title,rule}));
}
