import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
let revision=1;
const root=resolve('app');
const server=createServer(async(request,response)=>{
  try{
    const pathname=new URL(request.url,'http://localhost').pathname;
    const scope=pathname.startsWith('/alpha/')?'alpha':pathname.startsWith('/beta/')?'beta':null;
    if(!scope)throw new Error('scope');
    const relative=pathname.slice(scope.length+2)||'index.html';
    const path=resolve(root,relative);
    if(!path.startsWith(root+sep))throw new Error('path');
    let content=await readFile(path);
    if(relative==='sw.js')content=Buffer.from(content.toString().replace('wanxiang-archive-v1',`test-version-${scope==='alpha'?revision:1}`));
    const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'};
    response.writeHead(200,{'Content-Type':types[extname(path)]||'text/plain','Cache-Control':'no-store'});response.end(content);
  }catch{response.writeHead(404);response.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
  const context=await browser.newContext();
  const first=await context.newPage(),second=await context.newPage();
  const errors=[];
  for(const [page,scope] of [[first,'alpha'],[second,'beta']]){
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`${origin}/${scope}/`);
    await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
    await page.reload();await page.locator('#main[data-view]').waitFor();
  }
  const keys=await first.evaluate(()=>caches.keys());
  assert.equal(keys.length,2);assert.ok(keys.some(key=>key.includes('%2Falpha%2F')));assert.ok(keys.some(key=>key.includes('%2Fbeta%2F')));
  await first.locator('[data-action=new]').first().click();await first.locator('#director-idea').fill('不要在更新时丢失这个想法');
  revision=2;
  await first.evaluate(async()=>{await (await navigator.serviceWorker.getRegistration()).update();});
  await first.waitForFunction(async()=>{
    const keys=await caches.keys();
    return keys.some(key=>key.includes('alpha')&&key.endsWith('test-version-2'))&&!keys.some(key=>key.includes('alpha')&&key.endsWith('test-version-1'));
  });
  assert.equal(await first.locator('#director-idea').inputValue(),'不要在更新时丢失这个想法');
  assert.equal(await second.evaluate(async()=>(await caches.keys()).some(key=>key.includes('beta')&&key.endsWith('test-version-1'))),true);
  await context.setOffline(true);
  for(const page of [first,second]){
    await page.reload();await page.locator('#main[data-view]').waitFor();
    await page.locator('[data-action=new]').first().click();
    await page.locator('#director-idea').fill('升级后离线任务');await page.locator('#director-rule').click();
    assert.match(await page.locator('#director-draft-tags').innerText(),/12 XP/);
  }
  assert.deepEqual(errors,[]);
  console.log('UPDATE PASS: isolated scope caches; complete new shell before activation; no forced reload or lost open draft; both scopes offline after upgrade; zero page errors.');
}finally{
  await browser.close();await new Promise(resolve=>server.close(resolve));
}
