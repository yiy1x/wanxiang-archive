import { emptyState, materialize, merge, validate } from './engine.js';
import { decrypt, encrypt, MAX_BACKUP_BYTES } from './crypto.js';
import * as storage from './storage.js';

const element=id=>document.getElementById(id);
const time=value=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

export function previewImport(local,imported){
  const merged=merge(local,imported);
  storage.assertArchiveSize(JSON.stringify(merged));
  const before=materialize(local),after=materialize(merged);
  return {
    added:merged.events.length-local.events.length,
    tasks:after.tasks.length-before.tasks.length,
    oldXp:before.xp,xp:after.xp,awards:after.awards.size,
  };
}

export function archivePanel(current){
  const info=storage.info(),hasRecords=info.events>0;
  const saved=hasRecords?`最近保存 ${time(info.updatedAt)}`:'接取第一份委托后，进度会自动保存在这里。';
  const backup=info.backup?`上次生成备份：${time(info.backup.at)}${info.events>info.backup.events?'，之后有新进度':''}`:'还没有生成过独立备份。';
  return `<section class="archive-panel" aria-labelledby="archive-title">
    <div class="archive-cover">
      <svg class="archive-folio" viewBox="0 0 68 84" aria-hidden="true" fill="none">
        <path d="M12 7h44a5 5 0 0 1 5 5v64H13a6 6 0 0 1-6-6V13a6 6 0 0 1 5-6Z" fill="#214e68" stroke="#193f58" stroke-width="1.5"/>
        <path d="M14 7v61m-3 1h49" stroke="#82a9b9"/><path d="M14 69h46v7H14q-8-3.5 0-7Z" fill="#f8f4e5" stroke="#315b71"/>
        <path d="M44 67h9v15l-4.5-3-4.5 3Z" fill="#b58647"/>
        <g stroke="#d4e6ea"><circle cx="37" cy="38" r="14"/><ellipse cx="37" cy="38" rx="22" ry="6" transform="rotate(-36 37 38)"/></g>
        <path d="m37 25 2 10 8 3-8 2-2 11-2-11-8-2 8-3Z" fill="#f1d39c"/>
      </svg>
      <div><h2 id="archive-title">本机档案</h2><p class="archive-timestamp">${saved}</p>
      ${hasRecords?`<p class="archive-tally">${current.tasks.length} 项探索<span>·</span>${current.xp} XP<span>·</span>${current.awards.size} 枚成就</p>`:''}</div>
    </div>
    ${info.notice?`<p class="archive-alert" role="status">${escape(info.notice)} <button class="quiet-link" data-action="rescue">导出原始资料</button></p>`:''}
    <div class="archive-tools">
      ${hasRecords?'<button class="primary" data-archive="export">导出备份</button>':''}
      <button class="quiet" data-archive="import">导入备份</button>
    </div>
    <p class="archive-hint">${hasRecords?'换机或清理网站数据前，先导出加密备份。':'有旧档案？用备份文件接着玩。'}</p>
    <details class="disclosure" id="backup-settings"><summary>保存位置与备份记录</summary>
      <p>${backup}</p>${info.migratedAt?`<p>${time(info.migratedAt)} 已迁入旧版进度，原副本仍在此浏览器。</p>`:''}
      <p>当前浏览器的 IndexedDB · ${info.events} 条记录。本机内容未加密，清除网站数据会同时删除进度和本机快照。</p>
      <button class="quiet-link" data-action="persist">请求浏览器保留档案</button>
    </details>
  </section>`;
}

export function setupArchive({render,toast,download,accept,recovering}){
  const dialog=element('archive-dialog'),form=element('archive-form');
  const submit=element('archive-submit'),password=element('backup-password'),repeat=element('backup-repeat'),file=element('import-file');
  const hint=element('archive-hint'),summary=element('archive-preview'),errorBox=element('archive-error');
  let operation='',pending=null,busy=false,generation=0;
  function reset(){
    generation++;pending=null;busy=false;form.reset();
    errorBox.textContent='';summary.textContent='';summary.hidden=true;
    submit.disabled=false;form.removeAttribute('aria-busy');
    for(const button of form.querySelectorAll('[data-close]'))button.disabled=false;
  }
  function open(action){
    reset();operation=action;
    const exporting=action==='export';
    element('archive-dialog-title').textContent=exporting?'导出加密备份':action==='recover'?'从备份恢复':'导入备份';
    hint.textContent=exporting?'为文件设置口令，换设备导入时会用到。口令无法找回。':'选择万象档案的加密文件，输入导出时的口令。';
    element('archive-file-field').hidden=exporting;file.required=!exporting;file.disabled=exporting;
    element('archive-password-field').hidden=false;password.disabled=false;
    element('archive-repeat-field').hidden=!exporting;repeat.required=exporting;repeat.disabled=!exporting;
    submit.textContent=exporting?'下载加密备份':'预览备份';
    dialog.showModal();(exporting?password:file).focus();
  }
  async function exportFile(request){
    if(password.value!==repeat.value)throw new Error('两次输入的口令不一致。');
    const secret=password.value;
    const local=await storage.load();
    if(!local.events.length)throw new Error('还没有可以导出的进度。');
    const encrypted=await encrypt(local,secret);
    const text=JSON.stringify(encrypted);
    if(text.length>MAX_BACKUP_BYTES)throw new Error('备份文件太大，未启动下载。');
    const verified=await decrypt(JSON.parse(text),secret);
    if(JSON.stringify(verified)!==JSON.stringify(local))throw new Error('备份校验未通过，未启动下载。');
    if(request!==generation||!dialog.open)return;
    download(`万象档案-${new Date().toISOString().slice(0,10)}.json`,text);
    dialog.close();
    try{await storage.recordBackup(local);render();}catch{toast('已请求下载，但无法记录备份时间。请核对下载文件。',true);return;}
    toast('已请求下载。请确认文件已保存，并保管好口令。');
  }
  async function preview(request){
    const selected=file.files[0],secret=password.value;
    if(!selected)throw new Error('请先选择备份文件。');
    if(selected.size>MAX_BACKUP_BYTES)throw new Error('文件超过 64 MB，未读取。');
    let envelope;
    try{envelope=JSON.parse(await selected.text());}catch{throw new Error('无法读取这份文件，请选择万象档案导出的加密备份。');}
    const data=validate(await decrypt(envelope,secret));
    const local=operation==='recover'?emptyState():await storage.load();
    const result=previewImport(local,data);
    if(request!==generation||!dialog.open)return;
    password.value='';
    if(!result.added){errorBox.textContent=operation==='recover'?'这份备份没有记录。':'这些记录已在本机，无需再次合并。';return;}
    pending={data,local};
    password.disabled=true;file.disabled=true;
    element('archive-password-field').hidden=true;element('archive-file-field').hidden=true;
    hint.textContent=operation==='recover'?'这份备份会成为本机档案。损坏的原档会单独保留。':'相同记录只保留一份，更新和撤销也会一起合并。';
    summary.textContent=`新增 ${result.tasks} 项探索（${result.added} 条记录）\n${result.oldXp} → ${result.xp} XP · ${result.awards} 枚成就`;
    summary.hidden=false;submit.textContent=operation==='recover'?'确认恢复':'确认合并';
  }
  async function apply(){
    const {data,local}=pending;
    const restored=operation==='recover';
    if(restored!==recovering())throw new Error('本机档案状态已变化，请重新打开备份。');
    const next=restored?await storage.recoverFile(data):await storage.atomicUpdate(current=>{
      if(JSON.stringify(current)!==JSON.stringify(local))throw new Error('预览后本机有了新进度。请关闭窗口，再次预览后合并。');
      return merge(current,data);
    });
    dialog.close();accept(next,restored);
    toast(restored?'已从备份恢复。':'进度已合并。');
  }
  document.addEventListener('click',event=>{
    const action=event.target.closest('[data-archive]')?.dataset.archive;
    if(['export','import','recover'].includes(action))open(action);
  });
  dialog.addEventListener('close',()=>{if(!dialog.open)reset();});
  dialog.addEventListener('cancel',event=>{if(pending&&busy)event.preventDefault();});
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy)return;
    const request=generation;
    busy=true;submit.disabled=true;form.setAttribute('aria-busy','true');errorBox.textContent='';
    if(pending)for(const button of form.querySelectorAll('[data-close]'))button.disabled=true;
    try{
      if(operation==='export')await exportFile(request);
      else if(!pending)await preview(request);
      else await apply();
    }catch(error){if(request===generation)errorBox.textContent=error.message;}
    finally{if(request===generation){busy=false;submit.disabled=false;form.removeAttribute('aria-busy');for(const button of form.querySelectorAll('[data-close]'))button.disabled=false;}}
  });
}
