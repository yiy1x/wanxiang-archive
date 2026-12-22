import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
await mkdir('dist',{recursive:true});
await cp('app','dist',{recursive:true});
await writeFile('dist/.nojekyll','');
const paths=['index.html','styles.css','game.css','sw.js','manifest.webmanifest','assets/icon.svg','assets/icon-192.png','assets/icon-512.png','assets/observatory.svg','js/app.js','js/engine.js','js/catalog.js','js/crypto.js','js/sync.js','js/storage.js','js/presentation.js','js/director.js','js/director-ui.js','js/game.js','js/game-ui.js','js/review.js'];
paths.push('assets/skyline.svg');
paths.push('cloud.css','js/cloud-config.js','js/cloud-client.js','js/cloud-ui.js','js/trusted-device.js');
if(process.env.WANXIANG_CLOUD_ORIGIN){
  const {cloudOrigin}=await import('../app/js/cloud-client.js');
  await writeFile('dist/js/cloud-config.js',`export const CLOUD_ORIGIN=${JSON.stringify(cloudOrigin(process.env.WANXIANG_CLOUD_ORIGIN))};\n`);
}
const hash=createHash('sha256');
for(const path of paths)hash.update(await readFile(`dist/${path}`));
const version=hash.digest('hex').slice(0,12);
const sw=(await readFile('app/sw.js','utf8')).replace('wanxiang-archive-v1',`wanxiang-archive-${version}`);
await writeFile('dist/sw.js',sw);
await writeFile('dist/build.json',JSON.stringify({version,ruleVersion:1},null,2));
console.log(`静态应用构建完成：${version}。仅发布 dist，不包含本地存档、凭证或私人研究。`);
