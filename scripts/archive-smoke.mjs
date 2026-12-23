import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {append,emptyState,materialize,merge} from '../app/js/engine.js';
import {decrypt,encrypt} from '../app/js/crypto.js';
import {savedState,waitForEvents} from '../tests/helpers/browser-archive.mjs';

const playwright=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const engine=process.env.BROWSER_ENGINE||'chromium';
assert.ok(['chromium','webkit','firefox'].includes(engine));
const origin=process.env.APP_URL||'http://127.0.0.1:4173';
assert.ok(['localhost','127.0.0.1'].includes(new URL(origin).hostname));
const browser=await playwright[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_PATH:process.env.BROWSER_PATH});
const errors=[],outbound=[],output=`test-results/archive-${engine}`;
const secret='synthetic-archive-secret';
const task=id=>({id,title:`合成探索 ${id}`,kind:'glimpse',prompt:'学习如何保存档案',career:'intel',parents:[],archived:false});
const slot=id=>({taskId:id,slot:'done',note:'合成学习笔记，测试数据',source:'测试来源',active:true});
const prior=append(emptyState(),'task.put',task('original'),'original-device');
const start=append(prior,'slot.put',slot('original'),'original-device');
const oldRaw=JSON.stringify(start),backupRaw=JSON.stringify(prior);
const click=(page,selector)=>page.locator(selector).click();
const openView=page=>page.locator('#main[data-view]').waitFor();
async function newPage(context){
  const page=await context.newPage();page.setDefaultTimeout(10000);
  page.on('pageerror',error=>errors.push(error.message));
  return page;
}
async function device(width,legacy={},deny=false){
  const context=await browser.newContext({viewport:{width,height:844},acceptDownloads:true});
  context.on('request',request=>{
    const url=new URL(request.url());
    if(['http:','https:'].includes(url.protocol)&&(url.origin!==origin||request.method()!=='GET'||url.pathname.startsWith('/api/')))outbound.push(`${request.method()} ${url.origin}${url.pathname}`);
  });
  const page=await newPage(context);
  await page.addInitScript(({legacy,deny})=>{
    if(deny)Object.defineProperty(window,'indexedDB',{configurable:true,value:undefined});
    if(!sessionStorage.getItem('seeded')){
      for(const [key,value]of Object.entries(legacy))localStorage.setItem(key,value);
      sessionStorage.setItem('seeded','yes');
    }
  },{legacy,deny});
  await page.goto(origin+'/#settings');
  return {page,context};
}
async function currentRecord(page,storeName='archives'){
  return page.evaluate(storeName=>new Promise((resolve,reject)=>{
    const open=indexedDB.open('wanxiang-archives-v2');open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,record=db.transaction(storeName).objectStore(storeName).get(storeName==='legacy'?'source-v1':'/');
      record.onerror=()=>reject(record.error);record.onsuccess=()=>{db.close();resolve(record.result);};
    };
  }),storeName);
}
async function insert(page,id){
  await page.evaluate(async data=>{
    const {atomicUpdate}=await import('./js/storage.js'),{append}=await import('./js/engine.js');
    await atomicUpdate(state=>append(state,'task.put',data,'secondary-tab'));
    document.dispatchEvent(new Event('visibilitychange'));
  },task(id));
}
async function openImport(page,bytes,action='import'){
  await click(page,`[data-archive=${action}]`);
  await page.locator('#import-file').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:bytes});
  await page.locator('#backup-password').fill(secret);
}
async function confirm(page){await click(page,'#confirm-form [type=submit]');}
async function assertFits(page){
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth||[...document.querySelectorAll('dialog[open]')].some(dialog=>dialog.scrollWidth>dialog.clientWidth)),false);
}
try{
  await mkdir(output,{recursive:true});
  const desktop=await device(1366,{'wanxiang-state-v1':oldRaw,'wanxiang-backup-v1':backupRaw,'wanxiang-device':'original-device'});
  await openView(desktop.page);
  assert.equal(await desktop.page.locator('#cloud-settings').evaluate(element=>element.open),false);
  assert.equal(await desktop.page.locator('#sync-now').isVisible(),false);
  assert.equal(await desktop.page.locator('#sync-form [name=owner]').inputValue(),'');
  assert.equal(await desktop.page.locator('#sync-form [name=repo]').inputValue(),'');
  assert.deepEqual(await savedState(desktop.page),start);
  assert.equal((await currentRecord(desktop.page)).device,'original-device');
  assert.equal((await currentRecord(desktop.page,'legacy')).raw,oldRaw);
  assert.deepEqual((await currentRecord(desktop.page,'snapshots')).state,prior);
  assert.equal(await desktop.page.evaluate(()=>localStorage.getItem('wanxiang-state-v1')),oldRaw);
  await desktop.page.reload();await openView(desktop.page);
  assert.equal((await currentRecord(desktop.page)).revision,1);
  await desktop.page.screenshot({path:`${output}/settings-desktop.png`});
  await click(desktop.page,'[data-archive=export]');
  await desktop.page.locator('#backup-password').fill(secret);await desktop.page.locator('#backup-repeat').fill(secret+'wrong');
  await click(desktop.page,'#archive-submit');await desktop.page.locator('#archive-error').filter({hasText:'不一致'}).waitFor();
  await desktop.page.locator('#backup-repeat').fill(secret);
  const [download]=await Promise.all([desktop.page.waitForEvent('download'),click(desktop.page,'#archive-submit')]);
  const bytes=await readFile(await download.path());
  assert.equal(bytes.includes(secret),false);assert.equal(bytes.includes('合成学习笔记'),false);
  assert.deepEqual(await decrypt(JSON.parse(bytes.toString()),secret),start);
  await desktop.page.waitForFunction(()=>document.querySelector('#backup-settings').textContent.includes('上次生成备份'));
  assert.equal(await desktop.page.locator('#backup-password').inputValue(),'');
  assert.equal((await currentRecord(desktop.page)).revision,1);
  const mobile=await device(320);await openView(mobile.page);await assertFits(mobile.page);
  assert.deepEqual(await savedState(mobile.page),emptyState());
  assert.equal(await mobile.page.evaluate(()=>localStorage.getItem('wanxiang-state-v1')),null);
  await mobile.page.screenshot({path:`${output}/fresh-mobile.png`});
  await openImport(mobile.page,bytes);
  await mobile.page.locator('#backup-password').fill(secret+'wrong');await click(mobile.page,'#archive-submit');
  await mobile.page.locator('#archive-error').filter({hasText:'口令不匹配'}).waitFor();
  assert.deepEqual(await savedState(mobile.page),emptyState());
  await mobile.page.locator('#backup-password').fill(secret);await click(mobile.page,'#archive-submit');
  await mobile.page.locator('#archive-preview').filter({hasText:'0 → 12 XP'}).waitFor();
  await assertFits(mobile.page);await mobile.page.screenshot({path:`${output}/preview-mobile.png`});
  await click(mobile.page,'#archive-form .dialog-actions [data-close]');
  assert.deepEqual(await savedState(mobile.page),emptyState());
  await openImport(mobile.page,bytes);await click(mobile.page,'#archive-submit');await mobile.page.locator('#archive-preview').waitFor();
  await click(mobile.page,'#archive-submit');await waitForEvents(mobile.page,2);assert.deepEqual(await savedState(mobile.page),start);
  await mobile.page.reload();await openView(mobile.page);await assertFits(mobile.page);
  assert.match(await mobile.page.locator('.archive-tally').innerText(),/12 XP/);
  await mobile.page.screenshot({path:`${output}/settings-mobile.png`});
  await openImport(mobile.page,bytes);await click(mobile.page,'#archive-submit');
  await mobile.page.locator('#archive-error').filter({hasText:'无需再次合并'}).waitFor();
  assert.equal((await currentRecord(mobile.page)).revision,2);
  await click(mobile.page,'#archive-form .dialog-actions [data-close]');
  const other=await newPage(desktop.context);await other.goto(origin+'/#settings');await openView(other);
  const mutations=Array.from({length:12},(_,index)=>insert(index%2?desktop.page:other,`test-${index}`));
  await Promise.all(mutations);await waitForEvents(desktop.page,14);
  assert.equal((await currentRecord(desktop.page)).revision,13);
  await desktop.page.locator('.archive-tally').filter({hasText:'13 项探索'}).waitFor();
  await other.locator('.archive-tally').filter({hasText:'13 项探索'}).waitFor();
  const before=await savedState(other);
  const late=append(start,'task.put',task('old-tab'),'original-device');
  await other.evaluate(value=>localStorage.setItem('wanxiang-state-v1',value),JSON.stringify(late));
  await waitForEvents(desktop.page,15);assert.deepEqual(await savedState(other),merge(before,late));
  assert.equal((await currentRecord(other,'legacy')).raw,oldRaw);
  const migrated=await savedState(other);
  await desktop.page.evaluate(()=>{localStorage.removeItem('wanxiang-state-v1');localStorage.removeItem('wanxiang-backup-v1');});
  await desktop.page.reload();await openView(desktop.page);assert.deepEqual(await savedState(desktop.page),migrated);
  assert.equal(await desktop.page.evaluate(()=>JSON.stringify(localStorage).includes('合成学习笔记')),false);
  const extra=append(emptyState(),'task.put',task('incoming'),'imported');
  const changedBytes=Buffer.from(JSON.stringify(await encrypt(extra,secret)));
  await openImport(mobile.page,changedBytes);await click(mobile.page,'#archive-submit');await mobile.page.locator('#archive-preview').waitFor();
  const concurrent=await newPage(mobile.context);await concurrent.goto(origin+'/#settings');await openView(concurrent);
  await insert(concurrent,'arrived-after-preview');
  await click(mobile.page,'#archive-submit');await mobile.page.locator('#archive-error').filter({hasText:'新进度'}).waitFor();
  assert.equal((await savedState(mobile.page)).events.length,3);
  assert.equal((await savedState(mobile.page)).events.some(event=>event.data.id==='incoming'),false);
  await click(mobile.page,'#archive-form .dialog-actions [data-close]');
  const failedBefore=await currentRecord(mobile.page),snapshotBefore=await currentRecord(mobile.page,'snapshots');
  const quota=await mobile.page.evaluate(async data=>{
    const {atomicUpdate}=await import('./js/storage.js'),{append}=await import('./js/engine.js');
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(...args){if(this.name==='archives')throw new DOMException('synthetic quota','QuotaExceededError');return put.apply(this,args);};
    try{await atomicUpdate(state=>append(state,'task.put',data,'demo'));return 'unexpected success';}
    catch(error){return error.code;}
    finally{IDBObjectStore.prototype.put=put;}
  },task('rejected'));
  assert.equal(quota,'quota');assert.deepEqual(await currentRecord(mobile.page),failedBefore);assert.deepEqual(await currentRecord(mobile.page,'snapshots'),snapshotBefore);
  const settling=await device(390,{'wanxiang-state-v1':backupRaw});await openView(settling.page);
  const parallel=await newPage(settling.context);await parallel.goto(origin+'/#explore');await openView(parallel);
  await click(settling.page,'#nav a[href="#explore"]');
  for(const page of [settling.page,parallel]){
    await click(page,'.focus-slot .primary');await page.locator('#complete-form [name=note]').fill('两个标签同时提交的合成收获');
    await page.locator('#complete-form [name=source]').fill('合成来源');
  }
  await Promise.all([settling.page,parallel].map(page=>click(page,'#complete-submit')));
  await waitForEvents(parallel,2);
  await Promise.all([settling.page,parallel].map(page=>page.waitForFunction(()=>!document.getElementById('complete-submit').disabled)));
  assert.equal((await savedState(parallel)).events.length,2);assert.equal(materialize(await savedState(parallel)).xp,12);
  const broken=await device(390,{'wanxiang-state-v1':'{damaged','wanxiang-backup-v1':oldRaw});
  await broken.page.locator('.error-box').waitFor();assert.equal(await broken.page.locator('.topbar [data-action=new]').isDisabled(),true);
  assert.equal(await currentRecord(broken.page),undefined);
  await click(broken.page,'[data-action=restore-snapshot]');await confirm(broken.page);await openView(broken.page);
  assert.deepEqual(await savedState(broken.page),start);
  assert.equal(await broken.page.evaluate(()=>localStorage.getItem('wanxiang-state-v1')),'{damaged');
  await broken.page.reload();await openView(broken.page);assert.deepEqual(await savedState(broken.page),start);
  const damagedMain=await device(390,{'wanxiang-state-v1':oldRaw});await openView(damagedMain.page);
  const stale=await newPage(damagedMain.context);await stale.goto(origin+'/#settings');await openView(stale);
  await damagedMain.page.evaluate(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.open('wanxiang-archives-v2');
    request.onsuccess=()=>{
      const db=request.result,transaction=db.transaction('archives','readwrite'),store=transaction.objectStore('archives');
      const row=store.get('/');row.onsuccess=()=>store.put({...row.result,state:{schema:1,broken:true}});
      transaction.oncomplete=()=>{db.close();resolve();};transaction.onabort=()=>reject(transaction.error);
    };
  }));
  await damagedMain.page.reload();await damagedMain.page.locator('.error-box').waitFor();
  await openImport(damagedMain.page,bytes,'recover');await click(damagedMain.page,'#archive-submit');await damagedMain.page.locator('#archive-preview').waitFor();
  await click(damagedMain.page,'#archive-submit');await openView(damagedMain.page);assert.deepEqual(await savedState(damagedMain.page),start);
  assert.equal(materialize(await savedState(damagedMain.page)).xp,12);
  await stale.locator('.error-box').filter({hasText:'其他页面恢复'}).waitFor();
  const forbidden=await stale.evaluate(async data=>{
    const {atomicUpdate}=await import('./js/storage.js'),{append}=await import('./js/engine.js');
    try{await atomicUpdate(state=>append(state,'task.put',data,'stale'));return 'unexpected';}catch(error){return error.code;}
  },task('must-not-return'));
  assert.equal(forbidden,'changed');assert.equal((await savedState(damagedMain.page)).events.length,2);
  const newer=await device(390,{'wanxiang-state-v1':'{"schema":2,"events":[]}'});
  await newer.page.locator('.error-box').filter({hasText:'更新版本'}).waitFor();
  assert.equal(await newer.page.locator('[data-action=restore-snapshot]').count(),0);
  assert.equal(await currentRecord(newer.page),undefined);
  const denied=await device(390,{'wanxiang-state-v1':oldRaw},true);
  await denied.page.locator('.error-box').filter({hasText:'IndexedDB'}).waitFor();
  assert.equal(await denied.page.locator('#connection-status').textContent(),'存档未打开');
  assert.equal(await denied.page.evaluate(()=>localStorage.getItem('wanxiang-state-v1')),oldRaw);
  assert.deepEqual(outbound,[]);assert.deepEqual(errors,[]);
  console.log(`ARCHIVE PASS ${engine}: local-only guest; v1 migration; encrypted download/preview/cancel; late writes; 12 concurrent updates; double settlement once; quota rollback; stale import and restored tabs refused; corrupt/newer/blocked safeguards; no external/API calls.`);
}finally{await browser.close();}
