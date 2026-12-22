import { ACHIEVEMENTS, CAREERS, GROUPS, RANKS, STAGES, TASKS, TEMPLATES, VERSION, challengeFor } from './catalog.js';
import { append, emptyState, materialize, merge, reviewAvailability, validate, challengeNote } from './engine.js';
import * as storage from './storage.js';
import { decrypt, encrypt } from './crypto.js';
import { GitHubSync } from './sync.js';
import { journey, achievementPresentation, recommendation, completionGuidance, followUp } from './presentation.js';
import { setupDirector } from './director-ui.js';
import { fullBrief } from './director.js';

const main=document.querySelector('#main');
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const byId=id=>document.getElementById(id);
const date=value=>new Date(value).toLocaleDateString('zh-CN',{month:'short',day:'numeric'});
let state=emptyState(),device='',fatal='',page='explore',search='',group='all',syncClient=null,syncing=false,syncQueued=false,syncTimer=null,connection='未连接云端',installPrompt=null,completionContext=null,proofContext=null,confirmAction=null,toastTimer=null;
try{state=storage.load();device=storage.deviceId();}catch(error){fatal=error.message;}
const view=()=>materialize(state);
const careerName=id=>CAREERS.find(item=>item.id===id)?.name||'';
function toast(message,error=false){
  const box=byId('toast'),target=document.querySelector('dialog[open]:focus-within')||document.querySelector('dialog[open]')||document.body;
  target.append(box);box.textContent=message;box.className=`visible${error?' error':''}`;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>box.className='',4500);
}
function status(message){connection=message;byId('connection-status').textContent=message;byId('connection-status').title=message;}
function describeError(error){toast(error?.message||'操作未完成，请重试。',true);}
async function commit(type,data){
  if(fatal)throw new Error(fatal);
  state=await storage.atomicUpdate(current=>append(merge(current,state),type,data,device));
  render();scheduleSync();
}
function scheduleSync(){if(!syncClient)return;clearTimeout(syncTimer);syncTimer=setTimeout(()=>synchronize(),1800);}
async function synchronize(){
  if(!syncClient){if(page!=='settings')location.hash='settings';return;}
  if(syncing){syncQueued=true;return;}
  if(!navigator.onLine){status('离线 · 已保存在本机');return;}
  syncing=true;syncQueued=false;status('正在加密同步…');
  const client=syncClient;
  let pending=state;
  try {
    const result=await client.sync(()=>merge(pending,state,storage.load()),combined=>{pending=merge(pending,combined);});
    state=await storage.combine(merge(state,pending));
    if(client!==syncClient)return;
    status(`已同步 · ${new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}`);
    render();
    if(state.events.length>result.count)syncQueued=true;
  } catch(error) {try{state=await storage.combine(merge(state,pending));render();}catch(saveError){describeError(saveError);}if(client===syncClient){status('同步未完成 · 本机记录保留');describeError(error);}}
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
    <div class="tags"><span class="tag">${type.name}${project?` ${stage+1}/5`:''}</span><span class="tag green">+${next} XP</span><small>${careerName(task.career)}</small></div>
    <h3>${esc(task.title)}</h3><p>${esc(goal)}</p>
    ${project?`<div class="budget">${progress(earned,type.xp,'课题进度')}<span>${earned} / ${type.xp} XP</span></div>`:''}
    <div class="task-actions"><button class="quiet-link" data-action="detail" data-id="${task.id}">查看档案</button><button class="primary compact" data-action="complete" data-id="${task.id}">${project?STAGES[stage]:'记录收获'}</button></div>
  </article>`;
}
function explore(current){
  const active=current.tasks.filter(task=>!task.archived&&!current.done.has(task.id)).reverse();
  const rec=recommendation(current),returning=current.complete.length>0;
  const follow=!active.length&&followUp(current);
  const noActive=follow?`<article class="task-card follow-up"><div class="tags"><span class="tag">晋升委托</span><span class="tag green">+24 XP</span></div><h3>第二双眼睛</h3><p>${esc(follow.prompt)}</p><div class="task-actions"><button class="primary compact" data-action="follow-up">查看委托</button></div></article>`:empty('今天想弄懂什么？','比如：GPT Skydive 是什么？',null);
  const templateButton=(template,index)=>`<button class="template" data-action="template" data-index="${index}"><span class="symbol" aria-hidden="true">${['◈','⌕','▤','⌘'][index]}</span><strong>${template.title}</strong><span>${TASKS[template.kind].size} · ${TASKS[template.kind].xp} XP</span></button>`;
  return `<section class="hero ${returning?'hero-returning':''}"><div><div class="hero-label"><span class="status-dot"></span>${returning?`已记录 ${current.complete.length} 次收获`:'第一卷 · 从好奇开始'}</div><h1>${returning?'继续你的探索。':'从一个问题开始。'}</h1><p class="intro">${active.length?`手头有 ${active.length} 项委托，最近接取的是「${esc(active[0].title)}」。`:follow?'收到一份新委托。核对上一条见闻，向观测者晋升。':returning?'委托已清空。下一个问题是什么？':'写下想学的内容，领取一份带步骤和奖励的委托。'}</p><div class="hero-actions"><button class="primary" data-action="new">领取委托</button><button class="quiet-link" data-action="navigate" data-page="character">查看下一次晋升</button></div></div>${rankOrbit(current)}</section><div class="content-columns"><section><div class="section-head"><h2>${follow?'待接取':'正在探索'} <small>${active.length?`(${active.length})`:''}</small></h2><button class="quiet-link" data-action="navigate" data-page="knowledge">全部档案</button></div><div class="task-list">${active.length?active.slice(0,3).map(task=>taskCard(task,current)).join(''):noActive}${active.length>3?`<details class="disclosure"><summary>查看另外 ${active.length-3} 项探索</summary><div class="task-list">${active.slice(3).map(task=>taskCard(task,current)).join('')}</div></details>`:''}</div><details class="disclosure exploration-menu" ${returning?'':'open'}><summary>常用委托</summary><section class="templates">${TEMPLATES.map(templateButton).join('')}</section></details></section><aside><div class="section-head"><h2>成就线索</h2></div>${rec?`<div class="recommendation"><span class="diamond" aria-hidden="true">◇</span><small> ${GROUPS[rec.item.id[0]]}</small><h3>${rec.item.title}</h3><p>${rec.item.rule}</p><small class="recommendation-reason">${esc(rec.reason)}</small><button class="quiet-link" data-action="proof" data-id="${rec.item.id}">查看条件</button></div>`:'<div class="panel"><p>这条路线上的推荐已完成。</p><button class="quiet-link" data-action="navigate" data-page="achievements">去成就录看看其他发现</button></div>'}<details class="disclosure log-disclosure"><summary>成长日志${current.complete.length?` · 最近 ${Math.min(5,current.complete.length)} 次`:''}</summary>${current.complete.length?`<ol class="timeline">${current.complete.slice().sort((left,right)=>Date.parse(right.at)-Date.parse(left.at)).slice(0,5).map(item=>`<li><time>${date(item.at)}</time><p>${esc(item.task.title)}<span class="gain">+${item.xp} XP</span></p><small>${item.data.slot.startsWith('r')?'间隔复习':item.task.kind==='project'?STAGES[Number(item.data.slot[1])]:TASKS[item.task.kind].name}</small></li>`).join('')}</ol>`:'<p class="muted">第一次结算，会被记在这里。</p>'}</details></aside></div>`;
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
function settings(){const config=storage.readConfig();return `<div class="page-title"><h1>同步与设置</h1><p>手机与电脑使用同一个私有仓库同步。</p></div><div class="settings-grid"><section class="panel"><h2>加密跨设备同步</h2><p class="muted">同步前先确认：正文会在本机加密，GitHub 只收到密文。令牌和口令只驻留当前页面内存，关闭后需重新解锁。</p><div class="notice">${esc(connection)}${syncClient?' · 本页打开时每 60 秒检查更新。':''}</div><form id="sync-form"><div class="two-col"><label>GitHub 用户名<input name="owner" value="${esc(config.owner||'yiy1x')}" required autocomplete="off"></label><label>私有同步仓库<input name="repo" value="${esc(config.repo||'wanxiang-vault')}" required autocomplete="off"></label></div><label>仅此仓库的 Fine-grained token<input name="token" type="password" required autocomplete="off" placeholder="Contents: Read and write"></label><label>你自定的加密口令（至少12字符）<input name="password" type="password" minlength="12" required autocomplete="off" placeholder="每台设备使用相同口令；请另行妥善保存"></label><label class="checkline"><input type="checkbox" name="consent" required>我同意将加密学习档案同步到上述私有 GitHub 仓库。</label><div class="actions-row"><button class="primary" type="submit">解锁并同步</button><button type="button" class="quiet" data-action="disconnect">断开本页连接</button></div></form><details><summary>第一次连接与第二台设备怎么做？</summary><ol><li>在 GitHub 建一个<strong>私有</strong>仓库（默认 wanxiang-vault），不要使用公开代码仓库。</li><li>打开 <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">GitHub Fine-grained tokens</a>。限定只访问该仓库，Repository permissions → Contents 设为 Read and write，设置有效期。</li><li>在手机和电脑各输入用户名、仓库、各自的窄权限令牌、同一个强口令。不要把令牌发给聊天助手。</li><li>云端已有数据时，口令必须匹配；不匹配会停止，不覆盖。数据合并后，再验证另一台设备显示相同进度。</li><li>同步是应用打开时的轮询，不是后台推送。手机锁屏或关闭后，回来再同步。首次访问需联网，加载后可离线记录。</li></ol></details><details><summary>同步安全边界</summary><p>使用 PBKDF2-SHA256（310,000次）派生密钥、AES-256-GCM 加密；GitHub Contents API 用 SHA 乐观并发控制，冲突后重新合并，最多重试4次。不自动强制覆盖。</p><p>密文长度、提交时间和仓库元数据仍可见。共享设备的本地浏览器存档未加密；不要在公用设备记录敏感材料。本产品未做独立安全审计，不应存密码、医疗或高度敏感资料。</p></details></section><div><section class="panel"><h2>AI 出题</h2><p class="muted">${director.connected()?'本页已设置 AI 服务。':'当前使用本地规则。也可从聊天助手领取委托链接。'}</p><button class="quiet compact" data-action="director-settings">${director.connected()?'管理 AI 服务':'连接 AI 服务'}</button></section><section class="panel section-head-panel"><h2>备份与恢复</h2><p class="muted">手机清理浏览器数据可能丢失本机记录。请定期导出独立加密备份，口令遗失无法恢复。</p><label>备份口令<input id="backup-password" type="password" minlength="12" autocomplete="off" placeholder="至少12字符"></label><div class="actions-row"><button class="primary" data-action="export">导出加密备份</button><label class="quiet compact" for="import-file">导入备份</label><input id="import-file" type="file" accept=".json,application/json" hidden></div><p class="save-note">导入只合并，不替换。当前 ${state.events.length} 条事件；没有上传附件原文。</p></section><section class="panel section-head-panel"><h2>安装到手机与电脑</h2><p class="install-help"><strong>iPhone / iPad</strong>：Safari 打开本站 → 分享 → 添加到主屏幕。</p><p class="install-help"><strong>Android / 电脑 Chrome</strong>：浏览器菜单 → 安装应用，或使用页面上的安装按钮。</p><p class="install-help">这是可安装的 PWA，不是 App Store 原生客户端。首次打开请在线，等页面缓存完成再离线使用。</p><button class="quiet compact" data-action="persist">请求保留本机存档</button></section><section class="panel section-head-panel"><h2>经验规则</h2><table class="numeric-table"><tr><th>成果</th><th>经验</th></tr>${Object.values(TASKS).map(item=>`<tr><td>${item.name}</td><td>${item.xp} XP${item.name==='专题'?' / 整卷':''}</td></tr>`).join('')}<tr><td>间隔复习</td><td>6 XP / 次，每卡最多3次</td></tr></table><p class="save-note">等级 50 封顶，之后的经验记为余韵。</p><details><summary>升级公式与晋升门槛</summary><p class="formula">1–10级：24+6×(L−1)<br>11–30级：84+4×(L−10)<br>31–49级：min(164+2×(L−30),180)</p><p>晋升需要累计经验和代表成果，下一阶条件可在职业页查看。课题四段各24，结题12，总计108。</p></details><p class="save-note">v${VERSION} · <a href="https://github.com/yiy1x/wanxiang-archive" target="_blank" rel="noopener noreferrer">GitHub 源码</a></p></section></div></div>`;}
function render(){
  page=location.hash.slice(1)||'explore';
  if(!['explore','character','knowledge','achievements','settings'].includes(page))page='explore';
  const names={explore:'探索台',character:'职业',knowledge:'知识图鉴',achievements:'成就录',settings:'同步与设置'};
  byId('page-caption').textContent=names[page];document.title=`${names[page]} · 万象档案`;
  document.querySelectorAll('#nav a').forEach(link=>{if(link.dataset.page===page)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');});
  if(fatal){main.innerHTML=`<div class="error-box"><h2>暂时不能读取本机存档</h2><p>${esc(fatal)}</p><div class="actions-row"><button class="quiet" data-action="rescue">导出原始存档</button><button class="quiet" data-action="restore-snapshot">恢复上次快照</button></div></div>`;return;}
  const samePage=main.dataset.view===page;
  const opened=samePage?new Map([...main.querySelectorAll('details')].map(element=>[element.querySelector('summary')?.textContent,element.open])):new Map();
  const fields=samePage?[...main.querySelectorAll('input:not([type=file]),textarea,select')].map(element=>({
    selector:element.id?`#${CSS.escape(element.id)}`:element.name?`#${element.form.id} [name="${CSS.escape(element.name)}"]`:null,
    value:element.value,checked:element.checked,focus:element===document.activeElement,
    start:element.selectionStart,end:element.selectionEnd,
  })):[];
  const current=view();main.innerHTML=({explore,character,knowledge,achievements,settings}[page])(current);main.dataset.view=page;
  for(const element of main.querySelectorAll('details')){const summary=element.querySelector('summary')?.textContent;if(opened.has(summary))element.open=opened.get(summary);}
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
function detail(taskId){const current=view(),task=current.tasks.find(item=>item.id===taskId);if(!task)return;const entries=current.entries.get(taskId)||[],parentNames=(task.parents||[]).map(parentId=>current.tasks.find(item=>item.id===parentId)?.title).filter(Boolean);byId('detail-content').innerHTML=`<div class="dialog-head"><div><span class="tag">${TASKS[task.kind].name}</span><h2 id="detail-title">${esc(task.title)}</h2></div><button class="icon-button" data-close aria-label="关闭">×</button></div><p class="hint">${esc(fullBrief(task))}</p>${parentNames.length?`<p class="muted">连接旧知识：${parentNames.map(esc).join('、')}</p>`:''}${entries.length?entries.map(item=>`<section class="detail-section"><div class="tags"><span class="tag green">+${item.xp} XP</span><small>${date(item.at)} · ${item.data.slot.startsWith('r')?'复习':task.kind==='project'?STAGES[Number(item.data.slot[1])]:'探索完成'}</small></div><p class="detail-note">${esc(item.data.note)}</p>${sourceHtml(item.data.source)}<div><button class="quiet-link" data-action="undo" data-id="${task.id}" data-slot="${item.data.slot}">撤销本次结算</button></div></section>`).join(''):'<p class="muted">等待第一份收获。</p>'}<div class="dialog-actions"><button class="quiet" data-action="archive" data-id="${task.id}">${task.archived?'移回探索台':'归档任务'}</button><button class="primary" data-action="${current.done.has(taskId)?'review':'complete'}" data-id="${taskId}">${current.done.has(taskId)?'间隔复习':'继续探索'}</button></div>`;byId('detail-dialog').showModal();}
function confirm(message,action){confirmAction=action;byId('confirm-message').textContent=message;byId('confirm-dialog').showModal();}
function download(name,text){const blob=new Blob([text],{type:'application/json'}),url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=name;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
async function handleAction(button){
  const {action,id,index}=button.dataset;
  if(action==='new'){byId('detail-dialog').close();director.open();}
  if(action==='director-settings')director.settings();
  if(action==='template')director.open(TEMPLATES[Number(index)]);
  if(action==='follow-up'){const next=followUp(view());if(next)director.open(next);}
  if(action==='new-fusion')newTask({title:'',kind:'fusion',career:'research',prompt:'连接两条旧知识，提出一个点子，并用小案例检验。'});
  if(action==='navigate')location.hash=button.dataset.page;
  if(action==='filter'){group=button.dataset.group;render();}
  if(action==='complete'||action==='review'){byId('detail-dialog').close();openComplete(id,action==='review');}
  if(action==='detail')detail(id);
  if(action==='proof')openProof(id);
  if(action==='undo')confirm('撤销只移除这一次经验和收获；后续依赖此成果的阶段、复习及成就会暂时失效。记录保留在事件历史中，可重新提交。',async()=>{const event=view().slots.get(`${id}:${button.dataset.slot}`);await commit('slot.put',{...event.data,active:false});byId('detail-dialog').close();toast('已撤销该结算，没有删除其他探索。');});
  if(action==='archive'){const task=view().tasks.find(item=>item.id===id);const {event,...data}=task;await commit('task.put',{...data,archived:!task.archived});byId('detail-dialog').close();toast(task.archived?'已移回探索台。':'已归档，经验与知识仍保留。');}
  if(action==='revoke-proof')confirm('撤回这枚成就的证据。保留任务经验，重新核对职业晋升。',async()=>{const event=view().proofReady.get(id);if(!event)return;await commit('proof.put',{code:id,taskId:event.data.taskId,note:event.data.note.slice(0,4000),active:false});byId('detail-dialog').close();toast('已撤回，可在有新证据后重新记录。');});
  if(action==='disconnect'){syncClient?.close();syncClient=null;syncQueued=false;clearTimeout(syncTimer);status('已断开同步');render();toast('已断开本页连接，远端存档未删除。');}
  if(action==='export'){const password=byId('backup-password').value;if(password.length<12)throw new Error('先填写至少12字符的备份口令。');download(`万象档案-${new Date().toISOString().slice(0,10)}.json`,JSON.stringify(await encrypt(state,password)));toast('加密备份已导出，请妥善保存口令。');}
  if(action==='persist'){const persisted=await navigator.storage?.persist?.();toast(persisted?'浏览器已允许持久存储，仍建议另存备份。':'浏览器未授予持久存储，请定期备份。');}
  if(action==='rescue')download('万象档案-原始存档.json',storage.rawBackup());
  if(action==='restore-snapshot')confirm('使用上一次本机快照恢复。请先导出当前原始存档。',async()=>{const raw=storage.lastBackup();if(!raw)throw new Error('没有找到上次快照。');const next=validate(JSON.parse(raw));storage.save(next);fatal='';device=storage.deviceId();state=next;render();toast('已恢复上次快照。');});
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
    const gains=[`+${Math.max(0,after.xp-before.xp)} XP`];
    if(after.level.level>before.level.level)gains.push(`升到 Lv.${after.level.level}`);
    if(after.rankIndex>before.rankIndex)gains.push(`晋升「${after.rank.name}」`);
    for(const badge of ACHIEVEMENTS)if(after.awards.has(badge.id)&&!before.awards.has(badge.id))gains.push(`◇ ${badge.title}`);
    toast(gains.join(' · '));
  }catch(error){describeError(error);}finally{button.disabled=false;}
});
byId('proof-form').addEventListener('submit',async event=>{event.preventDefault();const button=event.target.querySelector('[type=submit]');if(button.disabled)return;button.disabled=true;try{const form=new FormData(event.target),note=form.get('note').trim();if(note.length<4)throw new Error('请说明成果与条件的对应关系。');await commit('proof.put',{code:proofContext,taskId:form.get('taskId'),note,active:true});byId('proof-dialog').close();toast(view().awards.has(proofContext)?'成就已点亮。':'代表成果已保存，积累达标后会自动晋升。');}catch(error){describeError(error);}finally{button.disabled=false;}});
byId('confirm-form').addEventListener('submit',async event=>{event.preventDefault();byId('confirm-dialog').close();try{await confirmAction?.();}catch(error){describeError(error);}finally{confirmAction=null;}});
document.addEventListener('submit',event=>{if(event.target.id!=='sync-form')return;event.preventDefault();const form=new FormData(event.target),config={owner:form.get('owner').trim(),repo:form.get('repo').trim(),token:form.get('token').trim(),password:form.get('password')};try{const next=new GitHubSync(config);storage.writeConfig(config);syncClient?.close();syncClient=next;event.target.elements.token.value='';event.target.elements.password.value='';event.target.querySelector('input[type=checkbox]').checked=false;synchronize();}catch(error){describeError(error);}});
document.addEventListener('change',async event=>{if(event.target.id!=='import-file')return;try{const file=event.target.files[0];if(!file)return;if(file.size>12000000)throw new Error('备份过大，当前最多支持12MB。');const password=byId('backup-password').value;if(password.length<12)throw new Error('请先填写备份口令。');const imported=validate(await decrypt(JSON.parse(await file.text()),password));const count=imported.events.length;confirm(`将合并 ${count} 条加密备份事件；不会替换或删除当前记录。是否继续？`,async()=>{state=await storage.combine(imported);render();scheduleSync();toast('备份合并完成。');});}catch(error){describeError(error);}event.target.value='';});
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
window.addEventListener('storage',event=>{if(event.key==='wanxiang-state-v1'){try{state=merge(state,storage.load());render();}catch(error){describeError(error);}}});
window.addEventListener('online',()=>{status(syncClient?'网络恢复 · 等待同步':'本机存档');scheduleSync();});
window.addEventListener('offline',()=>status('离线 · 继续探索，记录保存在本机'));
document.addEventListener('visibilitychange',()=>{if(!document.hidden){try{state=merge(state,storage.load());render();scheduleSync();}catch(error){describeError(error);}}});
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
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>toast('离线缓存尚未就绪。'));
fillOptions();route();status(navigator.onLine?'本机存档':'离线 · 本机存档');
