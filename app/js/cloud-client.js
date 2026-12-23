import { mergeVault } from './sync.js';

const messages={
  login_required:'GitHub 登录已过期，请重新登录。',wrong_account:'请使用这个档案所属的 GitHub 账号。',
  vault_access:'还没有存档库的访问权限。请给 GitHub App 安装授权。',wrong_vault:'不是预设的私有存档库，已停止同步。',
  scope_too_wide:'GitHub App 只能授权存档库。请改为“仅选定仓库”，只保留你配置的存档库。',
  invalid_state:'登录请求已失效，请重新登录。',github_busy:'GitHub 暂时繁忙或限流，稍后会重试。',
  too_many:'登录尝试过多，请稍后重试。',origin:'登录服务没有允许这个网站，请检查部署配置。',
  unconfigured:'登录服务尚未配置完成。',file_size:'云存档超过950KB，请导出独立备份。',file_format:'服务只接受万象档案的加密存档。',
  invalid_archive:'云端不是有效的加密存档，未覆盖。',read_failed:'云端暂时无法读取，本机记录保留。',write_failed:'本次云端写入未成功，本机记录保留。',
  archive_missing:'此前的云存档没有找到。请确认仓库与备份，再决定是否重新建档。',
  network:'暂时连不上登录服务。网络恢复后会重试同步。',
  identity_failed:'GitHub 暂时无法确认账号，请稍后再试。',wrong_service:'同步服务类型与当前入口不符，未连接。',
  account_not_enabled:'此 GitHub 账号尚未开通云同步。本机进度不受影响，请使用已开通的账号。',
};
export class CloudError extends Error {
  constructor(code,status=0){super(messages[code]||'登录服务暂不可用，请稍后重试。');this.code=code;this.status=status;}
}
export function cloudOrigin(value){
  let url;try{url=new URL(value);}catch{throw new Error('需要完整的登录服务地址。');}
  if(url.username||url.password||url.hash||url.search||url.pathname!=='/'||
    !(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname)))throw new Error('请填写HTTPS服务根地址，不带密钥、路径或查询参数。');
  return url.origin;
}
export async function cloudRequest(origin,operation,body={},credential='',{signal,fetcher=globalThis.fetch.bind(globalThis)}={}){
  let response;
  try{response=await fetcher(`${cloudOrigin(origin)}/api/cloud/${operation}`,{
    method:'POST',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',
    headers:{'Content-Type':'application/json',...(credential?{Authorization:`Bearer ${credential}`}:{})},body:JSON.stringify(body),
    signal:signal?AbortSignal.any([signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000),
  });}catch(error){if(error.name==='AbortError')throw error;throw new CloudError('network');}
  let data;
  try{
    if(Number(response.headers.get('content-length'))>1500000)throw new Error('size');
    const reader=response.body.getReader(),decoder=new TextDecoder();let text='',size=0;
    while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>1500000){await reader.cancel();throw new Error('size');}text+=decoder.decode(part.value,{stream:true});}
    data=JSON.parse(text+decoder.decode());
    if(!data||Array.isArray(data)||typeof data!=='object')throw new Error('shape');
  }catch{throw new CloudError('invalid_response',response.status);}
  if(!response.ok)throw new CloudError(data.error,response.status);
  return data;
}
export function profile(value){
  if(!value||!Number.isSafeInteger(value.userId)||value.userId<=0||!Number.isSafeInteger(value.expiresAt)||value.expiresAt<=0||typeof value.login!=='string'||!/^[a-zA-Z0-9-]{1,39}$/.test(value.login))throw new CloudError('invalid_response');
  if(value.mode==='accounts'&&!('repoId' in value)&&!('repo' in value))return {mode:'accounts',login:value.login,userId:value.userId,expiresAt:value.expiresAt};
  if(value.mode!==undefined||!Number.isSafeInteger(value.repoId)||value.repoId<=0||typeof value.repo!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(value.repo))throw new CloudError('invalid_response');
  return {login:value.login,userId:value.userId,repoId:value.repoId,repo:value.repo,expiresAt:value.expiresAt};
}
export function archiveFile(value){
  if(value?.file===null)return null;
  const file=value?.file;
  if(!file||file.encoding!=='base64'||!Number.isSafeInteger(file.size)||file.size<1||file.size>950000||
    typeof file.content!=='string'||!file.content.length||file.content.length>1300000||typeof file.sha!=='string'||!/^[0-9a-f]{40}$/.test(file.sha))throw new CloudError('invalid_archive');
  return file;
}
const alphabet=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
export function verifier(){return alphabet(crypto.getRandomValues(new Uint8Array(32)));}
export async function pkce(secret){return alphabet(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret))));}
export function authorizeUrl({clientId,state,redirectUri},challenge){
  if(typeof clientId!=='string'||typeof state!=='string'||typeof challenge!=='string'||!/^[a-zA-Z0-9_-]{8,100}$/.test(clientId)||!/^[a-zA-Z0-9_-]{43}$/.test(state)||!/^[a-zA-Z0-9_-]{43}$/.test(challenge))throw new CloudError('invalid_response');
  const url=new URL('https://github.com/login/oauth/authorize');
  url.search=new URLSearchParams({client_id:clientId,state,redirect_uri:redirectUri,scope:'offline_access',code_challenge:challenge,code_challenge_method:'S256',allow_signup:'false'}).toString();
  return url.href;
}

export class CloudSync {
  constructor({origin,credential,account,key,fetcher,allowCreate=false}){
    this.origin=cloudOrigin(origin);this.credential=credential;this.account=profile(account);this.key=key;this.fetcher=fetcher;
    this.allowCreate=allowCreate===true;
    this.controller=new AbortController();
  }
  close(){this.controller.abort();this.credential='';this.key=null;}
  request(operation,body){
    this.controller.signal.throwIfAborted();
    return cloudRequest(this.origin,operation,body,this.credential,{fetcher:this.fetcher,signal:this.controller.signal});
  }
  async sync(getLocal,applyMerged){
    const remote=profile(await this.request('session'));
    if(remote.mode!==this.account.mode||remote.userId!==this.account.userId||remote.repoId!==this.account.repoId)throw new CloudError('wrong_account');
    const result=await mergeVault({getLocal,applyMerged,secret:this.key,signal:this.controller.signal,
      read:async()=>{
        const file=archiveFile(await this.request('read'));
        if(!file&&!this.allowCreate)throw new CloudError('archive_missing');
        if(file)this.allowCreate=false;
        return file;
      },
      write:async body=>{try{const result=await this.request('write',body);if(result.saved!==true)throw new CloudError('invalid_response');return true;}catch(error){if(error.status===409)return false;throw error;}},
    });
    this.allowCreate=false;
    return result;
  }
}
