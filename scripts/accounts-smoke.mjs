import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import {accountFixture} from '../tests/helpers/account-fixture.mjs';
import {handleCloud} from './cloud-server.mjs';
import {savedState,waitForEvents} from '../tests/helpers/browser-archive.mjs';
import {decrypt,fromBase64} from '../app/js/crypto.js';
import {materialize} from '../app/js/engine.js';
import {createCloudService} from '../cloud/service.mjs';

const playwright=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const engine=process.env.BROWSER_ENGINE||'chromium';
assert.ok(['chromium','webkit','firefox'].includes(engine));
const browser=await playwright[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_PATH:process.env.BROWSER_PATH});
const root=resolve(process.argv.includes('--dist')?'dist':'app'),errors=[],bodies=[];
let fixture,origin;
const server=createServer(async(request,response)=>{
  try{
    if(request.url.startsWith('/api/cloud/'))return await handleCloud(request,response,fixture.service);
    const path=new URL(request.url,'http://localhost').pathname;
    if(!path.startsWith('/game/'))throw new Error('scope');
    const relative=path.slice('/game/'.length)||'index.html';
    const file=resolve(root,relative);if(!file.startsWith(root+sep))throw new Error('path');
    const data=relative==='js/cloud-config.js'?`export const CLOUD_ORIGIN='';export const ACCOUNT_ORIGIN=${JSON.stringify(origin)};`:await readFile(file);
    const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'};
    response.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Cache-Control':'no-store'});response.end(data);
  }catch{response.writeHead(404);response.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
origin=`http://127.0.0.1:${server.address().port}`;
fixture=accountFixture({origin,path:'/game/'});
const output=`test-results/accounts-${engine}`;
const secrets={alice:'alice-synthetic-archive-secret',bob:'bob-separate-archive-secret'};
const synced=page=>page.locator('#connection-status').filter({hasText:'已同步'}).waitFor();
async function device(user,width){
  const context=await browser.newContext({viewport:{width,height:844}});
  let userName=user;
  const requests=[];
  context.on('request',request=>{requests.push(request.url());if(request.url().startsWith(origin+'/api/'))bodies.push(request.postData()||'');});
  await context.route('https://github.com/login/oauth/authorize?**',route=>{
    const url=new URL(route.request().url());
    assert.equal(url.searchParams.get('scope'),'offline_access');assert.equal(url.searchParams.get('code_challenge_method'),'S256');
    const target=new URL(url.searchParams.get('redirect_uri'));assert.equal(target.href,origin+'/game/');
    target.searchParams.set('code',userName);target.searchParams.set('state',url.searchParams.get('state'));
    return engine==='webkit'?route.fulfill({status:200,contentType:'text/html',body:`<meta http-equiv="refresh" content="0;url=${target.href.replaceAll('&','&amp;')}">`}):route.fulfill({status:302,headers:{Location:target.href},body:''});
  });
  const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+'/game/#settings');await page.locator('.archive-panel').waitFor();
  return {page,context,requests,switchUser:next=>userName=next};
}
async function record(page,topic){
  await page.locator('.topbar [data-action=new]').click();await page.locator('#director-idea').fill(topic);await page.locator('#director-rule').click();await page.locator('#director-accept').click();await page.locator('#director-dialog').waitFor({state:'hidden'});
}
async function complete(page){
  await page.locator('#nav a[href="#explore"]').click();
  await page.locator('.focus-slot [data-action=complete]').click();
  await page.locator('#complete-form [name=note]').fill('账号双端合成收获，不包含真实学习内容。');
  await page.locator('#complete-form [name=source]').fill('隔离测试资料');
  await page.locator('#complete-submit').click();
  await page.locator('#settlement-dialog').waitFor();
  await page.locator('#settlement-dialog [data-close]').click();
}
async function login(page){
  await page.locator('a[href="#settings"]').click();await page.locator('[data-cloud=login]').click();await page.locator('#cloud-unlock-form').waitFor();
}
async function unlock(page,user,wait=true){
  await page.locator('#cloud-unlock-form [name=password]').fill(secrets[user]);
  if(await page.locator('#cloud-unlock-form [name=confirmation]').count())await page.locator('#cloud-unlock-form [name=confirmation]').fill(secrets[user]);
  await page.locator('#cloud-unlock-form [name=consent]').check();await page.locator('#cloud-unlock-form [name=remember]').check();
  await page.locator('#cloud-unlock-form [type=submit]').click();if(wait)await synced(page);
}
async function decrypted(user){
  const file=fixture.archives.read(user==='alice'?101:202);
  return file?decrypt(JSON.parse(new TextDecoder().decode(fromBase64(file.content))),secrets[user]):null;
}
try{
  await mkdir(output,{recursive:true});
  const first=await device('alice',1366),second=await device('alice',390),other=await device('bob',320);
  assert.equal(await first.page.locator('.cloud-panel h2').textContent(),'账号同步');
  assert.equal(await first.page.locator('#account-entry').isVisible(),true);
  assert.equal(await first.page.locator('#account-entry').textContent(),'登录同步');
  assert.equal(await first.page.locator('.settings-page>section').first().getAttribute('aria-label'),'云存档');
  assert.equal(first.requests.some(url=>url.includes('/api/cloud/')),false);
  await record(first.page,'Alice公开版访客探索');
  assert.equal(fixture.query('SELECT COUNT(*) AS count FROM player_archives')[0].count,0);
  await login(first.page);assert.equal(await first.page.locator('a[href*="installations"]').count(),0);
  assert.equal(fixture.query('SELECT COUNT(*) AS count FROM player_archives')[0].count,0);
  await unlock(first.page,'alice');await first.page.locator('.cloud-account').filter({hasText:'此设备已信任'}).waitFor();
  assert.deepEqual(await decrypted('alice'),await savedState(first.page));
  await record(second.page,'Alice手机访客探索');await login(second.page);await unlock(second.page,'alice');
  await first.page.locator('#sync-now').click();await synced(first.page);
  assert.equal((await savedState(first.page)).events.length,2);
  assert.deepEqual(await savedState(first.page),await savedState(second.page));
  assert.equal(await first.page.locator('#account-entry').textContent(),'我的账号');
  await complete(first.page);await synced(first.page);
  await second.page.locator('#sync-now').click();await synced(second.page);await waitForEvents(second.page,3);
  await complete(second.page);await synced(second.page);
  await first.page.locator('#sync-now').click();await synced(first.page);await waitForEvents(first.page,4);
  assert.deepEqual(await savedState(first.page),await savedState(second.page));
  assert.equal(materialize(await savedState(first.page)).xp,24);
  await second.context.setOffline(true);
  await record(second.page,'Alice手机断网探索');await complete(second.page);
  assert.equal(materialize(await savedState(second.page)).xp,36);
  assert.equal((await decrypted('alice')).events.length,4);
  await second.context.setOffline(false);await synced(second.page);
  await first.page.locator('#sync-now').click();await synced(first.page);await waitForEvents(first.page,6);
  assert.deepEqual(await savedState(first.page),await savedState(second.page));
  assert.deepEqual(await decrypted('alice'),await savedState(first.page));
  await first.page.locator('#account-entry').click();
  await first.page.locator('.cloud-account').filter({hasText:'alice'}).waitFor();
  await second.page.locator('#account-entry').click();
  await record(other.page,'Bob另一份独立探索');await login(other.page);await unlock(other.page,'bob');
  assert.equal((await savedState(other.page)).events.length,1);
  assert.deepEqual(await decrypted('bob'),await savedState(other.page));
  assert.equal((await decrypted('alice')).events.length,6);
  await first.page.reload();await synced(first.page);assert.equal(await first.page.locator('#cloud-unlock-form').count(),0);
  await first.page.screenshot({path:`${output}/desktop.png`});await second.page.screenshot({path:`${output}/mobile.png`});
  for(const {page} of [first,second,other])assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth),false);
  await first.page.locator('[data-cloud=logout]').click();await first.page.locator('#cloud-forget-confirm').click();await first.page.locator('[data-cloud=login]').waitFor();
  first.switchUser('bob');await first.page.locator('[data-cloud=login]').click();
  await first.page.locator('.cloud-notice').filter({hasText:'已关联另一个账号'}).waitFor();
  assert.equal(await first.page.locator('#cloud-unlock-form').count(),0);assert.equal((await decrypted('bob')).events.length,1);
  assert.equal((await savedState(first.page)).events.length,6);
  await first.page.evaluate(()=>localStorage.removeItem('wanxiang-cloud-binding'));
  await first.page.reload();await first.page.locator('[data-cloud=login]').waitFor();
  await first.page.locator('[data-cloud=login]').click();await first.page.locator('.cloud-notice').filter({hasText:'已关联另一个账号'}).waitFor();
  assert.equal((await decrypted('bob')).events.length,1);
  const racing=await device('alice',390),bobTab=await racing.context.newPage();
  bobTab.setDefaultTimeout(10000);bobTab.on('pageerror',error=>errors.push(error.message));
  await bobTab.route('https://github.com/login/oauth/authorize?**',route=>{
    const request=new URL(route.request().url()),target=new URL(request.searchParams.get('redirect_uri'));
    target.searchParams.set('code','bob');target.searchParams.set('state',request.searchParams.get('state'));
    return engine==='webkit'?route.fulfill({status:200,contentType:'text/html',body:`<meta http-equiv="refresh" content="0;url=${target.href.replaceAll('&','&amp;')}">`}):route.fulfill({status:302,headers:{Location:target.href},body:''});
  });
  await bobTab.goto(origin+'/game/#settings');await bobTab.locator('.archive-panel').waitFor();
  await login(racing.page);await login(bobTab);
  await unlock(racing.page,'alice');await racing.page.locator('.cloud-account').filter({hasText:'此设备已信任'}).waitFor();
  await unlock(bobTab,'bob',false);await bobTab.locator('.cloud-notice').filter({hasText:'已关联另一个账号'}).waitFor();
  assert.equal((await savedState(bobTab)).events.length,6);
  const trusted=await racing.page.evaluate(async()=>{const {loadDevice}=await import('./js/trusted-device.js');return(await loadDevice())?.account.login;});
  assert.equal(trusted,'alice');
  await racing.page.reload();await synced(racing.page);
  assert.equal((await savedState(racing.page)).events.length,6);assert.equal((await decrypted('bob')).events.length,1);
  fixture.service=createCloudService({env:{...fixture.env,WANXIANG_ALLOWED_USER_IDS:'101'},store:fixture.store,archives:fixture.archives,fetcher:fixture.fetcher});
  await other.page.locator('#sync-now').click();
  await other.page.locator('#connection-status').filter({hasText:'账号未开通'}).waitFor();
  assert.equal(await other.page.locator('#account-entry').textContent(),'登录同步');
  assert.equal((await decrypted('bob')).events.length,1);
  await other.page.locator('[data-cloud=login]').click();
  await other.page.locator('.cloud-notice').filter({hasText:'尚未开通云同步'}).waitFor();
  assert.equal(await other.page.locator('#cloud-unlock-form').count(),0);
  await racing.page.locator('#sync-now').click();await synced(racing.page);
  assert.deepEqual(await decrypted('alice'),await savedState(racing.page));
  assert.ok(bodies.some(body=>body.includes('"content"')));
  assert.equal(bodies.some(body=>body.includes('Alice公开版访客探索')||body.includes('账号双端合成收获')||body.includes(secrets.alice)||body.includes(secrets.bob)),false);
  assert.equal(fixture.state.calls.some(call=>call.url.includes('/repos/')||call.url.includes('installations')),false);
  assert.deepEqual(errors,[]);
  console.log(`ACCOUNTS PASS ${engine}: visible login; desktop and phone settlements; offline automatic catch-up; encrypted progress equals both devices; isolated users; competing account binding; trusted reopen; no plaintext outbound.`);
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));fixture.close();}
