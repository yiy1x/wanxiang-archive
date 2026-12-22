import assert from 'node:assert/strict';
import {materialize} from '../app/js/engine.js';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.APP_URL||'http://127.0.0.1:4173';
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const events=[];
const add=(type,data)=>{const index=events.length;events.push({id:`event-${index}`,clock:index+1,at:'2026-12-22T00:00:00Z',device:'fixture',type,data});};
for(let index=0;index<3000;index++){
  const id=`task-${index}`;
  add('task.put',{id,title:`图鉴测试 ${index}`,kind:'glimpse',prompt:'独立测试',career:'intel',parents:[],archived:false});
  add('slot.put',{taskId:id,slot:'done',note:'合成测试记录，不含真实学习数据。',source:'原始来源',active:true});
}
const state={schema:1,events};assert.equal(materialize(state).xp,36000);
const errors=[];
try{
  const context=await browser.newContext({viewport:{width:390,height:844}});
  await context.addInitScript(state=>localStorage.setItem('wanxiang-state-v1',JSON.stringify(state)),state);
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  const started=Date.now();
  await page.goto(`${origin}/#knowledge`);
  await page.locator('.knowledge-card').first().waitFor();
  console.log('3000 tasks render',Date.now()-started,'ms',await page.locator('.knowledge-card').count(),'cards');
  const search=Date.now();
  await page.locator('#knowledge-search').fill('图鉴测试 2999');
  assert.equal(await page.locator('.knowledge-card').count(),1);
  console.log('search',Date.now()-search,'ms');
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await page.locator('#knowledge-search').inputValue(),'图鉴测试 2999');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth),false);
  assert.deepEqual(errors,[]);
  console.log('LIBRARY PASS: isolated 3000-task archive; exact XP; search retained after refresh; no horizontal overflow or page errors.');
}finally{await browser.close();}
