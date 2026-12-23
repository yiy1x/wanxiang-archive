import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,appendFile,writeFile,readdir} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';

const exec=promisify(execFile);
const started=Date.now(),duration=60*60*1000,ends=started+duration;
const name=process.env.VALIDATION_NAME||'cloud-hour';
if(!/^[a-z0-9-]+$/.test(name))throw new Error('Validation name must be a safe filename.');
const suites=[
  {name:'unit',args:['--test',...(await readdir('tests')).filter(name=>name.endsWith('.test.mjs')).map(name=>`tests/${name}`)]},
  ...['archive','migration','accounts','cloud','board','game','browser','director','friendly','update','library','offline'].map(name=>({name,args:[`scripts/${name}-smoke.mjs`,...(process.env.TEST_DIST&&['migration','accounts','offline'].includes(name)?['--dist']:[])]})),
  ...(process.env.MINIFLARE_MODULE?[{name:'worker',args:['scripts/worker-smoke.mjs']},{name:'accounts-worker',args:['scripts/worker-smoke.mjs','--accounts']}]:[]),
];
await mkdir('test-results',{recursive:true});
const output=`test-results/${name}.log`;
await writeFile(output,`${new Date(started).toISOString()} START one-hour independent validation\n`);
const results=[];
let round=0;
async function log(text){const line=`${new Date().toISOString()} ${text}\n`;console.log(line.trim());await appendFile(output,line);}
try{
  do{
    round++;
    await log(`ROUND ${round} begins`);
    for(const suite of suites){
      const began=Date.now();
      try{
        const {stdout,stderr}=await exec(process.execPath,suite.args,{env:process.env,timeout:180000,maxBuffer:1024*1024});
        const seconds=Math.round((Date.now()-began)/1000);results.push({round,suite:suite.name,passed:true,seconds});
        await log(`PASS ${suite.name} ${seconds}s`);
        await appendFile(output,stdout+(stderr?`\nstderr: ${stderr}`:''));
      }catch(error){
        results.push({round,suite:suite.name,passed:false});
        await log(`FAIL ${suite.name}`);await appendFile(output,String(error.stdout||'')+String(error.stderr||error.message));throw error;
      }
    }
    const next=Math.min(ends,started+round*10*60*1000);
    if(next>Date.now()){await log(`Waiting for next useful validation ${new Date(next).toISOString()}`);await sleep(next-Date.now());}
  }while(Date.now()<ends);
  await log(`FINAL full hour elapsed; ${round} rounds / ${results.length} successful suites`);
  const summary={started:new Date(started).toISOString(),completed:new Date().toISOString(),elapsedSeconds:Math.round((Date.now()-started)/1000),rounds:round,suites:results.length,results};
  await writeFile(`test-results/${name}.json`,JSON.stringify(summary,null,2));
}catch(error){
  await writeFile(`test-results/${name}.json`,JSON.stringify({started:new Date(started).toISOString(),failed:new Date().toISOString(),elapsedSeconds:Math.round((Date.now()-started)/1000),results},null,2));
  throw error;
}
