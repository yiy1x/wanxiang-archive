import { ACHIEVEMENTS, CAREERS, TASKS } from './catalog.js';
import { attributes, questBoard, tutorialStage, settlement, reviewCandidates, homePlan } from './game.js';
import { askReview, reviewResult, reviewPrompt } from './review.js';
import { ruleDraft } from './director.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const element=id=>document.getElementById(id);
export function attributesHtml(current,compact=false){
  if(compact)return `<button class="stat-ribbon" data-action="navigate" data-page="character" aria-label="查看四象成长详情">${attributes(current).map(attribute=>`<span data-attribute="${attribute.id}"><i aria-hidden="true">${attribute.symbol}</i><span>${attribute.name}</span><b>${attribute.value}</b></span>`).join('')}</button>`;
  return `<section class="attribute-panel" aria-label="角色属性"><div class="attribute-heading"><h2>四象</h2><span>属性随探索成长 · 最高20级</span></div><div class="attribute-grid">${attributes(current).map(attribute=>`<div class="attribute" data-attribute="${attribute.id}"><span class="attribute-icon" aria-hidden="true">${attribute.symbol}</span><div><div class="attribute-label"><strong>${attribute.name}</strong><b>${attribute.value}<small> / 20</small></b></div><progress value="${attribute.value}" max="20" aria-label="${attribute.name} ${attribute.value}级"></progress><span class="attribute-hint">${attribute.hint}${attribute.remaining?` · 还差 ${attribute.remaining} 贡献`:' · 已臻圆满'}</span></div></div>`).join('')}</div></section>`;
}
function boardReward(card){
  if(card.reward)return `+${card.reward} XP`;
  if(card.action!=='draft')return '';
  return `${TASKS[card.draft.kind].xp} XP${card.draft.kind==='project'?' / 全卷':''}`;
}
function directionRow(card){
  const label={career:'查看条件',achievements:'查看成就',fusion:'连接知识',draft:'查看委托'}[card.action];
  const reward=boardReward(card);
  return `<button class="quest-row quest-${card.id}" data-action="board" data-id="${card.id}">
    <span><strong>${esc(card.title)}</strong><small>${card.track}${reward?` · ${reward}`:''}</small></span>
    <span class="row-action">${label}</span></button>`;
}
function boardHtml(current,{selectedTaskId,guide,fresh,renderTask}){
  const {focus,task,others,alternatives,locked,review}=homePlan(current,selectedTaskId);
  const main=task?renderTask(task,current):fresh?
    `<article class="focus-card fresh-start">
      <span class="focus-label">新人事务处来信</span><h3>你的第一份委托</h3>
      <p>从一个问题出发，带回一条新见闻。</p>
      <div class="focus-actions"><button class="primary" data-action="tutorial">拆开录用通知</button><button class="quiet-link" data-action="new">直接探索</button></div>
    </article>`:
    `<article class="focus-card quest-${focus.id}">
      <span class="focus-label">${focus.id==='rank'?'晋升委托':'推荐委托'} <span>${boardReward(focus)}</span></span>
      <h3>${esc(focus.title)}</h3><p>${esc(focus.text)}</p>
      <button class="primary" data-action="board" data-id="${focus.id}">查看委托</button>
    </article>`;
  return `<section class="quest-board" aria-labelledby="board-heading">
    <div class="section-head"><h2 id="board-heading">委托簿</h2>${guide}</div>
    <div class="focus-slot">${main}</div>
    ${others.length?`<details class="other-quests" id="other-quests"><summary>切换探索 <span>另有 ${others.length} 项</span></summary>
      <div class="quest-rows">${others.map(item=>`<button class="quest-row" data-action="focus-task" data-id="${item.id}"><span><strong>${esc(item.title)}</strong><small>${TASKS[item.kind].name}</small></span><span class="row-action">切换</span></button>`).join('')}</div></details>`:''}
    <details class="other-directions" id="other-directions"><summary>换个方向</summary>
      <div class="quest-rows">${alternatives.map(directionRow).join('')}
      ${review?`<button class="quest-row" data-action="review" data-id="${review.taskId}"><span><strong>${esc(review.title)}</strong><small>复习 · 6 XP</small></span><span class="row-action">闭卷回忆</span></button>`:''}</div>
      ${locked.length?`<p class="locked-direction">知识融合 · 再完成 ${locked[0].missing} 项探索后开启</p>`:''}
    </details></section>`;
}
export function setupGame({view,commit,render,director,toast,confirm,openComplete,newTask}){
  let preference='';
  try{preference=localStorage.getItem('wanxiang-tutorial-v1')||'';}catch{}
  let selectedTaskId='';
  try{selectedTaskId=localStorage.getItem('wanxiang-focus-task-v1')||'';}catch{}
  const preferTask=taskId=>{selectedTaskId=taskId;try{localStorage.setItem('wanxiang-focus-task-v1',taskId);}catch{}};
  let receipt=null,reviewContext=null,reviewOutput=null,request=null,epoch=0;
  const tutorial=element('tutorial-dialog'),resultDialog=element('settlement-dialog'),reviewDialog=element('review-dialog');
  const savePreference=value=>{preference=value;try{localStorage.setItem('wanxiang-tutorial-v1',value);}catch{}render();};
  const openTutorial=()=>{element('tutorial-form').reset();tutorial.showModal();};
  element('tutorial-form').addEventListener('submit',event=>{
    event.preventDefault();const topic=new FormData(event.target).get('topic').trim();if(!topic)return;
    savePreference('active');tutorial.close();director.open(ruleDraft(topic,{kind:'glimpse',career:'intel'}));
  });
  element('tutorial-dismiss').addEventListener('click',()=>{savePreference('dismissed');tutorial.close();});
  function guideHtml(current){
    if(preference!=='active')return '';
    const stage=tutorialStage(current);
    if(stage===4)return '';
    const labels=['领取委托','带回发现','补上来源','独立查证'];
    return `<div class="tutorial-hint"><span>新手 ${stage+1}/4 · ${labels[stage]}</span><button class="icon-button" data-action="dismiss-guide" aria-label="收起新手指南">×</button></div>`;
  }
  function openCard(id){
    const card=questBoard(view()).find(item=>item.id===id);if(!card||card.locked)return;
    if(card.action==='continue')openComplete(card.taskId);
    if(card.action==='draft')director.open(card.draft);
    if(card.action==='career')location.hash='character';
    if(card.action==='achievements')location.hash='achievements';
    if(card.action==='fusion')newTask({title:'',kind:'fusion',career:'research',prompt:'连接两条旧知识，提出一个点子，并用小案例检验。'});
  }
  document.addEventListener('click',event=>{
    const summary=event.target.closest('.quest-board details>summary,#archive-extras>summary');
    if(!summary)return;
    requestAnimationFrame(()=>{
      if(!summary.parentElement?.open)return;
      const bounds=summary.getBoundingClientRect();
      if(bounds.bottom>window.innerHeight*0.7)summary.parentElement.scrollIntoView({block:'start',behavior:'instant'});
    });
  });
  function showSettlement(before,after,taskId,slot){
    receipt=settlement(before,after,taskId,slot);
    const {task,entry,xp,stats,badges,rankUp,levelUp,level,knowledgeNew}=receipt;
    if(!task||!entry)return;
    element('settlement-title').textContent=rankUp?'新的身份，新的视野':task.kind==='project'&&!after.done.has(taskId)?'本步探索完成':'探索完成';
    element('settlement-task').textContent=task.title;
    element('settlement-gains').innerHTML=`<div class="reward-total"><span>探索经验</span><strong>+${xp}<small> XP</small></strong></div><div class="reward-lines"><p><span>${CAREERS.find(career=>career.id===task.career).name}贡献</span><strong>+${xp}</strong></p>${levelUp?`<p><span>成长等级</span><strong>Lv.${level}</strong></p>`:''}${knowledgeNew?'<p><span>知识图鉴</span><strong>+1 条</strong></p>':''}${stats.map(attribute=>`<p><span>${attribute.symbol} ${attribute.name}</span><strong>${attribute.from} → ${attribute.value}</strong></p>`).join('')}</div>${rankUp?`<div class="promotion-ribbon">晋升 · ${rankUp}</div>`:''}`;
    element('settlement-badges').innerHTML=badges.length?`<h3>新印记</h3><div class="reward-badges">${badges.map(badge=>`<span>◇ ${badge.title}</span>`).join('')}</div>`:'<p class="muted">这份发现已收入档案。</p>';
    const next=after.done.has(taskId)?questBoard(after).find(card=>card.id==='rank'):null;
    element('settlement-next').textContent=next?`下一站 · ${next.title}`:after.done.has(taskId)?'返回委托簿，挑一个新问题。':'下一步已在探索台等你。';
    element('settlement-continue').textContent=next?.action==='draft'?'查看晋升委托':'返回探索台';
    element('settlement-continue').dataset.openRank=String(next?.action==='draft');
    element('settlement-review').disabled=!reviewCandidates(after,task).length;
    resultDialog.showModal();
  }
  element('settlement-continue').addEventListener('click',event=>{resultDialog.close();location.hash='explore';if(event.currentTarget.dataset.openRank==='true')openCard('rank');});
  element('settlement-review').addEventListener('click',()=>{resultDialog.close();if(receipt?.entry)openReview(receipt.entry);});
  function invalidate(){epoch++;request?.abort();request=null;element('review-send').textContent='请 AI 识别';}
  function stillCurrent(){
    return reviewContext&&view().entries.get(reviewContext.taskId)?.some(entry=>entry.id===reviewContext.entryId);
  }
  function openReview(entry){
    invalidate();const current=view(),candidates=reviewCandidates(current,entry.task);
    reviewContext={taskId:entry.task.id,entryId:entry.id,input:{task:{title:entry.task.title,kind:entry.task.kind},note:entry.data.note,source:entry.data.source,codes:candidates.map(item=>item.id)}};
    reviewOutput=null;element('review-results').replaceChildren();element('review-import').value='';
    element('review-context').textContent=`「${entry.task.title}」 · 只评审本次 ${entry.data.note.length} 字笔记与来源`;
    element('review-note').textContent=`${entry.data.note}\n\n来源：${entry.data.source||'未填写'}`;
    element('review-status').textContent=candidates.length?director.connected()?'AI 已连接，发送前可核对内容。':'尚未连接模型。也可复制请求，让聊天助手鉴定。':'可识别的候选成就已收集齐。';
    element('review-send').disabled=!candidates.length;
    element('review-copy').disabled=!candidates.length;
    element('review-import-button').disabled=!candidates.length;
    reviewDialog.showModal();
  }
  function showReview(raw){
    if(!stillCurrent())throw new Error('这份收获已修改或撤销，请重新打开档案。');
    reviewOutput=reviewResult(raw,reviewContext.input);
    element('review-status').textContent=reviewOutput.summary;
    element('review-results').innerHTML=reviewOutput.suggestions.length?reviewOutput.suggestions.map(item=>{
      const badge=ACHIEVEMENTS.find(achievement=>achievement.id===item.code);
      return `<article class="review-candidate"><div class="tags"><span class="tag ${item.status==='ready'?'green':''}">${item.status==='ready'?'建议点亮':'还差一步'}</span><small>${item.code}</small></div><h3>${badge.title}</h3><p class="muted">${esc(badge.rule)}</p>${item.quote?`<blockquote>${esc(item.quote)}</blockquote>`:''}<p>${esc(item.reason)}</p>${item.missing?`<p class="review-missing">还缺：${esc(item.missing)}</p>`:''}${item.status==='ready'?`<button class="quiet compact" data-review-code="${item.code}">确认记录这枚成就</button>`:''}</article>`;
    }).join(''):'<p class="muted">这份笔记还没有覆盖新的成就条件，继续探索即可。</p>';
  }
  reviewDialog.addEventListener('close',()=>{if(!reviewDialog.open)invalidate();});
  document.addEventListener('director-connection-changed',()=>{invalidate();if(reviewDialog.open)element('review-status').textContent=director.connected()?'服务已更新，发送前可核对本次内容。':'服务已断开，可复制请求给聊天助手。';});
  element('review-connect').addEventListener('click',()=>director.settings({compose:false}));
  element('review-send').addEventListener('click',()=>{
    if(request){invalidate();element('review-status').textContent='已取消识别。';return;}
    const connection=director.connection();
    if(!connection){director.settings({compose:false});return;}
    if(!stillCurrent()){element('review-status').textContent='这份收获已变更，请重新打开。';return;}
    const context=reviewContext;
    confirm(`将本次笔记、来源和候选成就条件发送给 ${new URL(connection.endpoint).host}。不会发送其他档案或同步凭证。模型调用可能计费。\n\n${context.input.note.slice(0,250)}${context.input.note.length>250?'…':''}`,async()=>{
      const live=director.connection();
      if(!reviewDialog.open||context!==reviewContext||!stillCurrent()||live?.endpoint!==connection.endpoint||live?.token!==connection.token)return;
      invalidate();const version=epoch,controller=new AbortController();request=controller;const timer=setTimeout(()=>controller.abort(),45000);
      element('review-send').textContent='取消识别';element('review-status').textContent='正在核对成果与成就条件…';
      try{const result=await askReview(context.input,{...connection,signal:request.signal});if(version===epoch&&reviewDialog.open)showReview(result);}
      catch(error){if(version===epoch)element('review-status').textContent=error.name==='AbortError'?'评审超时，请重试。':error.message;}
      finally{clearTimeout(timer);if(version===epoch){request=null;element('review-send').textContent='请 AI 识别';}}
    });
  });
  element('review-copy').addEventListener('click',async()=>{
    try{const prompt=reviewPrompt(reviewContext.input);await navigator.clipboard.writeText(prompt);toast('评审请求已复制。');}
    catch{element('review-import').value=reviewPrompt(reviewContext.input);element('review-import').select();toast('请手动复制选中的请求。');}
  });
  element('review-import-button').addEventListener('click',()=>{
    invalidate();try{const raw=element('review-import').value.trim();if(raw.length>24000)throw new Error('结果过长。');showReview(JSON.parse(raw.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')));}
    catch(error){element('review-status').textContent=error instanceof SyntaxError?'请粘贴完整的评审 JSON。':error.message;}
  });
  element('review-results').addEventListener('click',async event=>{
    const button=event.target.closest('[data-review-code]');if(!button||button.disabled)return;
    const item=reviewOutput?.suggestions.find(suggestion=>suggestion.code===button.dataset.reviewCode&&suggestion.status==='ready');
    if(!item)return;button.disabled=true;
    try{
      if(!stillCurrent())throw new Error('原成果已变更，不能记录这条建议。');
      const current=view();if(current.awards.has(item.code)||current.proofReady.has(item.code))throw new Error('这枚成就已有记录。');
      await commit('proof.put',{code:item.code,taskId:reviewContext.taskId,evidenceId:reviewContext.entryId,note:`AI 建议 · 经本人确认\n引用：${item.quote}\n对应条件：${item.reason}`,active:true});
      const after=view();
      button.textContent=after.awards.has(item.code)?'已点亮':after.proofReady.has(item.code)?'成果已存 · 达标后晋升':'原成果已变更，建议未生效';
      if(after.rankIndex>current.rankIndex)element('review-status').textContent=`晋升 · ${after.rank.name}`;
    }catch(error){button.disabled=false;element('review-status').textContent=error.message;}
  });
  return {
    showSettlement,preferTask,
    board:(current,renderTask)=>boardHtml(current,{selectedTaskId,guide:guideHtml(current),fresh:!current.tasks.length&&preference!=='dismissed',renderTask}),
    focusTask:taskId=>{
      const current=view();
      const task=current.tasks.find(item=>item.id===taskId&&!item.archived&&!current.done.has(item.id));
      if(!task)return;
      preferTask(taskId);
      element('other-quests').open=false;render();
      const control=document.querySelector('.focus-slot .primary');control?.focus({preventScroll:true});
      document.querySelector('.quest-board')?.scrollIntoView({block:'start',behavior:'instant'});
    },
    review:taskId=>{const entry=(view().entries.get(taskId)||[]).at(-1);if(entry)openReview(entry);},
    action:async(action,id)=>{
      if(action==='tutorial')openTutorial();
      if(action==='dismiss-guide')savePreference('dismissed');
      if(action==='board')openCard(id);
    },
  };
}
