import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { materialize, merge } from '../app/js/engine.js';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const url = process.env.APP_URL||'http://127.0.0.1:4173';
assert.ok(['127.0.0.1','localhost'].includes(new URL(url).hostname));
const until = Date.parse(process.argv[2]) || Date.now()+60000;
const started = Date.now();
const errors = [];
const log = (...values) => console.log(new Date().toISOString(), ...values);
let cycle = 0;
try {
  const context = await browser.newContext({viewport:{width:375,height:790}});
  await context.route('**/*', route => new URL(route.request().url()).origin===url ? route.continue() : route.abort());
  const tabs = await Promise.all([context.newPage(),context.newPage()]);
  for (const tab of tabs) {
    tab.on('pageerror',error=>errors.push(error.message));
    tab.setDefaultTimeout(10000);
    await tab.goto(url);
    await tab.evaluate(async()=>{await navigator.serviceWorker.ready;});
    await tab.reload();
  }
  do {
    cycle++;
    const offline = cycle%3===0;
    await context.setOffline(offline);
    await Promise.all(tabs.map(async(tab,index)=>{
      if (cycle%5===0 || offline) await tab.reload();
      await tab.locator('#main[data-view]').waitFor();
      await tab.evaluate(async id=>{
        const {atomicUpdate}=await import('./js/storage.js');
        const {append}=await import('./js/engine.js');
        const task={id,title:`测试 ${id}`,kind:'glimpse',career:'intel',prompt:'',parents:[],archived:false};
        await atomicUpdate(state=>append(state,'task.put',task,'test'));
        await atomicUpdate(state=>append(state,'slot.put',{taskId:id,slot:'done',note:'独立测试记录',source:'测试来源',active:true},'test'));
      },`soak-${cycle}-${index}`);
    }));
    const ready=Date.now();
    await Promise.all(tabs.map(tab=>tab.waitForFunction(expected=>JSON.parse(localStorage.getItem('wanxiang-state-v1')).events.length===expected,cycle*4,{timeout:3000})));
    const elapsed=Date.now()-ready;
    const snapshots = await Promise.all(tabs.map(tab=>tab.evaluate(()=>JSON.parse(localStorage.getItem('wanxiang-state-v1')))));
    assert.ok(JSON.stringify(snapshots[0])===JSON.stringify(snapshots[1]),`round ${cycle}: snapshots differ`);
    const view = materialize(merge(...snapshots));
    assert.equal(view.xp,cycle*24);
    assert.equal(view.done.size,cycle*2);
    assert.deepEqual(errors,[]);
    for(const tab of tabs){
      assert.equal(await tab.locator('.focus-slot').count(),1);
      assert.equal(await tab.locator('.quest-grid').count(),0);
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth),false);
    }
    if(cycle%10===0||cycle===1||elapsed>100)log('round',cycle,offline?'offline':'online',snapshots[0].events.length,'events',view.xp,'XP',elapsed,'ms');
    await delay(Math.min(cycle<25?1000:30000,Math.max(0,until-Date.now())));
  } while (Date.now()<until);
  log('PASS',cycle,'rounds',Math.round((Date.now()-started)/1000),'seconds');
} finally {
  await browser.close();
}
