import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { boardFixture } from './board-metrics.mjs';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.APP_URL||'http://127.0.0.1:4173';
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const errors=[];
await mkdir('test-results',{recursive:true});
try{
  for(const width of [320,390,768,1366])for(const name of ['fresh','project','returning','many','late']){
    const context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(7000);
    await page.addInitScript(({state,name})=>{
      if(!localStorage.getItem('wanxiang-state-v1'))localStorage.setItem('wanxiang-state-v1',JSON.stringify(state));
      if(name!=='fresh')localStorage.setItem('wanxiang-tutorial-v1','dismissed');
    },{state:boardFixture(name),name});
    await page.goto(origin);await page.locator('.quest-board').waitFor();
    assert.equal(await page.locator('.focus-slot>article').count(),1);
    assert.equal(await page.locator('.quest-grid').count(),0);
    assert.equal(await page.locator('.current-quests').count(),0);
    assert.equal(await page.locator('.focus-slot .primary:visible').count(),1);
    const primary=await page.locator('.focus-slot .primary').boundingBox();
    assert.ok(primary.y+primary.height<760,`${width}/${name} action above phone navigation`);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth),false);
    const options=page.locator('#other-directions');assert.equal(await options.evaluate(element=>element.open),false);
    await options.locator('summary').focus();await page.keyboard.press('Enter');
    assert.equal(await options.evaluate(element=>element.open),true);
    assert.equal(await options.locator('.quest-row:visible').count()>0,true);
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await options.evaluate(element=>element.open),true,'refresh preserves expanded directions');
    assert.equal(await options.locator('summary').evaluate(element=>document.activeElement===element),true,'refresh preserves keyboard focus');
    await options.locator('summary').click();
    if(name==='many'){
      assert.equal(await page.locator('#other-quests .quest-row').count(),4);
      await page.locator('#other-quests summary').click();
      await page.locator('[data-action=focus-task][data-id=task-0]').click();
      await page.locator('.focus-slot h3').filter({hasText:'测试探索 1'}).waitFor();
      assert.equal(await page.locator('.focus-slot').getByText('测试探索 1',{exact:true}).count(),1);
      assert.equal(await page.locator('#other-quests [data-id=task-0]').count(),0);
      await page.reload();await page.locator('.focus-slot h3').waitFor();
      assert.equal(await page.locator('.focus-slot h3').innerText(),'测试探索 1');
      await page.locator('.focus-slot [data-action=detail]').click();await page.locator('#detail-dialog [data-action=archive]').click();
      await page.locator('#detail-dialog').waitFor({state:'hidden'});
      assert.notEqual(await page.locator('.focus-slot h3').innerText(),'测试探索 1');
      await page.locator('[data-action=new]').first().click();await page.locator('#director-idea').fill('新的突发兴趣');
      await page.locator('#director-rule').click();await page.locator('#director-accept').click();
      await page.locator('.focus-slot h3').filter({hasText:'新的突发兴趣'}).waitFor();
      await page.evaluate(async()=>{await navigator.serviceWorker.ready;});await page.reload();
      await context.setOffline(true);await page.reload();await page.locator('.focus-slot h3').waitFor();
      assert.equal(await page.locator('.focus-slot h3').innerText(),'新的突发兴趣');
      await page.locator('.focus-slot .primary').click();await page.locator('#complete-form [name=note]').fill('离线时写下独立理解与边界。');
      await page.locator('#complete-form [name=source]').fill('已保存的原始资料');await page.locator('#complete-submit').click();
      await page.locator('#settlement-dialog').waitFor();await page.locator('#settlement-dialog [data-close]').click();
      assert.notEqual(await page.locator('.focus-slot h3').innerText(),'新的突发兴趣');
    }
    if(width===390&&name==='project'){
      await page.locator('#other-directions summary').click();
      await page.waitForFunction(()=>document.querySelector('#other-directions').getBoundingClientRect().top<window.innerHeight*0.7);
      await page.screenshot({path:'test-results/board-expanded-390.png',fullPage:true});
    }
    await context.close();
  }
  assert.deepEqual(errors,[]);console.log('BOARD PASS: 20 state/viewport pairs; one next action; no duplicate current task; folded alternatives; keyboard disclosure; refresh preference; archive fallback; newly accepted focus; offline progress.');
}finally{await browser.close();}
