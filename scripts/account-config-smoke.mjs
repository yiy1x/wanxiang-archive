import {execFile,spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {cp,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {promisify} from 'node:util';

const run=promisify(execFile);
const root=await mkdtemp(resolve(tmpdir(),'wanxiang-configured-release-'));
const probe=createServer();
let preview=null;
try{
  await new Promise((resolve,reject)=>probe.listen(0,'127.0.0.1',resolve).once('error',reject));
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  await cp('app',resolve(root,'app'),{recursive:true});
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!name.startsWith('WANXIANG_')));
  await run(process.execPath,[resolve('scripts/build.mjs')],{cwd:root,env:{...env,WANXIANG_ACCOUNT_ORIGIN:'https://accounts.example.test'}});
  preview=spawn(process.execPath,[resolve('scripts/serve.mjs'),'--dist'],{cwd:root,env:{...env,HOST:'127.0.0.1',PORT:String(port)},stdio:['ignore','pipe','pipe']});
  await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(new Error('Configured preview did not start')),10000);
    preview.once('error',error=>{clearTimeout(timeout);reject(error);});
    preview.once('exit',()=>{clearTimeout(timeout);reject(new Error('Configured preview exited'));});
    preview.stdout.once('data',()=>{clearTimeout(timeout);resolve();});
  });
  for(const name of ['archive','browser','cloud']){
    try{
      const {stdout}=await run(process.execPath,[`scripts/${name}-smoke.mjs`],{env:{...env,APP_URL:`http://127.0.0.1:${port}`},timeout:120000,maxBuffer:1024*1024});
      console.log(`${name}: ${stdout.trim().split('\n').at(-1)}`);
    }catch(error){process.stderr.write(error.stderr||error.message);throw new Error(`Configured release failed: ${name}`);}
  }
  console.log('ACCOUNT CONFIG PASS: account-enabled release; local guest privacy; manual private-vault connection remains reachable; personal GitHub login compatibility; no live account service.');
}finally{
  if(probe.listening)await new Promise(resolve=>probe.close(resolve));
  if(preview&&preview.exitCode===null&&preview.signalCode===null){const stopped=once(preview,'exit');preview.kill();await stopped;}
  await rm(root,{recursive:true,force:true});
}
