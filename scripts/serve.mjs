import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { handleDirector } from './director-server.mjs';
import { nodeCloud,handleCloud } from './cloud-server.mjs';

const root=resolve(process.argv.includes('--dist')?'dist':'app');
const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||4173);
const cloud=await nodeCloud(process.env);
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json'};
createServer({headersTimeout:10000,requestTimeout:15000},async(request,response)=>{
  try{
    const url=new URL(request.url,'http://localhost'),pathname=decodeURIComponent(url.pathname);
    if(pathname.startsWith('/api/cloud/'))return await handleCloud(request,response,cloud);
    if(pathname==='/api/director')return await handleDirector(request,response,{host,port});
    const path=resolve(root,`.${pathname}${pathname.endsWith('/')?'index.html':''}`);
    if(!path.startsWith(root+sep)){response.writeHead(403);response.end();return;}
    if(!(await stat(path)).isFile())throw new Error('missing');
    response.writeHead(200,{'Content-Type':mime[extname(path)]||'application/octet-stream','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
    response.end(await readFile(path));
  }catch{response.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});response.end('文件不存在');}
}).listen(port,host,()=>console.log(`万象档案 http://${host}:${port}`));
