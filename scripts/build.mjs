import { copyFile,lstat,mkdir,readFile,readdir,writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';

const paths=['index.html','styles.css','game.css','sw.js','manifest.webmanifest','assets/icon.svg','assets/icon-192.png','assets/icon-512.png','assets/observatory.svg','js/app.js','js/engine.js','js/catalog.js','js/crypto.js','js/sync.js','js/storage.js','js/presentation.js','js/director.js','js/director-ui.js','js/game.js','js/game-ui.js','js/review.js'];
paths.push('assets/skyline.svg');
paths.push('js/archive-ui.js');
paths.push('cloud.css','js/cloud-config.js','js/cloud-client.js','js/cloud-ui.js','js/trusted-device.js');
const allowed=new Set([...paths,'.nojekyll','build.json']);
const directories=new Set(paths.map(path=>dirname(path)));
async function checkOutput(folder=''){
  const entries=await readdir(`dist/${folder}`,{withFileTypes:true});
  for(const entry of entries){
    const path=folder+entry.name;
    if(entry.isDirectory()&&directories.has(path))await checkOutput(path+'/');
    else if(!entry.isFile()||!allowed.has(path))throw new Error('dist 中有未列入发布清单的文件或链接。请先移到安全位置，再重新构建。');
  }
}
let configuration=null;
if(process.env.WANXIANG_CLOUD_ORIGIN||process.env.WANXIANG_ACCOUNT_ORIGIN){
  const {cloudOrigin}=await import('../app/js/cloud-client.js');
  const personal=process.env.WANXIANG_CLOUD_ORIGIN?cloudOrigin(process.env.WANXIANG_CLOUD_ORIGIN):'';
  const accounts=process.env.WANXIANG_ACCOUNT_ORIGIN?cloudOrigin(process.env.WANXIANG_ACCOUNT_ORIGIN):'';
  if(personal&&personal===accounts)throw new Error('个人仓库服务和多人账号服务必须使用不同地址。');
  if([personal,accounts].some(value=>value&&!value.startsWith('https://')))throw new Error('公开发布只能使用 HTTPS 同步服务。');
  configuration=`export const CLOUD_ORIGIN=${JSON.stringify(personal)};\nexport const ACCOUNT_ORIGIN=${JSON.stringify(accounts)};\n`;
}
await mkdir('dist',{recursive:true});
if(!(await lstat('dist')).isDirectory())throw new Error('dist 必须是独立目录。');
await checkOutput();
for(const directory of directories){
  if(!(await lstat(`app/${directory}`)).isDirectory())throw new Error('应用资源目录不能指向其他位置。');
  await mkdir(`dist/${directory}`,{recursive:true});
}
for(const path of paths){
  if(!(await lstat(`app/${path}`)).isFile())throw new Error('应用资源必须是普通文件。');
  await copyFile(`app/${path}`,`dist/${path}`);
}
await writeFile('dist/.nojekyll','');
if(configuration)await writeFile('dist/js/cloud-config.js',configuration);
const hash=createHash('sha256');
for(const path of paths)hash.update(await readFile(`dist/${path}`));
const version=hash.digest('hex').slice(0,12);
const sw=(await readFile('app/sw.js','utf8')).replace('wanxiang-archive-v1',`wanxiang-archive-${version}`);
await writeFile('dist/sw.js',sw);
await writeFile('dist/build.json',JSON.stringify({version,ruleVersion:1},null,2));
console.log(`静态应用构建完成：${version}。仅发布 dist，不包含本地存档、凭证或私人研究。`);
