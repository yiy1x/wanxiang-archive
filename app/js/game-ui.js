import { ACHIEVEMENTS, CAREERS, TASKS } from './catalog.js';
import { attributes, questBoard, tutorialStage, settlement, reviewCandidates } from './game.js';
import { askReview, reviewResult, reviewPrompt } from './review.js';
import { ruleDraft } from './director.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const element=id=>document.getElementById(id);
export function attributesHtml(current,compact=false){
  if(compact)return `<button class="stat-ribbon" data-action="navigate" data-page="character" aria-label="查看四象成长详情">${attributes(current).map(attribute=>`<span data-attribute="${attribute.id}"><i aria-hidden="true">${attribute.symbol}</i><span>${attribute.name}</span><b>${attribute.value}</b></span>`).join('')}</button>`;
  return `<section class="attribute-panel" aria-label="角色属性"><div class="attribute-heading"><h2>四象</h2><span>属性随探索成长 · 最高20级</span></div><div class="attribute-grid">${attributes(current).map(attribute=>`<div class="attribute" data-attribute="${attribute.id}"><span class="attribute-icon" aria-hidden="true">${attribute.symbol}</span><div><div class="attribute-label"><strong>${attribute.name}</strong><b>${attribute.value}<small> / 20</small></b></div><progress value="${attribute.value}" max="20" aria-label="${attribute.name} ${attribute.value}级"></progress><span class="attribute-hint">${attribute.hint}${attribute.remaining?` · 还差 ${attribute.remaining} 贡献`:' · 已臻圆满'}</span></div></div>`).join('')}</div></section>`;
}
export function boardHtml(current){
  return `<section class="quest-board"><div class="section-head"><div><h2>委托簿</h2><p class="muted">从你的档案里，找到下一条路。</p></div><button class="quiet-link" data-action="new">自己提出问题</button></div><div class="quest-grid">${questBoard(current).map(card=>`<article class="quest-card quest-${card.id}${card.locked?' quest-locked':''}"><div class="quest-category"><span>${card.track}</span><span aria-hidden="true">${{main:'◈',side:'◇',rank:'⌁',special:'✧'}[card.id]}</span></div><h3>${esc(card.title)}</h3><p>${esc(card.text)}</p><div class="quest-bottom"><span>${card.locked?'等待解锁':card.reward?`+${card.reward} XP`:card.draft?`${TASKS[card.draft.kind].xp} XP${card.draft.kind==='project'?' / 全卷':''}`:'收藏进度'}</span><button class="quiet-link" data-action="board" data-id="${card.id}" ${card.locked?'disabled':''}>${card.locked?`还需 ${card.missing} 条知识`:card.action==='continue'?'继续探索':card.action==='achievements'?'查看成就':card.action==='career'?'查看条件':'查看委托'}</button></div></article>`).join('')}</div></section>`;
}
export function setupGame({view,commit,render,director,toast,confirm,openComplete,newTask}){
  let preference='';
  try{preference=localStorage.getItem('wanxiang-tutorial-v1')||'';}catch{}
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
    if(preference==='dismissed')return '';
    if(!preference&&current.tasks.length)return '';
    if(!preference)return `<section class="invitation"><span class="invitation-mark" aria-hidden="true">✉</span><div><span class="letter-from">新人事务处来信</span><h2>档案馆正在寻找新的求知者。</h2><p>从一条见闻出发，解锁你的首次晋升。</p></div><button class="primary" data-action="tutorial">拆开录用通知</button></section>`;
    const stage=tutorialStage(current);
    if(stage===4)return `<section class="tutorial-strip completed"><span aria-hidden="true">✧</span><div><strong>新手篇章完成</strong><p>你已成为观测者，接下来由你选择探索方向。</p></div><button class="quiet-link" data-action="dismiss-guide">收起指南</button></section>`;
    const labels=['领取第一份委托','带回你的发现','给收获补上来源','完成一次独立查证'];
    const descriptions=['写一句想了解什么，预览后接取。','去找资料或做一次尝试，再点「记录收获」。','补记一份有原始来源的见闻，点亮第一枚印记。','去委托簿接取晋升任务，核对两个独立来源。'];
    return `<section class="tutorial-strip"><span class="tutorial-number">${stage+1}<small>/4</small></span><div><strong>${labels[stage]}</strong><p>${descriptions[stage]}</p></div><button class="quiet-link" data-action="guide-step">${stage===0?'领取委托':stage===1?'记录收获':stage===2?'开启见闻':'查看晋升委托'}</button><button class="icon-button" data-action="dismiss-guide" aria-label="收起新手指南">×</button></section>`;
  }
  function openCard(id){
    const card=questBoard(view()).find(item=>item.id===id);if(!card||card.locked)return;
    if(card.action==='continue')openComplete(card.taskId);
    if(card.action==='draft')director.open(card.draft);
    if(card.action==='career')location.hash='character';
    if(card.action==='achievements')location.hash='achievements';
    if(card.action==='fusion')newTask({title:'',kind:'fusion',career:'research',prompt:'连接两条旧知识，提出一个点子，并用小案例检验。'});
  }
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
    guideHtml,showSettlement,
    review:taskId=>{const entry=(view().entries.get(taskId)||[]).at(-1);if(entry)openReview(entry);},
    action:async(action,id)=>{
      if(action==='tutorial')openTutorial();
      if(action==='dismiss-guide')savePreference('dismissed');
      if(action==='board')openCard(id);
      if(action==='guide-step'){
        const current=view(),stage=tutorialStage(current);
        if(stage===0)openTutorial();
        else if(stage===1){const task=current.tasks.find(item=>!item.archived);if(task)openComplete(task.id);}
        else if(stage===2)director.open(ruleDraft('认识一个新概念并找到原始来源'));
        else if(stage===3)openCard('rank');
      }
    },
  };
}
