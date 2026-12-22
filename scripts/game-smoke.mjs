import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.APP_URL||'http://127.0.0.1:4173';
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const errors=[];
const endpoint='https://director.example.test/api/director';
await mkdir('test-results',{recursive:true});
try{
  for(const width of [390,1366,320]){
    const context=await browser.newContext({viewport:{width,height:width===320?650:900}});
    let calls=0,sent=null,slow=false,release=null;
    const note='这是一种整理资料的工具。能归档笔记，但不能核实来源。';
    const suggestions=[{code:'B01',status:'ready',quote:'能归档笔记，但不能核实来源',reason:'记录了用途和边界',missing:''},{code:'B02',status:'partial',quote:'能归档笔记',reason:'只有一项工具',missing:'需要再比较一个容易混淆的概念'}];
    await context.route(endpoint,async route=>{
      const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Allow-Methods':'POST, OPTIONS'};
      if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
      calls++;sent=route.request().postDataJSON();if(slow)await new Promise(resolve=>release=resolve);try{return await route.fulfill({headers,json:{review:{summary:'一条可记录，一条待补足',suggestions}}});}catch{}
    });
    const page=await context.newPage();page.setDefaultTimeout(6500);page.on('pageerror',error=>errors.push(error.message));
    const click=selector=>page.locator(selector).click();
    const shot=async name=>{
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth),false,`${width} ${name}`);
      assert.equal(await page.evaluate(()=>[...document.querySelectorAll('dialog[open]')].some(dialog=>dialog.scrollWidth>dialog.clientWidth+1)),false,`${width} ${name} dialog`);
      await page.screenshot({path:`test-results/game-${name}-${width}.png`});
    };
    await page.goto(origin);await page.locator('.fresh-start').waitFor();
    assert.equal(await page.locator('.focus-card').count(),1);assert.equal(await page.locator('.stat-ribbon b').count(),4);
    await shot('home');await click('.fresh-start [data-action=tutorial]');await shot('letter');
    await page.locator('#tutorial-form input').fill('资料整理工具');await click('#tutorial-form button[type=submit]');
    await click('#director-accept');await page.locator('.task-card').waitFor();
    await page.reload();await page.locator('.tutorial-hint').waitFor();
    await click('.focus-slot [data-action=complete]');await page.locator('#complete-form [name=note]').fill(note);
    await page.locator('#complete-form [name=source]').fill('工具开发者的公开说明');await click('#complete-submit');
    await page.locator('#settlement-dialog').waitFor();await shot('settlement');
    assert.match(await page.locator('#settlement-gains').innerText(),/洞察/);assert.equal(await page.locator('.stat-ribbon [data-attribute=insight] b').innerText(),'2');
    await click('#settlement-review');assert.equal(calls,0);
    await click('#review-connect');await page.locator('#director-connect-form [name=endpoint]').fill(endpoint);
    await page.locator('#director-connect-form [name=token]').fill('synthetic-director-token');await click('#director-connect-form button[type=submit]');
    assert.equal(await page.locator('#director-dialog').isVisible(),false);await click('#review-send');assert.equal(calls,0);await click('#confirm-dialog [data-close]');assert.equal(calls,0);
    await click('#review-send');await click('#confirm-form [type=submit]');await page.locator('.review-candidate').first().waitFor();
    assert.equal(calls,1);assert.equal(sent.operation,'review');assert.equal(sent.note,note);assert.equal(sent.events,undefined);assert.equal(sent.codes.includes('A08'),false);
    assert.equal(await page.locator('[data-review-code]').count(),1);await shot('review');
    await click('[data-review-code=B01]');await page.locator('[data-review-code=B01]').filter({hasText:'已点亮'}).waitFor();
    await click('#review-dialog [data-close]');await click('.focus-slot [data-action=board]');await click('#director-accept');
    await click('.task-card .primary');
    for(const [index,answer] of ['整理工具只是存储','资料甲仅提到归档','资料乙测试了核验功能','可以归档但无法核实'].entries())await page.locator('#challenge-fields textarea').nth(index).fill(answer);
    await click('#complete-submit');await page.locator('.promotion-ribbon').waitFor();await shot('promoted');
    assert.equal(await page.locator('.rank-name').innerText(),'观测者');await click('#settlement-dialog [data-close]');
    await click('#other-directions summary');assert.equal(await page.locator('.quest-special').isEnabled(),true);await click('.quest-special');
    assert.equal(await page.locator('#parent-list input').count(),2);await click('#task-dialog [data-close] >> nth=0');
    await page.reload();await page.locator('.quest-board').waitFor();
    assert.equal(await page.locator('.tutorial-hint').count(),0);await click('a[href="#character"]');await page.locator('.attribute-panel').waitFor();await shot('character');
    await click('a[href="#knowledge"]');await page.locator('.knowledge-card').first().locator('[data-action=detail]').click();
    await click('[data-action=review-achievements]');await page.locator('#review-dialog').waitFor();assert.equal(calls,1);
    await page.locator('#review-dialog details').last().locator('summary').click();
    await page.locator('#review-import').fill(JSON.stringify({summary:'无效证据',suggestions:[{...suggestions[0],code:'B03',quote:'从未提交的句子'}]}));
    await click('#review-import-button');assert.match(await page.locator('#review-status').innerText(),/引用/);
    await click('#review-send');await page.locator('#director-settings').waitFor();
    assert.equal(await page.locator('#director-connect-form [name=token]').inputValue(),'');
    await page.locator('#director-connect-form [name=endpoint]').fill(endpoint);
    await page.locator('#director-connect-form [name=token]').fill('synthetic-director-token');await click('#director-connect-form button[type=submit]');
    slow=true;await click('#review-send');await click('#confirm-form [type=submit]');
    await page.locator('#review-send').filter({hasText:'取消识别'}).waitFor();
    for(let attempt=0;attempt<200&&!release;attempt++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.ok(release,'delayed review reached mock');
    await click('#review-send');release();await page.waitForTimeout(80);
    assert.match(await page.locator('#review-status').innerText(),/已取消/);assert.equal(await page.locator('.review-candidate').count(),0);
    await context.close();
  }
  assert.deepEqual(errors,[]);console.log('GAME PASS: tutorial, four stats, quest board, reward sheet, AI consent/mock, evidence validation, promotion, fusion and archived reviews across 3 widths.');
}finally{await browser.close();}
