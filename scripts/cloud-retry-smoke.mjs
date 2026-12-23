import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {cloudFixture} from '../tests/helpers/cloud-fixture.mjs';
import {handleCloud} from './cloud-server.mjs';
import {emptyState,materialize} from '../app/js/engine.js';
import {encrypt,decrypt,toBase64,fromBase64} from '../app/js/crypto.js';
import {savedState} from '../tests/helpers/browser-archive.mjs';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.APP_URL||'http://127.0.0.1:4173';
assert.ok(['localhost','127.0.0.1'].includes(new URL(origin).hostname));
const fixture=cloudFixture({origin}),password='synthetic-retry-password';
let disconnectUntil=0,failures=0;
const errors=[];
const server=createServer(async(request,response)=>{
  try{
    if(Date.now()<disconnectUntil&&request.method==='POST'&&request.url==='/api/cloud/session'){
      failures++;request.socket.destroy();return;
    }
    await handleCloud(request,response,fixture.service);
  }catch(error){errors.push(error.message);response.writeHead(500);response.end();}
});
await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).once('error',reject));
const backend=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const synced=page=>page.locator('#connection-status').filter({hasText:'已同步'}).waitFor({timeout:25000});
try{
  fixture.state.cloud=toBase64(new TextEncoder().encode(JSON.stringify(await encrypt(emptyState(),password))));fixture.state.sha='0'.repeat(40);
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const page=await context.newPage();page.setDefaultTimeout(8000);page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+'/#settings');await page.locator('.archive-panel').waitFor();
  const login=await fixture.login();
  await page.evaluate(async({backend,login,password})=>{
    const {rememberDevice}=await import('./js/trusted-device.js');
    const {unlockKey}=await import('./js/crypto.js');
    const {credential,...account}=login;
    localStorage.setItem('wanxiang-cloud-origin',backend);
    await rememberDevice({origin:backend,credential,account,key:await unlockKey(password)});
    await navigator.serviceWorker.ready;
  },{backend,login,password});
  await page.reload();await synced(page);
  await page.locator('[data-action=new]').first().click();await page.locator('#director-idea').fill('模拟网络断开时的探索');
  await page.locator('#director-rule').click();await page.locator('#director-accept').click();await page.locator('#director-dialog').waitFor({state:'hidden'});
  await page.locator('.focus-slot .primary').click();await page.locator('#complete-form [name=note]').fill('这段未完成的合成输入不应被同步状态刷新清空。');
  disconnectUntil=Date.now()+10000;
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await page.locator('#connection-status').filter({hasText:'无法连接云端'}).waitFor();
  const failedAt=Date.now();
  disconnectUntil=0;
  assert.equal(await page.evaluate(()=>navigator.onLine),true);assert.ok(failures>=1);
  const before=await page.locator('#complete-form [name=note]').inputValue();
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('name')),'note');
  assert.ok(await page.locator('#complete-dialog').isVisible());
  await synced(page);
  const seconds=Math.round((Date.now()-failedAt)/1000);
  assert.ok(seconds>=12&&seconds<=25,`retry took ${seconds}s`);
  assert.equal(await page.locator('#complete-form [name=note]').inputValue(),before);
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('name')),'note');
  await page.locator('#complete-form [name=source]').fill('合成资料');await page.locator('#complete-submit').click();
  await page.locator('#settlement-dialog').waitFor();await page.locator('#settlement-dialog [data-close]').click();await synced(page);
  const local=await savedState(page);
  const remote=await decrypt(JSON.parse(new TextDecoder().decode(fromBase64(fixture.state.cloud))),password);
  assert.deepEqual(remote,local);assert.equal(materialize(local).xp,12);assert.deepEqual(errors,[]);
  console.log(`RETRY PASS: actual socket disconnect while navigator.onLine=true; automatic ${seconds}s retry; open input and focus preserved; exact encrypted events and 12XP.`);
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
