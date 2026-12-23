import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {savedState} from '../tests/helpers/browser-archive.mjs';

const playwright=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const engine=process.env.BROWSER_ENGINE||'chromium';
assert.ok(['chromium','webkit','firefox'].includes(engine));
const root=resolve(process.argv.includes('--dist')?'dist':'app');
const scope='/archive/';
const prefix=`wanxiang-archive@${encodeURIComponent(scope)}-`;
let revision=1;
const oldHtml='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>v1.5 存储协议夹具</title><label>尚未提交的主题<input id="draft"></label><button id="legacy-add">旧版保存</button><output id="count"></output><script type="module" src="./legacy.js"></script></html>';
const oldScript=`import {append,emptyState} from './js/engine.js';
const key='wanxiang-state-v1';
document.getElementById('legacy-add').onclick=()=>{
  const current=JSON.parse(localStorage.getItem(key)||JSON.stringify(emptyState()));
  const id=crypto.randomUUID();
  const next=append(current,'task.put',{id,title:'合成旧页探索',kind:'glimpse',prompt:'仅模拟v1.5协议',career:'intel',parents:[],archived:false},'old-browser');
  localStorage.setItem('wanxiang-backup-v1',JSON.stringify(current));localStorage.setItem(key,JSON.stringify(next));document.getElementById('count').textContent=String(next.events.length);
};
navigator.serviceWorker.register('./sw.js');`;
const oldWorker=`const name=${JSON.stringify(prefix+'legacy-fixture')};const files=['./','./index.html','./legacy.js','./js/engine.js','./js/catalog.js','./js/director.js'];
self.addEventListener('install',event=>event.waitUntil(caches.open(name).then(cache=>cache.addAll(files)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{if(event.request.method==='GET'&&new URL(event.request.url).origin===self.location.origin)event.respondWith(caches.open(name).then(cache=>cache.match(event.request)).then(response=>response||fetch(event.request)));});`;
const server=createServer(async(request,response)=>{
  try{
    const path=new URL(request.url,'http://localhost').pathname;
    if(!path.startsWith(scope))throw new Error('path');
    const relative=path.slice(scope.length)||'index.html';
    const file=resolve(root,relative);
    if(!file.startsWith(root+sep))throw new Error('path');
    let content=revision===1&&relative==='index.html'?oldHtml:revision===1&&relative==='legacy.js'?oldScript:revision===1&&relative==='sw.js'?oldWorker:await readFile(file);
    if(revision===2&&relative==='sw.js')content=content.toString()+"\nself.addEventListener('activate',event=>event.waitUntil(new Promise(resolve=>setTimeout(resolve,250))));";
    const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'};
    response.writeHead(200,{'Content-Type':types[extname(file)]||'text/plain','Cache-Control':'no-store'});response.end(content);
  }catch{response.writeHead(404);response.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await playwright[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_PATH:process.env.BROWSER_PATH});
const errors=[];
try{
  const context=await browser.newContext();
  context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
  const old=await context.newPage();await old.goto(origin+scope);await old.locator('#legacy-add').click();
  await old.evaluate(async()=>{await navigator.serviceWorker.ready;});
  await old.reload();await old.locator('#draft').fill('旧页面尚未提交的兴趣');
  const first=await old.evaluate(()=>localStorage.getItem('wanxiang-state-v1'));
  revision=2;
  await old.evaluate(async()=>{
    const registration=await navigator.serviceWorker.getRegistration();
    const activated=new Promise((resolve,reject)=>registration.addEventListener('updatefound',()=>{
      const worker=registration.installing;
      worker.addEventListener('statechange',()=>{
        if(worker.state==='activated')resolve();
        if(worker.state==='redundant')reject(new Error('New application shell failed to activate'));
      });
    },{once:true}));
    await registration.update();await activated;
  });
  await old.waitForFunction(async()=>{
    const registration=await navigator.serviceWorker.getRegistration();
    return registration.active?.state==='activated'&&navigator.serviceWorker.controller===registration.active;
  });
  await old.waitForFunction(async oldName=>!(await caches.keys()).includes(oldName),prefix+'legacy-fixture');
  assert.equal(await old.locator('#draft').inputValue(),'旧页面尚未提交的兴趣');
  const current=await context.newPage();await current.goto(origin+scope+'#settings');await current.locator('.archive-panel').waitFor();
  assert.deepEqual(await savedState(current),JSON.parse(first));
  await old.locator('#legacy-add').click();await old.locator('#count').filter({hasText:'2'}).waitFor();
  await current.locator('.archive-tally').filter({hasText:'2 项探索'}).waitFor();
  await current.locator('.topbar [data-action=new]').click();await current.locator('#director-idea').fill('新版本学习想法');
  await current.locator('#director-rule').click();await current.locator('#director-accept').click();await current.locator('#director-dialog').waitFor({state:'hidden'});
  assert.equal((await savedState(current)).events.length,3);
  assert.equal(await old.evaluate(()=>JSON.parse(localStorage.getItem('wanxiang-state-v1')).events.length),2);
  await old.locator('#legacy-add').click();
  await current.locator('#other-quests summary').filter({hasText:'3'}).waitFor();
  assert.equal((await savedState(current)).events.length,4);
  const expected=await savedState(current);
  await old.reload();await old.locator('#main[data-view]').waitFor();assert.deepEqual(await savedState(old),expected);
  const original=await current.evaluate(()=>new Promise(resolve=>{
    const open=indexedDB.open('wanxiang-archives-v2');
    open.onsuccess=()=>{const db=open.result,request=db.transaction('legacy').objectStore('legacy').get('source-v1');request.onsuccess=()=>{db.close();resolve(request.result);};};
  }));
  assert.equal(original.raw,first);assert.equal(original.owner,scope);
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  await current.reload();await current.locator('#main[data-view]').waitFor();assert.deepEqual(await savedState(current),expected);
  assert.deepEqual(errors,[]);
  console.log(`MIGRATION PASS ${engine}: real Service Worker upgrade with delayed activation and confirmed controller takeover; unsent draft untouched; late legacy writes absorbed; original retained; IndexedDB only; offline reopen.`);
}catch(error){
  for(const context of browser.contexts())for(const page of context.pages()){
    console.error('MIGRATION DIAGNOSTIC',await page.title().catch(()=>''),await page.locator('h1,h2,.error-box,#count').allTextContents().catch(()=>[]));
  }
  console.error('Page errors',errors);throw error;
}finally{await browser.close();if(server.listening){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}}
