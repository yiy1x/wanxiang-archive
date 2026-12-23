import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {get} from 'node:http';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {runInNewContext} from 'node:vm';

const setupScript=resolve(import.meta.dirname,'../scripts/setup-cloud.mjs');
const mockGh=`#!/usr/bin/env node
import {appendFileSync} from 'node:fs';
const args=process.argv.slice(2);
appendFileSync('calls.jsonl',JSON.stringify({tool:'gh',args})+'\\n');
if(args[0]==='api'&&args[1]==='repos/yiy1x/wanxiang-vault')console.log(JSON.stringify({id:202,owner:{id:101,login:'fixture'},private:true}));
else if(args[0]==='api'&&args[1]==='user')console.log(JSON.stringify({owner:{id:101,login:'fixture'}}));
else if(args[0]!=='variable'&&args[0]!=='workflow')process.exit(9);
`;
const mockWrangler=`import {appendFileSync,existsSync} from 'node:fs';
const args=process.argv.slice(2);
appendFileSync('calls.jsonl',JSON.stringify({tool:'wrangler',args})+'\\n');
if(args[0]==='login'){
  process.stdout.write('https://dash.cloudflare.com/oauth2/');
  setTimeout(()=>console.log('auth?state=synthetic'),30);
  setTimeout(()=>{if(existsSync('fail-login'))process.exit(7);console.log('synthetic login complete');},500);
}else if(args[0]==='deploy'){
  if(existsSync('fail-deploy'))process.exit(7);
  console.log('https://'+args[args.indexOf('--name')+1]+'.synthetic.workers.dev');
}else if(args[0]==='secret'&&args[1]==='bulk'){
  let input='';for await(const part of process.stdin)input+=part;
  const secrets=JSON.parse(input);
  appendFileSync('calls.jsonl',JSON.stringify({tool:'secret-input',keys:Object.keys(secrets),secret:secrets.WANXIANG_CLIENT_SECRET,keyLength:Buffer.from(secrets.WANXIANG_SESSION_KEY,'base64').length})+'\\n');
}else process.exit(9);
`;
const mockFetch=`import {appendFileSync} from 'node:fs';
globalThis.fetch=async(url,options={})=>{
  appendFileSync('calls.jsonl',JSON.stringify({tool:'fetch',url,method:options.method})+'\\n');
  if(/^https:\\/\\/api\\.github\\.com\\/app-manifests\\/[a-z]+\\/conversions$/.test(url))return Response.json({client_id:'Iv1_synthetic_fixture',client_secret:'fixture-only-client-secret-123456',slug:'fixture-cloud',owner:{id:url.includes('/foreign/')?999:101},pem:'unused-fixture-private-key',webhook_secret:'unused-fixture-webhook-secret'});
  const parsed=new URL(url);
  if(!/^wanxiang-cloud-101-[a-f0-9]{8}\\.synthetic\\.workers\\.dev$/.test(parsed.hostname))throw new Error('Unexpected remote URL');
  if(parsed.pathname==='/health')return Response.json({service:'wanxiang-cloud'});
  if(parsed.pathname==='/api/cloud/start')return Response.json({clientId:'Iv1_synthetic_fixture',redirectUri:'https://yiy1x.github.io/wanxiang-archive/'});
  throw new Error('No live network allowed');
};
`;

for(const mode of ['personal','accounts'])test(`一次性${mode}启用向导全链路：隔离账号、CSRF、权限、失败重试、secret stdin 与演示禁用`,{timeout:30000},async()=>{
  const accounts=mode==='accounts';
  const directory=await mkdtemp(join(tmpdir(),'wanxiang-setup-test-'));
  let child,output='';
  const listener=createServer();
  await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
  const port=listener.address().port;
  await new Promise(resolve=>listener.close(resolve));
  const origin=`http://127.0.0.1:${port}`;
  async function start(demo=false){
    child=execFile(process.execPath,['--import',join(directory,'fetch.mjs'),setupScript,'--wrangler',join(directory,'wrangler.mjs'),...(accounts?['--accounts']:[]),...(demo?['--dry-run']:[])],{
      cwd:directory,env:{...process.env,WANXIANG_SETUP_PORT:String(port),PATH:`${directory}:${process.env.PATH}`},
    });
    await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('setup did not start: '+output)),8000);
      child.stdout.on('data',part=>{output+=part;if(String(part).includes(origin)){clearTimeout(timeout);resolve();}});
      child.stderr.on('data',part=>output+=part);
      child.once('error',error=>{clearTimeout(timeout);reject(error);});
      child.once('exit',code=>{clearTimeout(timeout);if(code)reject(new Error('setup exited: '+output));});
    });
  }
  async function stop(){
    if(!child||child.exitCode!==null)return;
    const exited=once(child,'exit');child.kill();await exited;child=null;
  }
  try{
    await writeFile(join(directory,'gh'),mockGh,{mode:0o700});
    await writeFile(join(directory,'package.json'),' {"type":"module"}');
    await writeFile(join(directory,'wrangler.mjs'),mockWrangler);
    await writeFile(join(directory,'fetch.mjs'),accounts?mockFetch.replace('wanxiang-cloud-101','wanxiang-accounts-101').replace("clientId:'Iv1_synthetic_fixture',redirectUri", "mode:'accounts',clientId:'Iv1_synthetic_fixture',redirectUri"):mockFetch);
    await start();
    const home=await fetch(origin),html=await home.text();
    assert.equal(home.status,200);assert.equal(home.headers.get('cache-control'),'no-store');
    assert.ok(home.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
    const registration=html.match(/apps\/new\?state=([a-f0-9]{64})/)[1];
    const manifest=JSON.parse(html.match(/name="manifest" value="([^"]+)"/)[1].replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&amp;','&'));
    assert.equal(manifest.public,accounts);assert.deepEqual(manifest.default_permissions,accounts?{}:{contents:'write',metadata:'read'});
    const clientScript=await(await fetch(origin+'/setup.js')).text();
    const token=clientScript.match(/const token="([a-f0-9]{64})"/)[1];
    const status=async()=>await(await fetch(origin+'/api/status')).json();
    const post=(operation,headers={})=>fetch(origin+'/api/'+operation,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Setup-Token':token,...headers},body:'{}'});
    const callback=(code,state=registration)=>fetch(`${origin}/callback?state=${state}&code=${code}`,{redirect:'manual'});
    assert.equal((await status()).registered,false);
    const foreignHost=await new Promise((resolve,reject)=>get(origin,{headers:{Host:'foreign.example'}},response=>{response.resume();resolve(response.statusCode);}).on('error',reject));
    assert.equal(foreignHost,403);
    assert.equal((await post('deploy',{'X-Setup-Token':'incorrect'})).status,400);
    assert.equal((await post('deploy',{Origin:'https://foreign.example'})).status,400);
    assert.equal((await post('publish')).status,400);
    assert.equal((await callback('valid','wrong')).status,400);
    assert.equal((await callback('foreign')).status,400);
    assert.equal((await status()).registered,false);
    await fetch(origin);
    assert.equal((await callback('valid')).status,303);
    assert.equal((await callback('valid')).status,400);
    assert.equal((await status()).registered,true);
    const secretPath=join(directory,`.local/${accounts?'accounts-setup':'cloud-setup'}.json`);
    const saved=JSON.parse(await readFile(secretPath,'utf8'));
    assert.equal(saved.clientId,'Iv1_synthetic_fixture');assert.equal(saved.pem,undefined);assert.equal(saved.webhook_secret,undefined);
    assert.equal((await stat(secretPath)).mode&0o777,0o600);
    assert.equal((await stat(join(directory,'.local'))).mode&0o777,0o700);
    assert.equal(JSON.stringify(await status()).includes(saved.clientSecret),false);
    const elements=new Map(),navigation=[];
    const buttons=['login','deploy','publish'].map(operation=>({dataset:{operation},disabled:false,addEventListener:(name,callback)=>{if(name==='click')buttons.find(button=>button.dataset.operation===operation).click=callback;}}));
    const refresh=runInNewContext(clientScript+';refresh;',{
      document:{getElementById:id=>{if(!elements.has(id))elements.set(id,{});return elements.get(id);},querySelectorAll:()=>buttons},
      location:{assign:target=>navigation.push(target)},
      fetch:(path,options)=>fetch(origin+path,{...options,headers:{Origin:origin,...options?.headers}}),setInterval:()=>{},
    });
    await refresh();assert.equal(navigation.length,0);
    await buttons.find(button=>button.dataset.operation==='login').click();
    for(let count=0;count<40&&!(await status()).authorization;count++)await delay(20);
    assert.equal((await status()).authorization,'https://dash.cloudflare.com/oauth2/auth?state=synthetic');
    await refresh();await refresh();assert.deepEqual(navigation,['https://dash.cloudflare.com/oauth2/auth?state=synthetic']);
    assert.equal((await post('deploy')).status,400);
    for(let count=0;count<60&&(await status()).busy;count++)await delay(20);
    assert.equal((await status()).busy,false);
    await writeFile(join(directory,'fail-login'),'synthetic timeout');
    assert.equal((await post('login')).status,200);
    for(let count=0;count<60&&(await status()).busy;count++)await delay(20);
    assert.equal((await status()).authorization,'');assert.match((await status()).message,/重新打开授权/);
    await refresh();assert.equal(elements.get('authorization').textContent,'');assert.equal(navigation.length,1);
    await rm(join(directory,'fail-login'));
    await writeFile(join(directory,'fail-deploy'),'synthetic failure');
    assert.equal((await post('deploy')).status,400);
    assert.equal((await status()).busy,false);assert.equal((await status()).deployed,'');
    const first=JSON.parse(await readFile(secretPath,'utf8'));
    await rm(join(directory,'fail-deploy'));
    assert.equal((await post('deploy')).status,200);
    const second=JSON.parse(await readFile(secretPath,'utf8'));
    assert.equal(first.sessionKey,second.sessionKey);assert.equal(first.workerName,second.workerName);
    assert.equal((await status()).deployed,`https://${second.workerName}.synthetic.workers.dev`);
    assert.equal((await post('publish')).status,200);
    const calls=(await readFile(join(directory,'calls.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
    for(const login of calls.filter(call=>call.tool==='wrangler'&&call.args[0]==='login'))assert.deepEqual(login.args,['login','--browser=false','--scopes','account:read','user:read','workers_scripts:write']);
    const secret=calls.find(call=>call.tool==='secret-input');
    assert.deepEqual(secret.keys.sort(),['WANXIANG_CLIENT_SECRET','WANXIANG_SESSION_KEY']);assert.equal(secret.keyLength,32);
    const deployment=calls.find(call=>call.tool==='wrangler'&&call.args[0]==='deploy');
    if(accounts){
      assert.equal(deployment.args.some(arg=>arg.startsWith('WANXIANG_USER_ID:')||arg.startsWith('WANXIANG_REPO_ID:')),false);
      assert.ok(deployment.args.includes('cloud/accounts.toml'));
      assert.ok(deployment.args.includes('WANXIANG_ALLOWED_USER_IDS:101'));
      assert.equal(calls.some(call=>call.tool==='gh'&&call.args[1]==='repos/yiy1x/wanxiang-vault'),false);
    }else{assert.ok(deployment.args.includes('WANXIANG_USER_ID:101'));assert.ok(deployment.args.includes('WANXIANG_REPO_ID:202'));}
    assert.ok(calls.some(call=>call.tool==='gh'&&call.args[0]==='variable'&&call.args.includes(second.deployed)));
    assert.ok(calls.some(call=>call.tool==='gh'&&call.args[0]==='variable'&&call.args.includes(accounts?'WANXIANG_ACCOUNT_ORIGIN':'WANXIANG_CLOUD_ORIGIN')));
    assert.ok(calls.some(call=>call.tool==='gh'&&call.args[0]==='workflow'&&call.args.includes('verify.yml')));
    assert.equal(calls.filter(call=>call.tool==='gh'||call.tool==='wrangler').some(call=>JSON.stringify(call.args).includes(saved.clientSecret)),false);
    assert.equal(output.includes(saved.clientSecret),false);
    await stop();await start(true);
    const demo=await status();assert.equal(demo.demo,true);assert.equal(demo.registered,false);assert.equal(demo.deployed,'');
    const demoHtml=await(await fetch(origin)).text();assert.match(demoHtml,/id="registration" disabled/);
    const demoToken=(await(await fetch(origin+'/setup.js')).text()).match(/const token="([a-f0-9]{64})"/)[1];
    for(const operation of ['login','deploy','publish'])assert.equal((await post(operation,{'X-Setup-Token':demoToken})).status,400);
    assert.equal((await callback('valid')).status,400);
    assert.deepEqual(JSON.parse(await readFile(secretPath,'utf8')),second);
  }finally{await stop();await rm(directory,{recursive:true,force:true});}
});
