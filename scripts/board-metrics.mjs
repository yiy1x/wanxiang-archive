import { mkdir,writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { append,emptyState } from '../app/js/engine.js';

export function boardFixture(name){
  let state=emptyState();
  const task=(id,kind,title)=>{state=append(state,'task.put',{id,kind,title,prompt:'找到原始资料，记录方法、适用条件与自己的判断。',career:kind==='practice'?'dev':'research',parents:[],archived:false},'synthetic');};
  const finish=(id,slot='done')=>{state=append(state,'slot.put',{taskId:id,slot,note:'合成测试笔记，记录了实际输入与结果。',source:'测试原始资料',active:true},'synthetic');};
  if(name==='project'){task('project','project','Agent 记忆方法研究');finish('project','p0');}
  if(name==='returning'){task('first','glimpse','认识一个新工具');finish('first');}
  if(name==='many')for(let index=0;index<5;index++)task(`task-${index}`,index%2?'practice':'analysis',`测试探索 ${index+1}`);
  if(name==='late'){
    for(let index=0;index<35;index++){task(`done-${index}`,'practice',`合成成果 ${index+1}`);finish(`done-${index}`);}
    for(let index=2;index<=6;index++)state=append(state,'proof.put',{code:`A0${index}`,taskId:'done-0',note:'合成验证条件，非真实成果',active:true},'synthetic');
  }
  return state;
}
if(process.argv[1]?.endsWith('board-metrics.mjs')){
  const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
  const origin=process.env.APP_URL||'http://127.0.0.1:4173';
  assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  const label=process.argv[2]||'snapshot',results=[];
  await mkdir('test-results',{recursive:true});
  try{
    for(const width of [320,390,1366])for(const name of ['fresh','project','returning','many','late']){
      const context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage();
      await page.addInitScript(({state,name})=>{
        localStorage.setItem('wanxiang-state-v1',JSON.stringify(state));
        if(name!=='fresh')localStorage.setItem('wanxiang-tutorial-v1','dismissed');
      },{state:boardFixture(name),name});
      await page.goto(origin);await page.locator('.quest-board').waitFor();
      const stats=await page.evaluate(()=>{
        const main=document.querySelector('main');
        const visible=element=>element.checkVisibility({checkVisibilityCSS:true});
        const controls=[...main.querySelectorAll('button,summary')].filter(visible);
        const board=document.querySelector('.quest-board');
        const next=main.querySelector('.focus-card .primary,.task-card .primary,.quest-card button,.quest-board .primary');
        return {characters:main.innerText.replace(/\s/g,'').length,controls:controls.length,
          boardCharacters:board.innerText.replace(/\s/g,'').length,boardTop:Math.round(board.getBoundingClientRect().top),
          nextActionBottom:next?Math.round(next.getBoundingClientRect().bottom):null,
          overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth};
      });
      results.push({width,name,...stats});
      await page.screenshot({path:`test-results/board-${label}-${name}-${width}.png`,fullPage:true});
      await context.close();
    }
    await writeFile(`test-results/board-metrics-${label}.json`,JSON.stringify(results,null,2));
    console.log(JSON.stringify(results));
  }finally{await browser.close();}
}
