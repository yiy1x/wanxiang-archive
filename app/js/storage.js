import { emptyState, merge, validate } from './engine.js';

const legacyKey='wanxiang-state-v1',legacyBackup='wanxiang-backup-v1';
const databaseName='wanxiang-archives-v2';
const scope=new URL('../',import.meta.url).pathname;
const signalKey=`wanxiang-archive-changed:${scope}`;
let opening=null,connection=null,latest=null,channel=null;
const listeners=new Set();
export const MAX_ARCHIVE_BYTES=32*1024*1024;

export class StorageError extends Error {
  constructor(message,code='storage'){super(message);this.code=code;}
}
function failure(error){
  if(error instanceof StorageError)return error;
  if(error?.name==='QuotaExceededError')return new StorageError('本机空间不足，这次修改未保存。请先导出档案，腾出空间后重试。','quota');
  return new StorageError('浏览器暂时无法读写档案。请保留网站数据，关闭其他旧页面后重试。','unavailable');
}
export function parseArchive(raw){
  try{
    const value=JSON.parse(raw);
    if(value?.schema>1)throw new StorageError('存档来自更新版本，请更新应用后再打开。','newer');
    return merge(emptyState(),validate(value));
  }catch(error){
    if(error instanceof StorageError)throw error;
    throw new StorageError('旧版存档无法读取，原始资料未改动。可以先导出原始资料，再恢复上一份快照。','legacy_corrupt');
  }
}
export function migrateArchive(current,raw,seen){
  if(raw==null||raw===seen)return current;
  return merge(current,parseArchive(raw));
}
export function assertArchiveSize(text){
  if(text.length>MAX_ARCHIVE_BYTES||text.length>MAX_ARCHIVE_BYTES/3&&new TextEncoder().encode(text).byteLength>MAX_ARCHIVE_BYTES)throw new StorageError('档案超过 32 MB，无法完整备份。这次修改未保存，请先导出已有档案。','size');
}
function legacy(){
  try{return {raw:localStorage.getItem(legacyKey),backup:localStorage.getItem(legacyBackup),device:localStorage.getItem('wanxiang-device')};}
  catch{throw new StorageError('无法检查旧版存档。请允许此网站使用本机存储后重试，不会另建空档覆盖进度。','legacy_unavailable');}
}
function open(){
  if(connection)return Promise.resolve(connection);
  if(opening)return opening;
  opening=new Promise((resolve,reject)=>{
    if(!globalThis.indexedDB){reject(new StorageError('此浏览器无法使用 IndexedDB，尚未创建档案。请使用普通浏览模式或换一个现代浏览器。','unavailable'));return;}
    let settled=false;
    const request=indexedDB.open(databaseName,1);
    request.onupgradeneeded=()=>{
      for(const name of ['archives','snapshots','legacy'])if(!request.result.objectStoreNames.contains(name))request.result.createObjectStore(name,{keyPath:'scope'});
    };
    request.onerror=()=>{settled=true;reject(failure(request.error));};
    request.onblocked=()=>{settled=true;reject(new StorageError('另一页面阻止了档案升级。请关闭旧的万象页面，再点重试。','blocked'));};
    request.onsuccess=()=>{
      if(settled){request.result.close();return;}
      settled=true;
      const opened=request.result;
      connection=opened;
      const release=()=>{if(connection===opened){connection=null;opening=null;}};
      opened.onversionchange=()=>{opened.close();release();};
      opened.onclose=release;
      resolve(opened);
    };
  }).catch(error=>{opening=null;throw failure(error);});
  return opening;
}
function announce(){
  try{if(channel){channel.postMessage({scope,revision:latest.revision});return;}}catch{}
  try{localStorage.setItem(signalKey,crypto.randomUUID());}catch{}
}
function receive(record){
  if(!latest||record.revision>=latest.revision)latest=record;
}
function checked(record){
  if(record?.version>1||record?.state?.schema>1)throw new StorageError('本机存档来自更新版本，请更新应用后再打开。','newer');
  if(!record||record.version!==1||!Number.isSafeInteger(record.revision)||record.revision<1||typeof record.device!=='string'||!record.device||typeof record.epoch!=='string'||!record.epoch)throw new StorageError('本机档案索引无法读取。原档案未覆盖，请先导出原始资料，再尝试恢复快照。','corrupt');
  try{return validate(record.state);}
  catch{throw new StorageError('本机档案无法读取。原档案未覆盖，请先导出原始资料，再尝试恢复快照。','corrupt');}
}
function active(record){
  if(latest&&(!record||record.epoch!==latest.epoch||record.revision<latest.revision))throw new StorageError('档案已在其他页面恢复或移除。请刷新后核对进度再保存。','changed');
}
export function checkBinding(binding,next){
  if(!binding)return;
  if(!next||binding.userId!==next.userId||binding.repoId!==next.repoId||(binding.mode||'personal')!==next.mode||binding.origin&&binding.origin!==next.origin)throw new StorageError('本机档案已关联另一个账号或同步服务。请使用原账号；若要另开档案，请使用不同的浏览器配置。','wrong_account');
}
function identity(account,origin){
  const mode=account.mode||'personal';
  if(!['personal','accounts'].includes(mode)||!Number.isSafeInteger(account.userId)||account.userId<=0||typeof origin!=='string'||!origin||mode==='personal'&&(!Number.isSafeInteger(account.repoId)||account.repoId<=0))throw new StorageError('同步账号信息不完整，未关联本机档案。','wrong_account');
  return {mode,origin,userId:account.userId,...(mode==='personal'?{repoId:account.repoId}:{})};
}
async function update(updater,{recovery=null,binding,manual=false}={}){
  const db=await open();
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction(['archives','snapshots','legacy'],'readwrite',{durability:'strict'});
    const archives=transaction.objectStore('archives'),snapshots=transaction.objectStore('snapshots'),originals=transaction.objectStore('legacy');
    const currentRequest=archives.get(scope),originalRequest=originals.get('source-v1');
    let result,changed=false,linked=false,problem=null;
    originalRequest.onsuccess=()=>{
      const previous=currentRequest.result;
      if(recovery||!previous){
        const snapshotRequest=snapshots.get(scope);
        snapshotRequest.onsuccess=()=>prepare(previous,originalRequest.result,snapshotRequest.result);
      }else prepare(previous,originalRequest.result);
    };
    function prepare(previous,original,snapshot){
      try{
        active(previous);
        if(binding){checkBinding(previous?.binding,binding);linked=!previous?.binding;}
        if(manual&&previous?.binding?.mode==='accounts')checkBinding(previous.binding,null);
        const ownsLegacy=!original||original.owner===scope;
        let older={raw:null,backup:null,device:null},notice=previous?.notice||'';
        if(ownsLegacy){
          try{older=legacy();}catch(error){if(!previous)throw error;notice=error.message;}
        }
        let current=emptyState();
        if(previous){
          try{current=checked(previous);}catch(error){if(!recovery||error.code!=='corrupt')throw error;current=null;}
          if(recovery&&current)throw new StorageError('本机档案已可正常读取，请刷新后查看。未覆盖现有档案。','changed');
        }else if(snapshot&&!recovery)throw new StorageError('主档案缺失，已保留快照。请先导出原始资料，再恢复。','corrupt');
        const before=current;
        const updatedLegacy=ownsLegacy&&older.raw!==null&&older.raw!==(original?.seen??original?.raw);
        if(recovery){
          if(recovery==='file')current=emptyState();
          else if(snapshot?.state)current=merge(emptyState(),validate(snapshot.state));
          else if(older.backup)current=parseArchive(older.backup);
          else throw new StorageError('没有找到可恢复的快照，请保留原始资料并导入独立备份。','no_snapshot');
          originals.put({scope:`rescue:${scope}`,at:new Date().toISOString(),record:previous||null,raw:older.raw});
          notice='';
        }else if(updatedLegacy){
          try{current=migrateArchive(current,older.raw,original?.seen??original?.raw);notice='';}
          catch(error){if(!previous)throw error;notice='旧页面的记录无法合并。现有进度未被替换，请另存原始资料。';}
        }else if(!previous&&ownsLegacy&&(original||older.backup!==null)){
          throw new StorageError('没有找到主档案，已保留旧版资料。请先导出原始资料，再尝试恢复。','corrupt');
        }
        if(!original&&(older.raw!==null||older.backup!==null))originals.put({scope:'source-v1',owner:scope,raw:older.raw,backup:older.backup,at:new Date().toISOString()});
        else if(updatedLegacy)originals.put({...original,seen:older.raw});
        if(!updater&&previous&&!updatedLegacy&&previous.notice===notice&&!linked){result=previous;return;}
        const next=updater?merge(emptyState(),updater(structuredClone(current))):current;
        const serialized=JSON.stringify(next);
        assertArchiveSize(serialized);
        const now=new Date().toISOString();
        changed=!previous||Boolean(recovery)||serialized!==JSON.stringify(before);
        result={scope,version:1,state:next,revision:(Number.isSafeInteger(previous?.revision)?previous.revision:0)+(changed?1:0),
          epoch:recovery||!previous?crypto.randomUUID():previous.epoch,
          device:typeof previous?.device==='string'&&previous.device?previous.device:(/^[A-Za-z0-9_-]{8,100}$/.test(older.device||'')?older.device:crypto.randomUUID()),
          createdAt:previous?.createdAt||now,updatedAt:changed?now:previous.updatedAt,
          migratedAt:previous?.migratedAt||(!recovery&&updatedLegacy&&!notice?now:null),
          backup:previous?.backup||null,binding:previous?.binding||binding||null,notice};
        if(changed&&previous&&!recovery)snapshots.put({scope,state:before,at:previous.updatedAt});
        else if(!previous&&!snapshot&&older.backup){try{snapshots.put({scope,state:parseArchive(older.backup),at:now});}catch{}}
        if(changed||linked||previous?.notice!==notice||previous?.migratedAt!==result.migratedAt)archives.put(result);
      }catch(error){problem=error;transaction.abort();}
    }
    transaction.oncomplete=()=>{receive(result);if(changed||linked)announce();resolve(structuredClone(latest.state));};
    transaction.onerror=event=>{problem=problem||event.target.error;};
    transaction.onabort=()=>reject(problem&&!(problem instanceof DOMException)?problem:failure(problem||transaction.error));
  });
}
export async function load(){return update(null);}
export async function loadForSync(client){
  if(!client.account)return update(null,{manual:true});
  return update(null,{binding:identity(client.account,client.origin)});
}
export async function atomicUpdate(updater){if(typeof updater!=='function')throw new TypeError('需要同步的存档更新函数。');return update(updater);}
export async function combine(state){validate(state);return atomicUpdate(current=>merge(current,state));}
export function deviceId(){if(!latest)throw new StorageError('档案尚未打开，请稍后重试。');return latest.device;}
export function info(){
  if(!latest)return null;
  const {revision,epoch,createdAt,updatedAt,migratedAt,backup,notice}=latest;
  return {revision,epoch,createdAt,updatedAt,migratedAt,backup,notice,events:latest.state.events.length,binding:latest.binding?{...latest.binding}:null};
}
async function readRecord(store,key=scope){
  const db=await open();
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction(store,'readonly'),request=transaction.objectStore(store).get(key);
    transaction.oncomplete=()=>resolve(request.result);
    transaction.onabort=()=>reject(failure(transaction.error));
    transaction.onerror=()=>{};
  });
}
export async function rawBackup(){
  let record=null,original=null,snapshot=null,rescued=null;
  try{record=await readRecord('archives');original=await readRecord('legacy','source-v1');snapshot=await readRecord('snapshots');rescued=await readRecord('legacy',`rescue:${scope}`);}catch{}
  let older={raw:null,backup:null};
  if(!original||original.owner===scope){try{older=legacy();}catch{}}
  else original=null;
  if(!record&&!snapshot&&!original&&!rescued&&older.raw===null&&older.backup===null)throw new StorageError('没有读到可导出的原始资料。请先检查站点存储权限。');
  return JSON.stringify({format:'wanxiang-local-rescue',version:1,state:record?.state??null,snapshot:snapshot?.state??null,legacy:older.raw??original?.raw??null,legacyBackup:older.backup??original?.backup??null,original:original?.raw??null,rescued:rescued?.record?.state??null},null,2);
}
export async function recoverPrevious(){return update(null,{recovery:'snapshot'});}
export async function recoverFile(state){
  validate(state);
  return update(()=>state,{recovery:'file'});
}
export async function recordBackup(exportedState){
  validate(exportedState);
  const db=await open();
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction('archives','readwrite',{durability:'strict'}),store=transaction.objectStore('archives'),request=store.get(scope);
    let result,problem;
    request.onsuccess=()=>{
      try{
        result=request.result;
        active(result);checked(result);
        result={...result,backup:{at:new Date().toISOString(),events:exportedState.events.length}};store.put(result);
      }catch(error){problem=error;transaction.abort();}
    };
    transaction.oncomplete=()=>{receive(result);announce();resolve();};
    transaction.onabort=()=>reject(problem||failure(transaction.error));
    transaction.onerror=()=>{};
  });
}
export function subscribe(listener){
  if(!channel&&typeof BroadcastChannel!=='undefined'){
    try{
      channel=new BroadcastChannel('wanxiang-archive-changes-v2');
      channel.onmessage=event=>{if(event.data?.scope===scope)for(const callback of listeners)callback();};
    }catch{}
  }
  listeners.add(listener);return ()=>listeners.delete(listener);
}
globalThis.addEventListener?.('storage',event=>{if([signalKey,legacyKey].includes(event.key))for(const listener of listeners)listener();});
export function readConfig(){try{return JSON.parse(localStorage.getItem('wanxiang-sync-config')||'{}');}catch{return {};}}
export function writeConfig(config){localStorage.setItem('wanxiang-sync-config',JSON.stringify({owner:config.owner,repo:config.repo}));}
