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

export function achievementPresentation(item, view) {
  const index = RANKS.findIndex(rank => rank.id === item.id);
  const hidden = index > view.rankIndex + 1;
  return hidden
    ? { ...item, title: '后续职业里程碑', rule: '到达前一阶段后，名称和条件会在这里展开。', hidden: true }
    : { ...item, hidden: false };
}

export function recommendation(view) {
  const active = view.tasks.find(task => !task.archived && !view.done.has(task.id));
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
    reason: task ? `因为你正在积累「${task.title}」的相关成果。` : '适合第一次随手探索，不必另外开任务。',
  } : null;
}

export const STAGE_GUIDANCE = [
  '先圈定本卷要回答的问题和截止日期。不是把整个领域一次查完。',
  '沿着原始资料找线索，记下来源与日期。重复转述不等于多份证据。',
  '把不同路线放在同一个问题下比较。先核对条件，再看结果。',
  '写出自己的取舍，留出证据尚不能支持的部分。结论不必完美。',
  '留下本卷的答案、局限和下一步。以后有变化，再开一卷。',
];

export function completionGuidance(task, slot) {
  if (slot.startsWith('r')) return '不看原文回忆，再核对并补全。先尝试，比猜对更重要。';
  if (task.kind === 'project') return STAGE_GUIDANCE[Number(slot[1])];
  if (task.kind === 'fusion') return '说明两条旧知识各贡献了什么，再记录小案例的结果。灵感还不等于成功发明。';
  if (task.kind === 'practice') return '记下输入、实际结果和一次检查。结果不理想也可以结算，别把它改写成成功。';
  return task.prompt || '用自己的话留下一个答案，并注明可靠来源或尚不确定的地方。';
}
