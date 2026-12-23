const databaseName='wanxiang-trusted-device-v1';
const recordId=()=>location.pathname.replace(/index\.html$/,'');
const binding=scope=>new TextEncoder().encode(`wanxiang-trust-v1:${location.origin}:${scope}`);
function connect(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(databaseName,1);
    request.onupgradeneeded=()=>request.result.createObjectStore('devices');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(new Error('浏览器无法记住此设备，仍可仅在本页同步。'));
    request.onblocked=()=>reject(new Error('设备存储被其他页面占用，请关闭其他页面后重试。'));
  });
}
async function access(mode,operation){
  const db=await connect();
  try{return await new Promise((resolve,reject)=>{
    const transaction=db.transaction('devices',mode),request=operation(transaction.objectStore('devices'));
    let result;request.onsuccess=()=>result=request.result;
    transaction.oncomplete=()=>resolve(result);
    transaction.onerror=()=>reject(new Error('设备存储未完成，请仅在本页同步。'));
    transaction.onabort=()=>reject(new Error('设备存储已中断。'));
  });}finally{db.close();}
}
function lock(callback){return navigator.locks?navigator.locks.request('wanxiang-trusted-device',callback):callback();}
export async function rememberDevice(value,isCurrent=()=>true){
  return lock(async()=>{
    const scope=recordId();
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const credential=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:binding(scope)},key,new TextEncoder().encode(value.credential));
    if(!isCurrent())return false;
    await access('readwrite',store=>store.put({version:1,origin:value.origin,account:value.account,unlock:value.key,key,iv,credential},scope));
    return true;
  });
}
export async function loadDevice(){
  const scope=recordId(),entry=await access('readonly',store=>store.get(scope));
  if(!entry)return null;
  if(entry.version!==1||entry.key?.extractable!==false||entry.unlock?.extractable!==false||entry.unlock?.algorithm?.name!=='PBKDF2'||entry.account?.expiresAt<=Date.now()){
    await forgetDevice();return null;
  }
  try{
    const credential=new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:entry.iv,additionalData:binding(scope)},entry.key,entry.credential));
    if(!/^[A-Za-z0-9_-]{43}$/.test(credential))throw new Error('invalid');
    return {origin:entry.origin,account:entry.account,key:entry.unlock,credential};
  }catch{await forgetDevice();throw new Error('此设备的登录信息已失效，请重新登录。');}
}
export async function forgetDevice(expectedCredential){
  await lock(async()=>{
    const scope=recordId();
    if(!expectedCredential){await access('readwrite',store=>store.delete(scope));return;}
    const saved=await access('readonly',store=>store.get(scope));
    if(!saved)return;
    let credential;
    try{credential=new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:saved.iv,additionalData:binding(scope)},saved.key,saved.credential));}
    catch{return;}
    if(credential!==expectedCredential)return;
    await access('readwrite',store=>{
      const request=store.get(scope);
      request.addEventListener('success',()=>{
        const current=request.result;
        if(current?.iv?.length===saved.iv.length&&current.iv.every((value,index)=>value===saved.iv[index]))store.delete(scope);
      });
      return request;
    });
  });
}
