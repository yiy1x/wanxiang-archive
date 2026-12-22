import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {mkdir,writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {sessionStore} from '../cloud/store.mjs';
import {cloudFixture} from '../tests/helpers/cloud-fixture.mjs';
import {handleCloud} from './cloud-server.mjs';
import {emptyState,materialize} from '../app/js/engine.js';
import {decrypt,encrypt,toBase64,fromBase64} from '../app/js/crypto.js';

const origin=process.env.APP_URL||'http://127.0.0.1:4173';
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
const until=Date.parse(process.argv[2])||Date.now()+60000;
const playwright=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const engine=process.env.BROWSER_ENGINE||'chromium';
assert.ok(['chromium','webkit','firefox'].includes(engine));
const browser=await playwright[engine].launch({executablePath:engine==='chromium'?process.env.CHROMIUM_PATH:process.env.BROWSER_PATH});
const db=new DatabaseSync(':memory:');
const store=sessionStore((statement,...params)=>db.prepare(statement).all(...params));
const fixture=cloudFixture({origin,store});
const password='synthetic-soak-password';
const errors=[];
let preflights=0,conflicts=0,cycle=0,offlineRounds=0,summary={};
let devices=[];
const pause=Number(process.env.CLOUD_SOAK_PAUSE_MS||30000);
assert.ok(Number.isSafeInteger(pause)&&pause>=0&&pause<=300000);
const server=createServer(async(request,response)=>{
  try{
    if(request.method==='OPTIONS')preflights++;
    response.on('finish',()=>{if(response.statusCode===409)conflicts++;});
    await handleCloud(request,response,fixture.service);
  }catch(error){errors.push(error.message);response.writeHead(500);response.end();}
});
await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).once('error',reject));
const backend=`http://127.0.0.1:${server.address().port}`;
const preflight=await fetch(backend+'/api/cloud/read',{method:'OPTIONS',headers:{Origin:origin}});
assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),origin);
const started=Date.now();
const log=(...values)=>console.log(new Date().toISOString(),...values);
const waitSynced=page=>page.locator('#connection-status').filter({hasText:'已同步'}).waitFor();
const savedState=page=>page.evaluate(()=>JSON.parse(localStorage.getItem('wanxiang-state-v1')));
async function makeDevice(width){
  const context=await browser.newContext({viewport:{width,height:844}});
  const page=await context.newPage();page.setDefaultTimeout(14000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{
    const url=new URL(request.url());
    if(![backend,origin].includes(url.origin))errors.push('Unexpected origin: '+url.origin);
    if(url.origin===backend&&(request.postData()?.includes(password)||request.postData()?.includes('双设备合成笔记')))errors.push('Unexpected plaintext');
  });
  await page.goto(origin+'/#settings');await page.locator('.cloud-panel').waitFor();
  const login=await fixture.login();assert.ok(login.credential);
  await page.evaluate(async({backend,login,password})=>{
    const {rememberDevice}=await import('./js/trusted-device.js');
    const {unlockKey}=await import('./js/crypto.js');
    const {credential,...account}=login;
    localStorage.setItem('wanxiang-cloud-origin',backend);
    await rememberDevice({origin:backend,credential,account,key:await unlockKey(password)});
    await navigator.serviceWorker.ready;
  },{backend,login,password});
  await page.reload();await waitSynced(page);
  return {context,page};
}
async function record(page,id){
  await page.evaluate(async id=>{
    const {atomicUpdate}=await import('./js/storage.js');
    const {append}=await import('./js/engine.js');
    const task={id,title:`双端测试 ${id}`,kind:'glimpse',prompt:'',parents:[],career:'intel',archived:false};
    const slot={taskId:id,slot:'done',note:'双设备合成笔记，仅本地隔离测试',source:'合成资料',active:true};
    await atomicUpdate(state=>append(append(state,'task.put',task,id),'slot.put',slot,id));
    document.dispatchEvent(new Event('visibilitychange'));
  },id);
}
async function remoteState(){
  return decrypt(JSON.parse(new TextDecoder().decode(fromBase64(fixture.state.cloud))),password);
}
try{
  await mkdir('test-results',{recursive:true});
  fixture.state.cloud=toBase64(new TextEncoder().encode(JSON.stringify(await encrypt(emptyState(),password))));
  fixture.state.sha='0'.repeat(40);
  const [phone,desktop]=await Promise.all([makeDevice(375),makeDevice(1366)]);
  devices=[phone,desktop];
  do{
    cycle++;
    const offline=cycle%3===0;
    if(offline){offlineRounds++;if(engine!=='webkit')await phone.context.setOffline(true);}
    if(cycle%5===0){await Promise.all(devices.map(async({page})=>{await page.reload();await page.locator('.cloud-account').waitFor();}));}
    if(offline&&engine==='webkit')await phone.context.setOffline(true);
    if(cycle%4===0)fixture.state.conflict=1;
    if(cycle%8===0)fixture.advance(9*60*60*1000);
    fixture.advance(90000);
    const before=fixture.state.writes;
    await Promise.all(devices.map(({page},index)=>record(page,`cloud-${cycle}-${index}`)));
    if(offline){
      await phone.page.locator('#connection-status').filter({hasText:/离线|未完成|无法连接/}).waitFor();
      assert.ok((await savedState(phone.page)).events.length>=cycle*4-2);
      await phone.context.setOffline(false);
      await phone.page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    }
    for(let check=0;check<120&&fixture.state.writes<before+2;check++)await delay(100);
    assert.ok(fixture.state.writes>=before+2,`round ${cycle}: scheduled foreground upload did not finish`);
    await Promise.all(devices.map(async({page})=>{await page.locator('#sync-now').click();await waitSynced(page);}));
    for(const {page} of devices)await page.waitForFunction(count=>JSON.parse(localStorage.getItem('wanxiang-state-v1')).events.length===count,cycle*4,{timeout:10000});
    const [left,right,remote]=await Promise.all([savedState(phone.page),savedState(desktop.page),remoteState()]);
    assert.deepEqual(left,right);assert.deepEqual(left,remote);
    const result=materialize(left);assert.equal(result.xp,cycle*24);assert.equal(result.done.size,cycle*2);
    assert.ok(preflights>0);assert.deepEqual(errors,[]);
    summary={engine,started:new Date(started).toISOString(),last:new Date().toISOString(),rounds:cycle,events:left.events.length,xp:result.xp,offlineRounds,conflicts,preflights,writes:fixture.state.writes,refreshes:fixture.state.refreshes,errors:errors.length};
    await writeFile(`test-results/cloud-soak-${engine}.json`,JSON.stringify(summary,null,2));
    if(cycle===1||cycle%5===0)log('round',cycle,'events',left.events.length,'writes',fixture.state.writes,'conflicts',conflicts,'offline',offlineRounds);
    await delay(Math.min(cycle<4?1000:pause,Math.max(0,until-Date.now())));
  }while(Date.now()<until);
  await writeFile(`test-results/cloud-soak-${engine}.json`,JSON.stringify({...summary,completed:new Date().toISOString(),elapsedSeconds:Math.round((Date.now()-started)/1000),passed:true},null,2));
  log('CLOUD SOAK PASS',cycle,'rounds',Math.round((Date.now()-started)/1000),'seconds',conflicts,'conflicts',offlineRounds,'offline',fixture.state.writes,'writes',fixture.state.refreshes,'token refreshes');
}catch(error){
  const pages=await Promise.all(devices.map(({page})=>page.evaluate(()=>({online:navigator.onLine,status:document.getElementById('connection-status')?.textContent,panel:document.querySelector('.cloud-panel')?.textContent,events:JSON.parse(localStorage.getItem('wanxiang-state-v1')||'{"events":[]}').events.length})).catch(failure=>({error:failure.message}))));
  await writeFile(`test-results/cloud-soak-${engine}.json`,JSON.stringify({...summary,failed:new Date().toISOString(),elapsedSeconds:Math.round((Date.now()-started)/1000),passed:false,error:error.message,pages},null,2));
  throw error;
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));db.close();}
