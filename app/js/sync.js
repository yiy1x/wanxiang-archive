import { merge,validate } from './engine.js';
import { encrypt,decrypt,toBase64,fromBase64 } from './crypto.js';

const encoder=new TextEncoder(),decoder=new TextDecoder();
export async function mergeVault({read,write,secret,getLocal,applyMerged,signal}){
  for(let attempt=0;attempt<4;attempt++){
    signal.throwIfAborted();
    const file=await read();
    let remote={schema:1,events:[]},sha;
    if(file){
      if(file.encoding!=='base64'||file.size>950000||!file.content)throw new Error('远端文件过大或格式不正确；当前云同步限950KB，可导出完整加密备份。');
      remote=validate(await decrypt(JSON.parse(decoder.decode(fromBase64(file.content.replace(/\s/g,'')))),secret));
      sha=file.sha;
    }
    signal.throwIfAborted();
    const local=await getLocal();
    signal.throwIfAborted();
    const combined=merge(remote,local);
    applyMerged(combined);
    if(sha&&combined.events.length===remote.events.length)return {pushed:false,count:combined.events.length};
    const payload=encoder.encode(JSON.stringify(await encrypt(combined,secret)));
    signal.throwIfAborted();
    if(payload.byteLength>950000)throw new Error('云端存档达到950KB上限。已保留本机数据，请导出加密备份；不截断历史或自动覆盖。');
    const saved=await write({content:toBase64(payload),...(sha?{sha}:{})});
    if(saved)return {pushed:true,count:combined.events.length};
  }
  throw new Error('两台设备同时写入，请稍后再同步。未使用强制覆盖，本地记录安全保留。');
}

export class GitHubSync {
  constructor({owner,repo,token,password,fetcher=globalThis.fetch.bind(globalThis),path='save.v1.enc.json'}){
    if(!/^[a-zA-Z0-9-]+$/.test(owner)||!/^[\w.-]+$/.test(repo)||repo==='.'||repo==='..')throw new Error('仓库格式不正确。');
    if(typeof password!=='string'||password.length<12||!token?.trim())throw new Error('需要 GitHub 令牌和至少12字符的加密口令。');
    this.owner=owner;this.repo=repo;this.token=token;this.password=password;this.fetcher=fetcher;this.path=path;
    this.base=`https://api.github.com/repos/${owner}/${repo}`;
    this.controller=new AbortController();
  }
  close(){this.controller.abort();this.token='';this.password='';}
  async request(path,options={}){
    this.controller.signal.throwIfAborted();
    const signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(20000)]);
    const response=await this.fetcher(this.base+path,{...options,redirect:'error',credentials:'omit',cache:'no-store',headers:{Accept:'application/vnd.github+json',Authorization:`Bearer ${this.token}`,'X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json',...options.headers},signal});
    this.controller.signal.throwIfAborted();
    return response;
  }
  async verifyRepository(){
    const response=await this.request('');
    if(!response.ok)throw new Error('无法访问同步仓库。请检查令牌、仓库范围与 Contents 读写权限。');
    const repo=await response.json();
    if(repo.private!==true)throw new Error('同步仅允许私有仓库；请不要把学习记录写到公开源码仓库。');
    if(repo.permissions&&repo.permissions.push===false)throw new Error('此令牌没有仓库写入权限。');
  }
  async sync(getLocal,applyMerged){
    await this.verifyRepository();
    return mergeVault({getLocal,applyMerged,secret:this.password,signal:this.controller.signal,
      read:async()=>{
        const response=await this.request(`/contents/${encodeURIComponent(this.path)}`);
        if(response.ok)return response.json();
        if(response.status===404)return null;
        throw new Error(response.status===403?'GitHub 暂时限流或权限不足，请稍后重试。':'读取云端失败，本地记录仍然保留。');
      },
      write:async body=>{
        const result=await this.request(`/contents/${encodeURIComponent(this.path)}`,{method:'PUT',body:JSON.stringify({message:'Sync encrypted learning archive',...body})});
        if(result.ok)return true;
        if([409,422].includes(result.status))return false;
        throw new Error('上传失败，本地合并记录已保留；请检查令牌 Contents 读写权限或稍后重试。');
      },
    });
  }
}
