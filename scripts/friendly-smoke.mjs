import { strict as assert } from 'node:assert';
import { mkdir } from 'node:fs/promises';
import { append, emptyState, materialize } from '../app/js/engine.js';
import { RANKS } from '../app/js/catalog.js';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const url=process.env.APP_URL||'http://127.0.0.1:4173';
assert.ok(['127.0.0.1','localhost','::1'].includes(new URL(url).hostname));
const browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{});
const errors=[];
const fixture=rankIndex=>{
  let state=emptyState();
  const count=Math.max(1,Math.ceil(RANKS[rankIndex].xp/36));
  for(let index=0;index<count;index++){
    const id=`test-${index}`;
    state=append(state,'task.put',{id,title:`虚构验收成果${index}`,kind:'practice',prompt:'核查输入与实际结果',career:'dev',parents:[],archived:false},'isolated-test');
    state=append(state,'slot.put',{taskId:id,slot:'done',note:'虚构测试成果，不是真实个人学习资料。',source:'https://example.com',active:true},'isolated-test');
  }
  for(let index=1;index<=rankIndex;index++)state=append(state,'proof.put',{code:RANKS[index].id,taskId:'test-0',note:'这是对应阶段的虚构验收证据。',active:true},'isolated-test');
  return state;
};
await mkdir('test-results',{recursive:true});
try{
  for(const rankIndex of [0,2,5,7]){
    const state=fixture(rankIndex);
    assert.equal(materialize(state).rankIndex,rankIndex);
    for(const width of [390,1366]){
      const context=await browser.newContext({viewport:{width,height:900}});
      const page=await context.newPage();page.setDefaultTimeout(10000);
      page.on('pageerror',error=>errors.push(error.message));
      await page.addInitScript(value=>localStorage.setItem('wanxiang-state-v1',JSON.stringify(value)),state);
      await page.goto(`${url}/#character`);
      await page.locator('.identity-sheet').waitFor();
      assert.equal(await page.locator('.rank-path').count(),0);
      assert.equal(await page.locator('.identity-sheet .rank-name').innerText(),RANKS[rankIndex].name);
      assert.equal(await page.locator('.identity-sheet .rank-next').count(),0);
      const visible=await page.locator('main').innerText();
      if(rankIndex<7)assert.match(visible,new RegExp(RANKS[rankIndex+1].name));
      for(let future=rankIndex+2;future<8;future++)assert.equal(visible.includes(RANKS[future].name),false);
      assert.equal(await page.locator('.career-row:visible').count(),0);
      const history=page.locator('.career-history');
      assert.equal(await history.evaluate(element=>element.open),false);
      await history.locator('summary').click();assert.equal(await page.locator('.journey-history li').count(),rankIndex+1);
      await history.locator('summary').click();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth),false);
      await page.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0);});
      const action=page.locator('.next-step>.primary');
      const box=await action.boundingBox();assert.ok(box.y+box.height<(width===390?825:900),'晋升行动应在首屏可见');
      await page.screenshot({path:`test-results/character-${rankIndex}-${width}.png`});
      await page.getByRole('link',{name:'成就录',exact:true}).click();await page.locator('.achievement').first().waitFor();
      assert.equal(await page.locator('.achievement').count(),60-Math.max(0,6-rankIndex));
      assert.equal(await page.locator('.sealed-milestones').count(),rankIndex<6?1:0);
      for(let future=rankIndex+2;future<8;future++)assert.equal((await page.locator('main').innerText()).includes(RANKS[future].title),false);
      await context.close();
    }
  }
  const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));await page.goto(url);
  await page.getByRole('button',{name:'＋ 新探索',exact:true}).click();
  await page.locator('#director-manual').click();
  assert.equal(await page.locator('#task-career-details').evaluate(element=>element.open),false);
  assert.equal(await page.getByLabel('主要副职业').isVisible(),false);
  await page.getByLabel('探索主题',{exact:true}).fill('虚构验收专题');
  await page.locator('#kind-select').selectOption('project');
  await page.getByRole('button',{name:'创建探索',exact:true}).click();
  await page.getByRole('button',{name:'问题与边界',exact:true}).click();
  assert.match(await page.locator('#complete-goal').innerText(),/先圈定/);
  await page.getByLabel('自己的理解 / 结果 / 尚不确定的地方').fill('这一卷只比较两个方法，明确了时间截止与边界。');
  await page.getByRole('button',{name:'保存并结算',exact:true}).click();
  await page.locator('#complete-dialog').waitFor({state:'hidden'});
  await page.locator('#settlement-dialog [data-close]').click();
  await page.getByRole('button',{name:'资料与来源',exact:true}).click();
  assert.match(await page.locator('#complete-goal').innerText(),/原始资料/);
  await page.locator('#complete-dialog [data-close]').first().click();
  assert.equal(await page.locator('.hero-returning').count(),1);
  const template=page.locator('.exploration-menu');assert.equal(await template.evaluate(element=>element.open),false);
  await page.reload();await page.locator('.hero-returning').waitFor();
  assert.equal(await page.locator('.exploration-menu').evaluate(element=>element.open),false);
  await page.getByRole('link',{name:'成就录',exact:true}).click();await page.locator('.achievement').first().waitFor();
  await page.getByRole('button',{name:/B01.*三句话入门/}).click();
  assert.match(await page.locator('#proof-rule').innerText(),/三句话/);
  await context.close();
  assert.deepEqual(errors,[]);
  console.log('FRIENDLY PASS: current+next only; no future spoilers; four save stages x two widths; history folded; aggregated future milestones; optional career setup; distinct project guidance; same XP and saves.');
}finally{await browser.close();}
