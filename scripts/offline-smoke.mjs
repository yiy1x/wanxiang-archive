import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {savedState} from '../tests/helpers/browser-archive.mjs';

const playwright=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const engine=process.env.BROWSER_ENGINE||'chromium';
assert.ok(['chromium','webkit','firefox'].includes(engine));
const root=resolve(process.argv.includes('--dist')?'dist':'app');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
let requests=0;
const server=createServer(async(request,response)=>{
  requests++;
  try{
    const path=resolve(root,'.'+new URL(request.url,'http://localhost').pathname);
    const file=path===root?resolve(root,'index.html'):path;
    if(!file.startsWith(root+sep))throw new Error('path');
    const content=await readFile(file);
    response.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Cache-Control':'no-store'});response.end(content);
  }catch{response.writeHead(404);response.end();}
});
await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).once('error',reject));
const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await playwright[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_PATH:process.env.BROWSER_PATH});
const errors=[];
try{
  const context=await browser.newContext({viewport:{width:375,height:844}});
  const page=await context.newPage();page.setDefaultTimeout(10000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin);await page.locator('#main[data-view]').waitFor();
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  await page.reload();await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await page.locator('[data-action=new]').first().click();
  await page.locator('#director-idea').fill('合成离线前探索');await page.locator('#director-rule').click();await page.locator('#director-accept').click();
  await page.locator('#director-dialog').waitFor({state:'hidden'});
  const before=await savedState(page);assert.equal(before.events.length,1);
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  const stoppedAt=requests;
  await page.reload();await page.locator('#main[data-view]').waitFor();
  assert.deepEqual(await savedState(page),before);
  await page.locator('[data-action=new]').first().click();
  await page.locator('#director-idea').fill('真实断服后的合成探索');await page.locator('#director-rule').click();await page.locator('#director-accept').click();
  await page.locator('#director-dialog').waitFor({state:'hidden'});
  await page.locator('.focus-slot .primary').click();
  await page.locator('#complete-form [name=note]').fill('这是离线验收合成笔记。');await page.locator('#complete-form [name=source]').fill('合成来源');
  await page.locator('#complete-submit').click();await page.locator('#settlement-dialog').waitFor();await page.locator('#settlement-dialog [data-close]').click();
  assert.equal(await page.locator('.xp-line').textContent(),'12 / 24 XP');
  await page.reload();await page.locator('#main[data-view]').waitFor();
  assert.equal(await page.locator('.xp-line').textContent(),'12 / 24 XP');
  assert.equal(requests,stoppedAt);assert.deepEqual(errors,[]);assert.equal((await savedState(page)).events.length,3);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth),false);
  await mkdir('test-results',{recursive:true});
  await writeFile(`test-results/offline-${engine}.json`,JSON.stringify({engine,at:new Date().toISOString(),passed:true,serverStopped:true,reloadsAfterStop:2,localEvents:3,xp:12,pageErrors:0},null,2));
  console.log(`OFFLINE PASS ${engine}: real HTTP server stopped; no request interception/offline emulation; cached reload twice; new quest and exact reward retained.`);
}finally{await browser.close();if(server.listening){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}}
