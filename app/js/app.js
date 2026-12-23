import { ACHIEVEMENTS, CAREERS, GROUPS, RANKS, STAGES, TASKS, TEMPLATES, VERSION, challengeFor } from './catalog.js';
import { append, emptyState, materialize, merge, reviewAvailability, challengeNote } from './engine.js';
import * as storage from './storage.js';
import { archivePanel,setupArchive } from './archive-ui.js';
import { GitHubSync } from './sync.js';
import { journey, achievementPresentation, recommendation, completionGuidance } from './presentation.js';
import { setupDirector } from './director-ui.js';
import { fullBrief } from './director.js';
import { setupGame, attributesHtml } from './game-ui.js';
import { setupCloud } from './cloud-ui.js';

const main=document.querySelector('#main');
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const byId=id=>document.getElementById(id);
const date=value=>new Date(value).toLocaleDateString('zh-CN',{month:'short',day:'numeric'});
let state=emptyState(),device='',fatal='',page='explore',search='',group='all',syncClient=null,syncing=false,syncQueued=false,syncTimer=null,connection='未连接云端',installPrompt=null,completionContext=null,proofContext=null,confirmAction=null,toastTimer=null;
try{state=await storage.load();device=storage.deviceId();}catch(error){fatal=error;}
const view=()=>materialize(state);
function toast(message,error=false){
  const box=byId('toast'),target=document.querySelector('dialog[open]:focus-within')||document.querySelector('dialog[open]')||document.body;
  target.append(box);box.textContent=message;box.className=`visible${error?' error':''}`;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>box.className='',4500);
}
function status(message){
  connection=fatal?'存档未打开':message;
  byId('connection-status').textContent=connection;byId('connection-status').title=connection;
  byId('sync-now').hidden=!syncClient||Boolean(fatal);
}
function describeError(error){
  if(error instanceof storage.StorageError&&['changed','corrupt','newer'].includes(error.code)){
    fatal=error;syncClient?.close();syncClient=null;clearTimeout(syncTimer);status('存档未打开');render();
  }
  toast(error?.message||'操作未完成，请重试。',true);
}
async function commit(type,data){
  if(fatal)throw fatal;
  const creatingTask=type==='task.put'&&!data.archived&&!state.events.some(event=>event.type==='task.put'&&event.data.id===data.id);
  state=await storage.atomicUpdate(current=>{
    if(type==='slot.put'&&data.active&&materialize(current).entries.get(data.taskId)?.some(item=>item.data.slot===data.slot))throw new Error('这一步已经结算，未重复计分。请查看档案。');
    return append(current,type,data,device);
  });
  if(creatingTask)game.preferTask(data.id);
  render();cloud.dirty();scheduleSync();
}
function scheduleSync(delay=1800){if(!syncClient||fatal)return;clearTimeout(syncTimer);syncTimer=setTimeout(()=>synchronize(),delay);}
async function synchronize(){
  if(fatal)return;
  if(!syncClient){if(page!=='settings')location.hash='settings';return;}
  if(syncing){syncQueued=true;return;}
  if(!navigator.onLine){status('离线 · 已保存在本机');return;}
  clearTimeout(syncTimer);syncing=true;syncQueued=false;status('正在加密同步…');
  const client=syncClient;
  cloud.syncing(client);
  let pending=state;
  try {
    const result=await client.sync(async()=>merge(pending,state,await storage.loadForSync(client)),combined=>{pending=merge(pending,combined);});
    if(client!==syncClient)return;
    state=await storage.atomicUpdate(current=>client===syncClient?merge(current,state,pending):current);
    if(client!==syncClient)return;
    const pendingChanges=state.events.length>result.count;
    status(pendingChanges?'本机已保存 · 等待同步':`已同步 · ${new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}`);
    render();
    await cloud.synced(client,pendingChanges);
    if(pendingChanges)syncQueued=true;
  } catch(error) {
    if(client!==syncClient)return;
    try{state=await storage.atomicUpdate(current=>client===syncClient?merge(current,state,pending):current);render();}catch(saveError){describeError(saveError);}
    if(client!==syncClient)return;
    status(error.code==='network'?'无法连接云端 · 本机已保存':'同步未完成 · 本机记录保留');
    await cloud.failed(client,error);
    if(error.code==='network'&&client===syncClient&&navigator.onLine&&!document.hidden)scheduleSync(15000);
    else describeError(error);
  }
  finally{syncing=false;if(syncQueued)scheduleSync();}
}
function progress(value,max,label){return `<progress max="${max||1}" value="${Math.min(value,max||1)}" aria-label="${esc(label)}"></progress>`;}
function rankOrbit(current, showNext=page!=='character'){
  const ratio=current.level.need?current.level.progress/current.level.need:1;
  return `<div class="profile-orbit"><div class="orbit-art"><svg viewBox="0 0 160 160" aria-hidden="true"><circle cx="80" cy="80" r="68" fill="none" stroke="#e4edf1" stroke-width="6"/><circle cx="80" cy="80" r="68" fill="none" stroke="#1d4e6e" stroke-width="6" stroke-linecap="round" pathLength="100" stroke-dasharray="${Math.round(ratio*100)} 100" transform="rotate(-90 80 80)"/><circle cx="80" cy="80" r="53" fill="none" stroke="#b5c8d2" stroke-width="1" stroke-dasharray="2 7"/><path d="M80 4v16M80 140v16M4 80h16M140 80h16" stroke="#8caab9" stroke-width="1.5"/></svg><div class="level">${current.level.level}<small>成长等级</small></div></div><div><div class="rank-name">${current.rank.name}</div>${progress(current.level.progress,current.level.need,'等级经验进度')}<div class="xp-line">${current.level.need?`${current.level.progress} / ${current.level.need} XP`:`圆满 · 余韵 +${current.level.progress} XP`}</div>${showNext?`<div class="rank-next">${current.rankIndex<7?`下一身份：${RANKS[current.rankIndex+1].name}`:'你的体系仍在继续生长。'}</div>`:''}</div></div>`;
}
function empty(title,text,action='new'){return `<div class="empty"><div class="empty-mark" aria-hidden="true">✧</div><h3>${esc(title)}</h3><p>${esc(text)}</p>${action?`<button class="primary" data-action="${action}">开始一次探索</button>`:''}</div>`;}
function taskCard(task,current){
  const entries=current.entries.get(task.id)||[],stage=entries.length;
  const earned=entries.reduce((sum,item)=>sum+item.xp,0);
  const project=task.kind==='project',type=TASKS[task.kind];
  const next=project?(stage===4?12:24):type.xp;
  const goal=project?task.steps?.[stage]||completionGuidance(task,`p${stage}`):task.deliverable||task.prompt||type.hint;
  return `<article class="task-card">
    <div class="tags"><span class="tag">${type.name}${project?` ${stage+1}/5`:''}</span><span class="tag green">+${next} XP</span></div>
    <h3>${esc(task.title)}</h3><p>${esc(goal)}</p>
    ${project?`<div class="budget">${progress(earned,type.xp,'课题进度')}<span>${earned} / ${type.xp} XP</span></div>`:''}
    <div class="task-actions"><button class="quiet-link" data-action="detail" data-id="${task.id}">查看档案</button><button class="primary compact" data-action="complete" data-id="${task.id}">${project?STAGES[stage]:'记录收获'}</button></div>
  </article>`;
}
function explore(current){
  const returning=current.complete.length>0,rec=recommendation(current);
  return `<section class="hero ${returning?'hero-returning':''}" aria-label="角色概况">
    <div class="sky-profile"><h1>万象档案馆 <span>第一卷</span></h1>${rankOrbit(current)}</div>
    <button class="hero-career" data-action="navigate" data-page="character">职业详情 ›</button>
  </section>
  ${attributesHtml(current,true)}${game.board(current,taskCard)}
  <details class="disclosure exploration-menu" id="archive-extras"><summary>成就线索与常用委托</summary>
    ${rec?`<div class="compact-clue"><span>◇ ${rec.item.title}</span><button class="quiet-link" data-action="proof" data-id="${rec.item.id}">查看条件</button></div>`:''}
    <div class="template-rows">${TEMPLATES.map((template,index)=>`<button class="quest-row" data-action="template" data-index="${index}"><span><strong>${template.title}</strong><small>${TASKS[template.kind].xp} XP${template.kind==='project'?' / 全卷':''}</small></span><span class="row-action">查看委托</span></button>`).join('')}</div>
    ${current.complete.length?`<h3 class="archive-log-title">最近收获</h3><ol class="timeline">${current.complete.slice().sort((left,right)=>right.clock-left.clock).slice(0,3).map(item=>`<li><time>${date(item.at)}</time><p>${esc(item.task.title)}<span class="gain">+${item.xp} XP</span></p></li>`).join('')}</ol>`:''}
    <button class="quiet-link" data-action="navigate" data-page="knowledge">去知识图鉴回看收获</button>
  </details>`;
}
function promotion(current, path) {
  if (!path.next) return `<section class="next-step">
    <h2>本卷职业已集齐</h2><p class="next-rule">你可以把旧成果连成一项新作品，或继续收集其他成就。</p>
    <button class="primary" data-action="navigate" data-page="achievements">查看成就录</button>
  </section>`;
  const task=current.tasks.find(item=>!item.archived&&!current.done.has(item.id));
  const needTask=path.proofSaved||path.needsFirst;
  const action=needTask ? (task ? 'complete' : 'new') : 'proof';
  const label=needTask ? (task ? '继续当前探索' : current.complete.length?'开启新探索':'开始第一次探索') : '记录晋升成果';
  const evidence=path.proofSaved?'代表成果已记录':path.needsFirst?'先记录一份带来源的收获':'待提交代表成果';
  return `<section class="next-step">
    <div class="next-step-head"><div><span class="muted">下一次晋升</span><h2>${path.next.name}</h2></div>
      <span class="next-step-mark" aria-hidden="true">✧</span></div>
    <p class="next-rule">${path.next.rule}</p>
    <div class="requirements">
      <div><span>${path.remaining?`还差 ${path.remaining} XP`:'经验已达标'}</span>
        ${progress(current.xp,path.next.xp,'晋升经验进度')}<small>累计 ${current.xp} / ${path.next.xp} XP</small></div>
      <div><span>${path.proofSaved?'✓':'○'} ${evidence}</span>
        <small>${path.proofSaved?'经验达标后自动晋升。':'从图鉴中挑选代表成果。'}</small></div>
    </div>
    <button class="primary" data-action="${action}" data-id="${needTask?task?.id||'':path.next.id}">${label}</button>
  </section>`;
}
function character(current) {
  const path=journey(current);
  const unlocked=current.careers.filter(career=>career.unlocked);
  const locked=current.careers.filter(career=>!career.unlocked);
  const careerRow=career=>`<article class="career-row">
    <div><h3>${career.name}</h3><p>${career.hint}</p></div>
    <div>${career.unlocked?`<span class="tag green">专精 Lv.${career.level}</span>`:''}
      <small>${career.xp} XP</small><button class="quiet-link" data-action="proof" data-id="${career.gate}">${career.unlocked?'入门记录':'入门条件'}</button></div>
  </article>`;
  return `<section class="identity-sheet">
    <h1 class="identity-label">当前身份</h1>${rankOrbit(current,false)}
  </section>
  ${promotion(current,path)}
  ${attributesHtml(current)}
  ${path.history.length?`<details class="disclosure career-history"><summary>晋升历程 · ${path.history.length} 枚印记</summary>
    <ol class="journey-history">${path.history.map(rank=>`<li><span aria-hidden="true">✓</span><div><strong>${rank.name}</strong><small>${rank.verb}</small></div></li>`).join('')}</ol>
  </details>`:''}
  <section class="specialties">
    ${unlocked.length?`<div class="section-head"><h2>我的副职业</h2></div><div class="career-roster">${unlocked.map(careerRow).join('')}</div>`:''}
    ${locked.length?`<details class="disclosure"><summary>${unlocked.length?'更多副职业':'副职业入门'} · ${locked.length} 项</summary>
      <div class="career-roster">${locked.map(careerRow).join('')}</div></details>`:''}
  </section>`;
}
function knowledge(current){
  const tasks=current.tasks.filter(task=>(`${task.title} ${task.prompt}`).toLowerCase().includes(search.toLowerCase()));
  return `<div class="page-title"><h1>知识图鉴</h1><p>${current.done.size} 项已完成 · ${current.tasks.length-current.done.size} 项待探索</p></div><div class="toolbar"><input id="knowledge-search" aria-label="搜索知识" placeholder="搜索主题或问题" value="${esc(search)}"><button class="quiet" data-action="new-fusion">＋ 连接旧知识</button></div><section class="knowledge-grid">${tasks.length?tasks.map(task=>{const notes=current.entries.get(task.id)||[];return `<article class="knowledge-card"><div class="tags"><span class="tag ${current.done.has(task.id)?'green':''}">${current.done.has(task.id)?task.kind==='practice'||task.kind==='fusion'?'已验证':'已有收获':'探索中'}</span><span class="tag">${TASKS[task.kind].name}</span>${task.archived?'<span class="tag">已归档</span>':''}</div><h3>${esc(task.title)}</h3><p>${esc((notes.at(-1)?.data.note||task.prompt||'等待第一份收获。').slice(0,200))}</p>${task.parents.length?`<small>连接了 ${task.parents.length} 条旧知识</small>`:''}<div class="actions"><button class="quiet-link" data-action="detail" data-id="${task.id}">展开档案</button>${current.done.has(task.id)?`<button class="quiet-link" data-action="review" data-id="${task.id}">闭卷复习</button>`:`<button class="quiet-link" data-action="complete" data-id="${task.id}">继续探索</button>`}</div></article>`;}).join(''):empty('你的知识图鉴，从空白开始','完成一次探索后，自己的理解、来源与结算都会保存在这里。')}</section>`;
}
function achievements(current){
  const mainCount=[...current.awards.keys()].filter(code=>!code.startsWith('S')).length,subCount=current.awards.size-mainCount;
  const list=ACHIEVEMENTS.map(item=>achievementPresentation(item,current)).filter(item=>(group==='all'||item.id.startsWith(group))&&(item.title+item.rule).includes(search));
  const visible=list.filter(item=>!item.hidden),future=list.length-visible.length;
  return `<div class="page-title"><h1>万象成就录</h1><p>第一卷 · 集齐主册解锁「万象全鉴」，集齐两册达成「万象大满贯」。</p></div>
    <div class="collection-summary"><div><strong>${mainCount} / 48</strong><small>主册 · ${mainCount===48?'万象全鉴':'探索、研究与创造'}</small></div><div><strong>${subCount} / 12</strong><small>副职专册 · 四种专长</small></div><div><strong>${current.awards.size} / 60</strong><small>${current.awards.size===60?'万象大满贯':'第一卷总收藏'}</small></div></div>
    <div class="toolbar"><input id="achievement-search" aria-label="搜索成就" placeholder="搜成就名，或想尝试的学习方式" value="${esc(search)}"></div>
    <div class="filters">${['all',...Object.keys(GROUPS)].map(key=>`<button class="filter ${group===key?'selected':''}" data-action="filter" data-group="${key}">${key==='all'?'全部':GROUPS[key]}</button>`).join('')}</div>
    <div class="section-head"><p class="muted">${visible.length} 项可查看 · 点击查看条件，有成果就能补记</p></div>
    <section class="achievement-grid compact-achievements">${visible.map(item=>`<button class="achievement ${current.awards.has(item.id)?'earned':''}" data-action="proof" data-id="${item.id}"><span class="medal" aria-hidden="true">${current.awards.has(item.id)?'✓':'◇'}</span><span><small>${item.id}　${current.awards.has(item.id)?'已解锁':current.proofReady.has(item.id)?'成果已存':'待发现'}</small><strong>${item.title}</strong><span class="achievement-preview">${current.awards.has(item.id)?'查看完成记录':'查看条件'}</span></span></button>`).join('')}</section>
    ${future?`<div class="sealed-milestones" role="note"><span aria-hidden="true">✧</span><div><strong>还有 ${future} 枚职业里程碑，留待以后发现。</strong><p>已计入本卷收藏总数。到达前一阶段后，它们会逐一展开。</p></div></div>`:''}
    ${!list.length?'<p class="no-result">没有匹配的成就，换一个关键词试试。</p>':''}`;
}
function settings(current){
  const config=storage.readConfig();
  const managed=storage.info()?.binding?.mode==='accounts';
  const personalConnected=Boolean(syncClient&&(syncClient instanceof GitHubSync||!cloud.hosted()));
  return `<div class="page-title"><h1>存档与设置</h1></div>
  <div class="settings-page">${cloud.hosted()?cloud.panel():''}${archivePanel(current)}
    <details class="panel settings-detail" id="game-settings"><summary>游戏与 AI <span>玩法、规则与出题服务</span></summary>
      <h3>新手指南</h3><p class="muted">从领取第一份委托到完成首次晋升。</p><button class="quiet compact" data-action="tutorial">重新阅读录用通知</button>
      <h3>AI 出题与成就识别</h3><p class="muted">${director.connected()?'本页已设置 AI 服务。':'当前使用本地规则，也可从聊天助手领取委托。'}</p><button class="quiet compact" data-action="director-settings">${director.connected()?'管理 AI 服务':'连接 AI 服务'}</button>
      <h3>经验规则</h3><table class="numeric-table"><tr><th>成果</th><th>经验</th></tr>${Object.values(TASKS).map(item=>`<tr><td>${item.name}</td><td>${item.xp} XP${item.name==='专题'?' / 整卷':''}</td></tr>`).join('')}<tr><td>间隔复习</td><td>6 XP / 次，每卡最多3次</td></tr></table>
      <p class="save-note">等级50封顶，之后经验记为余韵。晋升需要经验与代表成果。</p>
    </details>
    <details class="panel settings-detail" id="install-settings"><summary>安装到设备 <span>手机与电脑都能使用</span></summary>
      <p class="install-help"><strong>iPhone / iPad</strong>：Safari 打开本站 → 分享 → 添加到主屏幕。</p><p class="install-help"><strong>Android / 电脑 Chrome</strong>：浏览器菜单 → 安装应用。</p><p class="install-help">首次在线加载后可离线使用。若主屏幕与浏览器的进度不同，用备份文件导入即可。</p>
    </details>
    <details class="panel settings-detail" id="cloud-settings" ${managed&&cloud.hosted()?'hidden':''} ${cloud.showSettings()||personalConnected?'open':''}><summary>高级：个人同步 <span>${personalConnected?esc(connection):'可选 · 自有 GitHub 私有库'}</span></summary>
    ${cloud.hosted()?'<p class="muted">上方提供本站账号同步，无需创建仓库。若要改用自有仓库，请先退出账号同步，再配置独立服务。</p><button class="quiet" data-cloud="service">配置自有仓库服务</button>':cloud.panel()}
    <details class="disclosure" id="advanced-sync"><summary>手动连接私有库</summary>
      <p class="muted">旧方式仅保留本页连接，不记住令牌。GitHub登录用户无需填写。</p><div class="notice">${esc(connection)}</div>
      ${cloud.hasSession()?'<p class="muted">已在上方使用 GitHub 登录，不需要再填令牌。要切换连接方式，请先退出此设备。</p>':`<form id="sync-form"><div class="two-col"><label>GitHub 用户名<input name="owner" value="${esc(config.owner||'')}" required autocomplete="off"></label><label>私有同步仓库<input name="repo" value="${esc(config.repo||'')}" placeholder="wanxiang-vault" required autocomplete="off"></label></div><label>仅此仓库的 Fine-grained token<input name="token" type="password" required autocomplete="off" placeholder="Contents: Read and write"></label><label>你自定的加密口令（至少12字符）<input name="password" type="password" minlength="12" required autocomplete="off" placeholder="每台设备使用相同口令"></label><label class="checkline"><input type="checkbox" name="consent" required>我同意将加密学习档案同步到上述私有 GitHub 仓库。</label><div class="actions-row"><button class="primary" type="submit">解锁并同步</button><button type="button" class="quiet" data-action="disconnect">断开本页连接</button></div></form>`}
      <p class="save-note">仅限私有库的窄权限令牌。正文先在本机加密，GitHub收到密文；令牌和口令不持久保存。</p>
      <p class="save-note"><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">创建 Fine-grained token</a> · 仅选择存档库，Contents: Read and write。</p>
    </details></details>
    <p class="settings-version">v${VERSION} · <a href="https://github.com/yiy1x/wanxiang-archive" target="_blank" rel="noopener noreferrer">GitHub 源码</a></p>
  </div>`;
}
function render(){
  page=location.hash.slice(1)||'explore';
  if(!['explore','character','knowledge','achievements','settings'].includes(page))page='explore';
  const names={explore:'探索台',character:'职业',knowledge:'知识图鉴',achievements:'成就录',settings:'存档与设置'};
  byId('page-caption').textContent=names[page];document.title=`${names[page]} · 万象档案`;
  document.querySelectorAll('#nav a').forEach(link=>{if(link.dataset.page===page)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');});
  main.removeAttribute('aria-busy');document.querySelector('.topbar [data-action=new]').disabled=Boolean(fatal);
  byId('account-entry').disabled=Boolean(fatal);
  if(fatal){
    byId('local-state').textContent='存档未打开';
    const recoverable=['corrupt','legacy_corrupt'].includes(fatal.code);
    main.innerHTML=`<div class="error-box" role="alert"><h2>暂时不能读取本机存档</h2><p>${esc(fatal.message)}</p><div class="actions-row"><button class="primary" data-action="retry-storage">重新打开</button><button class="quiet" data-action="rescue">导出原始资料</button>${recoverable?'<button class="quiet" data-action="restore-snapshot">恢复上次快照</button><button class="quiet" data-archive="recover">从备份恢复</button>':''}</div></div>`;
    return;
  }
  const samePage=main.dataset.view===page;
  const activeControl=samePage&&main.contains(document.activeElement)?document.activeElement:null;
  let focusSelector=null;
  if(activeControl?.matches('summary')&&activeControl.parentElement.id)focusSelector=`#${CSS.escape(activeControl.parentElement.id)}>summary`;
  else if(activeControl?.matches('button[data-action]')){
    focusSelector=['action','id','index','group','slot'].filter(key=>activeControl.dataset[key]!==undefined)
      .map(key=>`[data-${key}="${CSS.escape(activeControl.dataset[key])}"]`).join('');
  }
  const opened=samePage?new Map([...main.querySelectorAll('details')].map(element=>[element.id||element.querySelector('summary')?.textContent,element.open])):new Map();
  const fields=samePage?[...main.querySelectorAll('input:not([type=file]),textarea,select')].map(element=>({
    selector:element.id?`#${CSS.escape(element.id)}`:element.name?`#${element.form.id} [name="${CSS.escape(element.name)}"]`:null,
    value:element.value,checked:element.checked,focus:element===document.activeElement,
    start:element.selectionStart,end:element.selectionEnd,
  })):[];
  const current=view();main.innerHTML=({explore,character,knowledge,achievements,settings}[page])(current);main.dataset.view=page;
  for(const element of main.querySelectorAll('details')){const key=element.id||element.querySelector('summary')?.textContent;if(opened.has(key))element.open=opened.get(key);}
  if(focusSelector)main.querySelector(focusSelector)?.focus({preventScroll:true});
  for(const field of fields){
    const element=field.selector&&main.querySelector(field.selector);
    if(!element)continue;
    element.value=field.value;element.checked=field.checked;
    if(field.focus){element.focus({preventScroll:true});if(field.start!==null)element.setSelectionRange(field.start,field.end);}
  }
  byId('local-state').textContent=`本机已保存 · ${current.complete.length} 次收获`;
}
function fillOptions(){byId('kind-select').innerHTML=Object.entries(TASKS).map(([key,item])=>`<option value="${key}">${item.name} · ${item.xp} XP</option>`).join('');byId('career-select').innerHTML=CAREERS.map(item=>`<option value="${item.id}">${item.name}</option>`).join('');}
function updateKind(){const kind=byId('kind-select').value;byId('kind-hint').textContent=TASKS[kind].hint;byId('fusion-parents').hidden=kind!=='fusion';const current=view();byId('parent-list').innerHTML=current.tasks.filter(task=>current.done.has(task.id)).map(task=>`<label class="checkline"><input type="checkbox" name="parents" value="${task.id}">${esc(task.title)}</label>`).join('')||'<p class="muted">先完成两次探索，再把它们连接起来。</p>';}
function newTask(template){byId('task-form').reset();byId('task-career-details').open=false;fillOptions();if(template){for(const key of ['title','kind','career','prompt'])byId('task-form').elements[key].value=template[key]||'';}updateKind();byId('task-dialog').showModal();byId('task-form').elements.title.focus();}
function updateChallenge(enabled){
  const {challenge}=completionContext;
  const fields=byId('challenge-fields'),form=byId('complete-form');
  const toggle=byId('challenge-toggle');
  toggle.textContent=enabled?'改用自由笔记':`◇ ${challenge.title} · 用 ${challenge.questions.length} 个问题交付`;
  toggle.setAttribute('aria-expanded',String(enabled));
  fields.hidden=!enabled;byId('free-note').hidden=enabled;
  form.elements.note.disabled=enabled;
  for(const field of fields.querySelectorAll('textarea'))field.disabled=!enabled;
  if(enabled)fields.querySelector('textarea').focus();
}
byId('challenge-toggle').addEventListener('click',()=>updateChallenge(byId('challenge-fields').hidden));
function prepareChallenge(task,slot,current){
  const crosscheck=task.kind==='analysis'&&slot==='done'&&(task.title.startsWith('查证：')||current.rankIndex===0);
  const challenge=challengeFor(task,slot,crosscheck);
  completionContext={taskId:task.id,slot,challenge,crosscheck};
  byId('challenge-fields').innerHTML=challenge.questions.map(question=>`<label>${esc(question)}<textarea name="answer" required rows="2" maxlength="1000"></textarea></label>`).join('');
  updateChallenge(crosscheck&&task.title.startsWith('查证：'));
}
function openComplete(taskId,review=false){
  const current=view(),task=current.tasks.find(item=>item.id===taskId);if(!task)return;
  let slot='done',xp=TASKS[task.kind].xp;
  if(review){const available=reviewAvailability(current,taskId);if(!available.allowed){toast(available.reason);return;}slot=available.slot;xp=6;}
  else if(task.kind==='project'){const done=(current.entries.get(taskId)||[]).filter(item=>!item.data.slot.startsWith('r')).length;if(done>=5){detail(taskId);return;}slot=`p${done}`;xp=done===4?12:24;}
  else if(current.done.has(taskId)){detail(taskId);return;}
  if(task.kind==='fusion'&&!task.parents.every(id=>current.done.has(id))){throw new Error('融合需要至少两条已完成的知识。');}
  byId('complete-form').reset();prepareChallenge(task,slot,current);
  byId('complete-title').textContent=review?'合上书，再想一遍':task.title;
  byId('complete-meta').textContent=`${review?'间隔复习':task.kind==='project'?STAGES[Number(slot[1])]:TASKS[task.kind].name} · +${xp} XP`;
  byId('complete-goal').textContent=completionGuidance(task,slot);
  byId('complete-form').elements.source.required=task.kind==='glimpse'&&!review;
  byId('complete-dialog').showModal();
}
function openProof(code){
  const achievement=ACHIEVEMENTS.find(item=>item.id===code);if(!achievement)return;
  const current=view();
  if(achievementPresentation(achievement,current).hidden){toast('先走到下一阶段，后续职业会逐步展开。');return;}
  if(code==='A01'&&!current.awards.has(code)){toast('完成第一个有来源的小任务，即可自动点亮「好奇心的起点」。');return;}
  if(current.awards.has(code)||current.proofReady.has(code)){const proof=code==='A01'?current.complete.find(item=>item.data.source.trim()):current.proofReady.get(code);byId('detail-content').innerHTML=`<div class="dialog-head"><div><span class="tag green">${current.awards.has(code)?'已解锁':'成果已存'} · ${code}</span><h2 id="detail-title">${achievement.title}</h2></div><button class="icon-button" data-close aria-label="关闭">×</button></div><p class="hint">${achievement.rule}</p>${proof?`<p class="muted">${esc(new Date(proof.at).toLocaleDateString('zh-CN'))}</p>`:''}<p class="detail-note">${esc(proof?.data.note||'首份探索成果')}</p>${proof&&code!=='A01'?`<button class="quiet" data-action="revoke-proof" data-id="${code}">撤回错误的成就记录</button>`:''}`;byId('detail-dialog').showModal();return;}
  const available=current.tasks.filter(task=>current.entries.has(task.id)).reverse();
  if(!available.length){byId('detail-content').innerHTML=`<div class="dialog-head"><div><span class="muted">${code} · ${GROUPS[code[0]]}</span><h2 id="detail-title">${achievement.title}</h2></div><button class="icon-button" data-close aria-label="关闭">×</button></div><p class="hint">${achievement.rule}</p><p class="muted">条件先放在这里。完成一次相关探索，再回来关联成果。</p><div class="dialog-actions"><button class="primary" data-action="new">开始一次探索</button></div>`;byId('detail-dialog').showModal();return;}
  proofContext=code;byId('proof-form').reset();byId('proof-title').textContent=achievement.title;byId('proof-code').textContent=`${code} · ${GROUPS[code[0]]}`;byId('proof-rule').textContent=achievement.rule;byId('proof-task').innerHTML=available.map(task=>`<option value="${task.id}">${esc(task.title)}</option>`).join('');byId('proof-warning').textContent=code.startsWith('A')?`晋升还需 ${RANKS.find(item=>item.id===code).xp} XP 和前一阶。达标后自动晋升。`:'点亮后可在成就录回看这份成果。';byId('proof-dialog').showModal();
}
function sourceHtml(source){try{const url=new URL(source);if(['https:','http:'].includes(url.protocol))return `<a class="text-link" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(source)}</a>`;}catch{}return `<span class="muted">${esc(source||'未填写额外来源')}</span>`;}
function detail(taskId){const current=view(),task=current.tasks.find(item=>item.id===taskId);if(!task)return;const entries=current.entries.get(taskId)||[],parentNames=(task.parents||[]).map(parentId=>current.tasks.find(item=>item.id===parentId)?.title).filter(Boolean);byId('detail-content').innerHTML=`<div class="dialog-head"><div><span class="tag">${TASKS[task.kind].name}</span><h2 id="detail-title">${esc(task.title)}</h2></div><button class="icon-button" data-close aria-label="关闭">×</button></div><p class="hint">${esc(fullBrief(task))}</p>${parentNames.length?`<p class="muted">连接旧知识：${parentNames.map(esc).join('、')}</p>`:''}${entries.length?entries.map(item=>`<section class="detail-section"><div class="tags"><span class="tag green">+${item.xp} XP</span><small>${date(item.at)} · ${item.data.slot.startsWith('r')?'复习':task.kind==='project'?STAGES[Number(item.data.slot[1])]:'探索完成'}</small></div><p class="detail-note">${esc(item.data.note)}</p>${sourceHtml(item.data.source)}<div><button class="quiet-link" data-action="undo" data-id="${task.id}" data-slot="${item.data.slot}">撤销本次结算</button></div></section>`).join(''):'<p class="muted">等待第一份收获。</p>'}<div class="dialog-actions">${entries.length?`<button class="quiet" data-action="review-achievements" data-id="${task.id}">识别成就</button>`:''}<button class="quiet" data-action="archive" data-id="${task.id}">${task.archived?'移回探索台':'归档任务'}</button><button class="primary" data-action="${current.done.has(taskId)?'review':'complete'}" data-id="${taskId}">${current.done.has(taskId)?'间隔复习':'继续探索'}</button></div>`;byId('detail-dialog').showModal();}
function confirm(message,action){confirmAction=action;byId('confirm-message').textContent=message;byId('confirm-dialog').showModal();}
function download(name,text){const blob=new Blob([text],{type:'application/json'}),url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=name;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
async function handleAction(button){
  const {action,id,index}=button.dataset;
  if(action==='focus-task'){game.focusTask(id);return;}
  if(['tutorial','dismiss-guide','board'].includes(action)){await game.action(action,id);return;}
  if(action==='review-achievements'){byId('detail-dialog').close();game.review(id);return;}
  if(action==='new'){byId('detail-dialog').close();director.open();}
  if(action==='director-settings')director.settings();
  if(action==='template')director.open(TEMPLATES[Number(index)]);
  if(action==='new-fusion')newTask({title:'',kind:'fusion',career:'research',prompt:'连接两条旧知识，提出一个点子，并用小案例检验。'});
  if(action==='navigate')location.hash=button.dataset.page;
  if(action==='filter'){group=button.dataset.group;render();}
  if(action==='complete'||action==='review'){byId('detail-dialog').close();openComplete(id,action==='review');}
  if(action==='detail')detail(id);
  if(action==='proof')openProof(id);
  if(action==='undo')confirm('撤销只移除这一次经验和收获；后续依赖此成果的阶段、复习及成就会暂时失效。记录保留在事件历史中，可重新提交。',async()=>{const event=view().slots.get(`${id}:${button.dataset.slot}`);await commit('slot.put',{...event.data,active:false});byId('detail-dialog').close();toast('已撤销该结算，没有删除其他探索。');});
  if(action==='archive'){const task=view().tasks.find(item=>item.id===id);const {event,...data}=task;await commit('task.put',{...data,archived:!task.archived});byId('detail-dialog').close();toast(task.archived?'已移回探索台。':'已归档，经验与知识仍保留。');}
  if(action==='revoke-proof')confirm('撤回这枚成就的证据。保留任务经验，重新核对职业晋升。',async()=>{const event=view().proofReady.get(id);if(!event)return;await commit('proof.put',{code:id,taskId:event.data.taskId,note:event.data.note.slice(0,4000),active:false});byId('detail-dialog').close();toast('已撤回，可在有新证据后重新记录。');});
  if(action==='disconnect'){if(cloud.hasSession())throw new Error('请在云存档卡片中退出此设备。');syncClient?.close();syncClient=null;syncQueued=false;clearTimeout(syncTimer);status('已断开同步');render();toast('已断开本页连接，远端存档未删除。');}
  if(action==='persist'){const persisted=await navigator.storage?.persist?.();toast(persisted?'浏览器已允许持久存储，仍建议另存备份。':'浏览器未授予持久存储，请定期备份。');}
  if(action==='retry-storage')location.reload();
  if(action==='rescue')confirm('原始资料是未加密的抢救副本，可能含私人笔记。请仅在自己的设备上保存，不要公开分享。',async()=>download('万象档案-原始资料-未加密.json',await storage.rawBackup()));
  if(action==='restore-snapshot')confirm('恢复到上一次本机快照？最近一次修改可能不在其中。请先导出原始资料。',async()=>{acceptArchive(await storage.recoverPrevious(),true);toast('已恢复上次快照。');});
}
document.addEventListener('click',event=>{const close=event.target.closest('[data-close]');if(close){close.closest('dialog').close();return;}const button=event.target.closest('[data-action]');if(button){handleAction(button).catch(describeError);}});
byId('kind-select').addEventListener('change',updateKind);
byId('task-form').addEventListener('submit',async event=>{event.preventDefault();const button=event.target.querySelector('[type=submit]');if(button.disabled)return;button.disabled=true;try{const form=new FormData(event.target),parents=form.getAll('parents'),kind=form.get('kind');if(kind==='fusion'&&new Set(parents).size<2)throw new Error('请选择至少两条已经完成的知识。');await commit('task.put',{id:crypto.randomUUID(),title:form.get('title').trim(),kind,prompt:form.get('prompt').trim(),career:form.get('career'),parents:kind==='fusion'?parents:[],archived:false});byId('task-dialog').close();toast('已加入探索台。');}catch(error){describeError(error);}finally{button.disabled=false;}});
byId('complete-form').addEventListener('submit',async event=>{
  event.preventDefault();const button=byId('complete-submit');if(button.disabled)return;button.disabled=true;
  try{
    const form=new FormData(event.target),before=view();
    const {taskId,slot,crosscheck}=completionContext;
    const task=before.tasks.find(item=>item.id===taskId);
    const answers=form.getAll('answer').map(answer=>answer.trim());
    const note=answers.length?challengeNote(task,slot,answers,crosscheck):form.get('note').trim();
    if(note.length<4)throw new Error(answers.length?'每题请分别回答，至少两个字。':'请留下一句具体的收获。');
    const source=form.get('source').trim()||(answers.length&&crosscheck?`${answers[1]}；${answers[2]}`:'');
    if(event.target.elements.source.required&&!source)throw new Error('请填写来源。');
    if(slot.startsWith('r')&&!reviewAvailability(before,taskId).allowed)throw new Error('还没到下一次复习时间。');
    if(before.entries.get(taskId)?.some(item=>item.data.slot===slot))throw new Error('这一步已在其他页面结算，请查看档案。');
    await commit('slot.put',{taskId,slot,note,source,active:true,...(answers.length?{answers,crosscheck}:{})});
    const after=view();byId('complete-dialog').close();
    game.showSettlement(before,after,taskId,slot);
  }catch(error){describeError(error);}finally{button.disabled=false;}
});
byId('proof-form').addEventListener('submit',async event=>{event.preventDefault();const button=event.target.querySelector('[type=submit]');if(button.disabled)return;button.disabled=true;try{const form=new FormData(event.target),note=form.get('note').trim();if(note.length<4)throw new Error('请说明成果与条件的对应关系。');await commit('proof.put',{code:proofContext,taskId:form.get('taskId'),note,active:true});byId('proof-dialog').close();toast(view().awards.has(proofContext)?'成就已点亮。':'代表成果已保存，积累达标后会自动晋升。');}catch(error){describeError(error);}finally{button.disabled=false;}});
byId('confirm-form').addEventListener('submit',async event=>{event.preventDefault();byId('confirm-dialog').close();try{await confirmAction?.();}catch(error){describeError(error);}finally{confirmAction=null;}});
document.addEventListener('submit',event=>{if(event.target.id!=='sync-form')return;event.preventDefault();const form=new FormData(event.target),config={owner:form.get('owner').trim(),repo:form.get('repo').trim(),token:form.get('token').trim(),password:form.get('password')};try{if(cloud.hasSession())throw new Error('请先退出 GitHub 登录，再使用手动连接。');cloud.stop();const next=new GitHubSync(config);storage.writeConfig(config);syncClient?.close();syncClient=next;event.target.elements.token.value='';event.target.elements.password.value='';event.target.querySelector('input[type=checkbox]').checked=false;synchronize();}catch(error){describeError(error);}});
document.addEventListener('input',event=>{if(!['knowledge-search','achievement-search'].includes(event.target.id))return;search=event.target.value;if(!event.isComposing)render();});
byId('sync-now').addEventListener('click',synchronize);
function route(){
  const quest=location.hash.startsWith('#quest=')?location.hash:null;
  if(quest)history.replaceState(null,'','#explore');
  search='';render();window.scrollTo({top:0});
  if(quest&&!fatal){
    if(document.querySelector('dialog[open]')){toast('先处理当前窗口，再打开委托链接。');return;}
    director.receive(quest);
  }
}
window.addEventListener('hashchange',route);
function acceptArchive(next,restored){
  state=next;device=storage.deviceId();
  if(restored){fatal='';status('本机存档');}
  render();cloud.dirty();scheduleSync();
}
async function refreshArchive(){
  if(fatal)return;
  try{
    const before=storage.info(),next=await storage.load(),after=storage.info();
    if(before.revision!==after.revision||state.events.length!==next.events.length){state=next;render();cloud.dirty();scheduleSync();}
    else if(page==='settings'&&(before.backup?.at!==after.backup?.at||before.notice!==after.notice||before.binding?.userId!==after.binding?.userId))render();
  }catch(error){describeError(error);}
}
window.addEventListener('online',()=>{status(syncClient?'网络恢复 · 等待同步':'本机存档');scheduleSync();});
window.addEventListener('offline',()=>status('离线 · 继续探索，记录保存在本机'));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshArchive().then(()=>scheduleSync());});
window.addEventListener('pageshow',event=>{if(event.persisted)refreshArchive().then(()=>scheduleSync());});
setInterval(()=>{if(syncClient&&!document.hidden)synchronize();},60000);
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;byId('install').hidden=false;});
byId('install').addEventListener('click',async()=>{if(installPrompt){await installPrompt.prompt();installPrompt=null;byId('install').hidden=true;}});
const director=setupDirector({
  createTask:async data=>{
    await commit('task.put',{...data,id:crypto.randomUUID(),parents:[],archived:false});
    if(page!=='explore')location.hash='explore';
    window.scrollTo({top:0});
  },
  manual:newTask,toast,confirm,refresh:render,
});
const game=setupGame({view,commit,render,director,toast,confirm,openComplete,newTask});
const cloud=setupCloud({
  setClient:next=>{syncClient?.close();syncClient=next;clearTimeout(syncTimer);},
  stopSync:()=>{syncClient?.close();syncClient=null;syncQueued=false;clearTimeout(syncTimer);},
  isCurrent:client=>client===syncClient,manualConnection:()=>syncClient instanceof GitHubSync?connection:'',synchronize,status,toast,render,
});
setupArchive({render,toast,download,accept:acceptArchive,recovering:()=>Boolean(fatal)});
storage.subscribe(refreshArchive);
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>toast('离线缓存尚未就绪。'));
fillOptions();route();status(navigator.onLine?'本机存档':'离线 · 本机存档');
if(!fatal)cloud.init().catch(describeError);
