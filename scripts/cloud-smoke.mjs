import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {createServer} from 'node:http';
import {cloudFixture} from '../tests/helpers/cloud-fixture.mjs';
import {materialize} from '../app/js/engine.js';
import {handleCloud} from './cloud-server.mjs';

const playwright=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const engine=process.env.BROWSER_ENGINE||'chromium';
assert.ok(['chromium','webkit','firefox'].includes(engine));
const origin=process.env.APP_URL||'http://127.0.0.1:4173';
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
const password='synthetic-archive-password';
const fixture=cloudFixture({origin});
const browser=await playwright[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_PATH:process.env.BROWSER_PATH});
const errors=[],transmissions=[];
let failedReads=0;
const trace=(...values)=>{if(process.env.CLOUD_DEBUG)console.log(engine,...values);};
const server=createServer(async(request,response)=>{
  try{
    trace('cloud route',request.method,request.url,request.headers.origin);
    if(failedReads&&request.method==='POST'&&request.url==='/api/cloud/read'){
      failedReads--;request.resume();response.writeHead(503,{'Access-Control-Allow-Origin':origin,'Content-Type':'application/json'});response.end(JSON.stringify({error:'read_failed'}));return;
    }
    await handleCloud(request,response,fixture.service);
  }catch(error){errors.push(error.message);response.writeHead(500);response.end();}
});
await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).once('error',reject));
const backend=`http://127.0.0.1:${server.address().port}`;
const output=`test-results/cloud-${engine}`;
await mkdir(output,{recursive:true});
const waitSynced=page=>page.locator('#connection-status').filter({hasText:/已同步/}).waitFor();
const click=(page,selector)=>page.locator(selector).click();
async function context(width){
  const context=await browser.newContext({viewport:{width,height:844}});
  await context.addInitScript(backend=>localStorage.setItem('wanxiang-cloud-origin',backend),backend);
  context.on('request',request=>{if(new URL(request.url()).origin===backend)transmissions.push({body:request.postData()||'',headers:request.headers()});});
  await context.route('https://github.com/login/oauth/authorize?**',route=>{
    const url=new URL(route.request().url());
    assert.equal(url.searchParams.get('code_challenge_method'),'S256');assert.equal(url.searchParams.get('scope'),'offline_access');
    const target=new URL(url.searchParams.get('redirect_uri'));target.searchParams.set('code','valid');target.searchParams.set('state',url.searchParams.get('state'));
    assert.equal(target.origin,origin);
    if(engine==='webkit')return route.fulfill({status:200,contentType:'text/html',body:`<meta http-equiv="refresh" content="0;url=${target.href.replaceAll('&','&amp;')}">`});
    return route.fulfill({status:302,headers:{Location:target.href},body:''});
  });
  const page=await context.newPage();page.setDefaultTimeout(9000);page.on('pageerror',error=>errors.push(error.message));
  page.on('requestfailed',request=>trace('request failure',new URL(request.url()).pathname,request.failure()?.errorText));
  page.on('console',message=>{if(message.type()==='error')trace('console',message.text().split('?')[0]);});
  page.on('framenavigated',frame=>trace('nav',frame.url().split('?')[0]));
  await page.goto(`${origin}/#settings`);await page.locator('.cloud-panel').waitFor();
  return {context,page};
}
async function make(page,title){
  await click(page,'.status-controls [data-action=new]');await page.locator('#director-idea').fill(title);await click(page,'#director-rule');await click(page,'#director-accept');
  await page.locator('#director-dialog').waitFor({state:'hidden'});
  await click(page,'.focus-slot .primary');await page.locator('#complete-form [name=note]').fill('虚构验收笔记，不是真实个人资料。');
  await page.locator('#complete-form [name=source]').fill('测试来源');await click(page,'#complete-submit');
  await page.locator('#settlement-dialog').waitFor();await click(page,'#settlement-dialog [data-close]');
}
async function login(page){
  await click(page,'[data-cloud=login]');await page.locator('#cloud-unlock-form').waitFor();
  assert.equal(new URL(page.url()).search,'');
  assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).some(key=>key.startsWith('wanxiang-login'))),false);
}
async function unlock(page,{secret=password,remember=true}={}){
  await page.locator('#cloud-unlock-form [name=password]').fill(secret);
  if(await page.locator('#cloud-unlock-form [name=confirmation]').count())await page.locator('#cloud-unlock-form [name=confirmation]').fill(secret);
  await page.locator('#cloud-unlock-form [name=consent]').check();
  await page.locator('#cloud-unlock-form [name=remember]').setChecked(remember);
  await click(page,'#cloud-unlock-form [type=submit]');
}
async function savedState(page){return page.evaluate(()=>JSON.parse(localStorage.getItem('wanxiang-state-v1')||'{"schema":1,"events":[]}'));}
async function trusted(page){return page.evaluate(async()=>{
  const {loadDevice}=await import('./js/trusted-device.js');const record=await loadDevice();
  return record?{login:record.account.login,extractable:record.key.extractable,keyType:record.key.algorithm.name}:null;
});}

try{
  const desktop=await context(1366),phone=await context(390);
  await desktop.page.screenshot({path:`${output}/before-desktop.png`});
  await make(desktop.page,'电脑的第一条模拟见闻');
  await click(desktop.page,'a[href="#settings"]');failedReads=1;await click(desktop.page,'[data-cloud=login]');
  await desktop.page.locator('[data-cloud=probe]').filter({hasText:'重试读取云存档'}).waitFor();
  assert.equal(await desktop.page.locator('#cloud-unlock-form').count(),0);assert.equal(fixture.state.writes,0);
  await click(desktop.page,'[data-cloud=probe]');await desktop.page.locator('#cloud-unlock-form').waitFor();
  assert.equal(await desktop.page.locator('#sync-form').count(),0);
  await desktop.page.locator('#cloud-unlock-form [name=password]').fill(password);
  await desktop.page.locator('#cloud-unlock-form [name=confirmation]').fill('different-long-password');
  await desktop.page.locator('#cloud-unlock-form [name=consent]').check();await click(desktop.page,'#cloud-unlock-form [type=submit]');
  await desktop.page.locator('.cloud-notice').filter({hasText:'两次口令不一致'}).waitFor();assert.equal(fixture.state.writes,0);
  assert.equal(fixture.state.writes,0);await desktop.page.screenshot({path:`${output}/unlock-desktop.png`});
  await unlock(desktop.page);await waitSynced(desktop.page);
  await desktop.page.locator('.cloud-account').filter({hasText:'此设备已信任'}).waitFor();
  assert.equal(fixture.state.writes,1);assert.equal((await trusted(desktop.page)).extractable,false);
  await login(phone.page);const writes=fixture.state.writes;await unlock(phone.page,{secret:'wrong-but-long-password'});
  await phone.page.locator('.cloud-notice').filter({hasText:'口令不匹配'}).waitFor();
  assert.equal(fixture.state.writes,writes);assert.equal(await trusted(phone.page),null);
  await unlock(phone.page);await waitSynced(phone.page);await phone.page.locator('.cloud-account').filter({hasText:'此设备已信任'}).waitFor();
  assert.equal(materialize(await savedState(phone.page)).xp,12);
  await make(phone.page,'手机的独立模拟见闻');await waitSynced(phone.page);
  await click(desktop.page,'#sync-now');await waitSynced(desktop.page);assert.deepEqual(await savedState(desktop.page),await savedState(phone.page));
  await desktop.page.reload();await waitSynced(desktop.page);assert.equal(await desktop.page.locator('#cloud-unlock-form').count(),0);
  const third=await desktop.context.newPage();third.on('pageerror',error=>errors.push(error.message));await third.goto(`${origin}/#settings`);await waitSynced(third);
  await phone.page.evaluate(async()=>{await navigator.serviceWorker.ready;});await phone.page.reload();await waitSynced(phone.page);
  await phone.context.unroute('https://github.com/login/oauth/authorize?**');
  await phone.page.reload();await waitSynced(phone.page);
  trace('offline readiness',await phone.page.evaluate(async()=>({controlled:!!navigator.serviceWorker.controller,cacheHit:!!await caches.match(location.origin+'/'),keys:await caches.keys()})));
  await phone.context.setOffline(true);
  if(engine!=='webkit')await phone.page.reload();
  await phone.page.locator('#main[data-view]').waitFor();
  await make(phone.page,'离线的独立模拟见闻');assert.equal(materialize(await savedState(phone.page)).xp,36);
  const beforeOnline=fixture.state.writes;await phone.context.setOffline(false);
  await waitSynced(phone.page);assert.ok(fixture.state.writes>beforeOnline);
  await click(desktop.page,'#sync-now');await waitSynced(desktop.page);assert.equal(materialize(await savedState(desktop.page)).xp,36);
  await click(phone.page,'a[href="#settings"]');await phone.page.locator('#main[data-view=settings] .cloud-panel').waitFor();await phone.page.screenshot({path:`${output}/ready-mobile.png`});
  assert.equal(await phone.page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth),false);
  fixture.advance(9*60*60*1000);await click(phone.page,'#sync-now');await waitSynced(phone.page);assert.ok(fixture.state.refreshes>=1);
  await click(desktop.page,'[data-cloud=logout]');await click(desktop.page,'#cloud-forget-confirm');
  await desktop.page.locator('[data-cloud=login]').waitFor();await third.locator('[data-cloud=login]').waitFor();
  assert.equal(await trusted(desktop.page),null);assert.equal(materialize(await savedState(desktop.page)).xp,36);
  const logouts=fixture.state.calls.length;await desktop.page.reload();await desktop.page.locator('.cloud-panel').waitFor();
  assert.equal(await desktop.page.locator('#cloud-unlock-form').count(),0);assert.ok(await desktop.page.locator('[data-cloud=login]').isVisible());
  assert.equal(fixture.state.calls.length,logouts);
  assert.ok(await trusted(phone.page));
  const lockRecord=await phone.page.evaluate(async()=>{
    const record=await new Promise((resolve,reject)=>{
      const open=indexedDB.open('wanxiang-trusted-device-v1',1);open.onerror=()=>reject(open.error);open.onsuccess=()=>{const db=open.result,request=db.transaction('devices').objectStore('devices').get(location.pathname);request.onsuccess=()=>{resolve(request.result);db.close();};};
    });
    let cannotExport=false;try{await crypto.subtle.exportKey('raw',record.unlock);}catch{cannotExport=true;}
    return {cannotExport,serialized:JSON.stringify(record),name:record.unlock.algorithm.name};
  });
  assert.equal(lockRecord.cannotExport,true);assert.equal(lockRecord.name,'PBKDF2');assert.equal(lockRecord.serialized.includes(password),false);assert.equal(lockRecord.serialized.includes('ghu_'),false);
  fixture.state.revoked=true;await click(phone.page,'#sync-now');await phone.page.locator('[data-cloud=login]').waitFor();
  assert.equal(await trusted(phone.page),null);assert.equal(materialize(await savedState(phone.page)).xp,36);
  assert.ok(transmissions.some(item=>item.body.includes('"content"')));
  assert.equal(transmissions.some(item=>item.body.includes(password)||item.body.includes('虚构验收笔记')),false);
  for(const page of [desktop.page,phone.page])assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('ghu_')||JSON.stringify(localStorage).includes('synthetic-archive-password')),false);
  fixture.state.revoked=false;
  const guest=await context(320);await login(guest.page);await unlock(guest.page,{remember:false});await waitSynced(guest.page);
  assert.equal(await trusted(guest.page),null);assert.equal(materialize(await savedState(guest.page)).xp,36);
  await guest.page.reload();await guest.page.locator('[data-cloud=login]').waitFor();assert.equal(await guest.page.locator('#cloud-unlock-form').count(),0);
  await guest.page.goto(`${origin}/?state=unrelated&code=valid`);await guest.page.locator('.cloud-notice').filter({hasText:'登录请求已失效'}).waitFor();
  assert.equal(new URL(guest.page.url()).search,'');
  assert.equal(await guest.page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth),false);
  assert.deepEqual(errors,[]);
  console.log('CLOUD PASS: isolated GitHub App PKCE roundtrip; exact account/vault; failed first read cannot skip confirmation; manual login isolation; first encryption; wrong password no writes; 2 devices merge; remembered reload; offline resume; token refresh; logout other tabs; provider revocation; no plaintext note/password sent.');
}catch(error){
  for(const context of browser.contexts())for(const page of context.pages()){
    if(new URL(page.url()).origin!==origin)continue;
    trace('view state',await page.locator('.cloud-panel').allTextContents().catch(()=>[]));
  }
  trace('page errors',errors);
  throw error;
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
