import { ACHIEVEMENTS, RANKS } from './catalog.js';

export function journey(view) {
  const next = RANKS[view.rankIndex + 1] || null;
  return {
    next,
    history: RANKS.filter(rank => view.awards.has(rank.id)),
    hidden: Math.max(0, RANKS.length - view.rankIndex - 2),
    remaining: next ? Math.max(0, next.xp - view.xp) : 0,
    proofSaved: next ? view.proofReady.has(next.id) : false,
    needsFirst: !view.awards.has('A01'),
  };
}

export function followUp(view){
  if(view.rankIndex!==0||!view.awards.has('A01')||view.proofReady.has('A02'))return null;
  const latest=view.complete.filter(item=>!item.task.archived&&item.task.kind==='glimpse'&&item.data.slot==='done')
    .sort((left,right)=>right.clock-left.clock)[0];
  if(!latest)return null;
  return {
    title:`查证：${latest.task.title.slice(0,150)}`,kind:'analysis',career:'intel',
    prompt:`从「${latest.task.title}」里挑一条关键说法，看看另一份独立资料能否证实它。`,
    steps:['选一句会影响你判断的说法','找到两份互不转引的资料，核对时间与原文','写下结论，标出两份资料的分歧'],
    deliverable:'两条独立来源和核对结论。交付时自动记下日期。',
  };
}

export function achievementPresentation(item, view) {
  const index = RANKS.findIndex(rank => rank.id === item.id);
  const hidden = index > view.rankIndex + 1;
  return hidden
    ? { ...item, title: '后续职业里程碑', rule: '到达前一阶段后，名称和条件会在这里展开。', hidden: true }
    : { ...item, hidden: false };
}

export function recommendation(view) {
  const active = view.tasks.findLast(task => !task.archived && !view.done.has(task.id));
  const latest = view.complete.slice().sort((left, right) => Date.parse(right.at) - Date.parse(left.at))[0]?.task;
  const task = active || latest;
  const candidates = {
    glimpse: ['B01', 'C01', 'B04'],
    analysis: ['D03', 'E04', 'C05'],
    practice: ['F02', 'F07', 'F08'],
    fusion: ['F01', 'F02', 'B08'],
    project: ['D01', 'D03', 'D04', 'D06', 'D08'],
  };
  const code = (candidates[task?.kind] || ['B01', 'C01', 'E01']).find(id => !view.awards.has(id));
  return code ? {
    item: ACHIEVEMENTS.find(item => item.id === code),
    reason: task ? `关联探索 · ${task.title}` : '首次见闻',
  } : null;
}

export const STAGE_GUIDANCE = [
  '先圈定问题、检索截止日期和资料取舍标准。',
  '追到原始资料，记下来源与日期，合并同源报道。',
  '把不同路线放在同一个问题下比较。先核对条件，再看结果。',
  '你会选哪条路线？换个条件，选择会变吗？',
  '留下本卷的答案、局限和下一步。以后有变化，再开一卷。',
];

export function completionGuidance(task, slot) {
  if (slot.startsWith('r')) return '先闭卷回忆，再对照原笔记补全。';
  if (task.kind === 'project') {
    const index=Number(slot[1]);
    return task.steps?.[index] ? `${task.steps[index]}\n${index===4?task.deliverable:STAGE_GUIDANCE[index]}` : STAGE_GUIDANCE[index];
  }
  if(task.deliverable) return task.deliverable;
  if (task.kind === 'fusion') return '说明两条旧知识各贡献了什么，再记录小案例的结果。';
  if (task.kind === 'practice') return '记下输入、实际结果和一次检查。';
  return task.prompt || '用自己的话留下一个答案，并注明可靠来源或尚不确定的地方。';
}
