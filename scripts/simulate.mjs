import { levelAt,nextLevelCost } from '../app/js/engine.js';
import { RANKS } from '../app/js/catalog.js';
const weekdays=day=>day%7<5;
const profiles=[['轻量探索',12,weekdays],['日常稳步',24,weekdays],['积极研学',48,weekdays],['深度冲刺',84,weekdays],['周末学者',18,day=>day%7>=5]];
console.log('精确按周一开始的日历模拟（角色称号仅显示经验资格；还需成果，不是保证晋升时间）');
for(const [name,reward,isActive] of profiles){
  let xp=0;
  const snapshots=[];
  for(let day=0;day<365;day++){
    if(isActive(day))xp+=reward;
    if([1,7,30,90,180,365].includes(day+1))snapshots.push(`${day+1}天:${xp}XP/Lv.${levelAt(xp).level}/经验够A${RANKS.filter(rank=>xp>=rank.xp).length}`);
  }
  console.log(name,snapshots.join(' | '));
}
console.log('等级表',JSON.stringify(Array.from({length:49},(_,index)=>({level:index+1,next:nextLevelCost(index+1)}))));
