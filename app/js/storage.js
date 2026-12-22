import { emptyState, merge, validate } from './engine.js';
const KEY='wanxiang-state-v1',BACKUP='wanxiang-backup-v1',DEVICE='wanxiang-device';
export function deviceId() {
  let device=localStorage.getItem(DEVICE);
  if(!device){device=crypto.randomUUID();localStorage.setItem(DEVICE,device);}
  return device;
}
export function load() {
  const raw=localStorage.getItem(KEY);
  if(!raw)return emptyState();
  try{return validate(JSON.parse(raw));}catch{throw new Error('本机存档无法读取，未覆盖。请在设置导出损坏存档或恢复上次快照。');}
}
export function save(state) {
  validate(state);
  const current=localStorage.getItem(KEY);
  const serialized=JSON.stringify(state);
  if(current===serialized)return;
  try{
    if(current&&serialized!==lastBackup())localStorage.setItem(BACKUP,current);
    localStorage.setItem(KEY,serialized);
  }catch(error){
    if(error.name==='QuotaExceededError')throw new Error('本机空间不足，未保存这次修改。请先导出加密备份，再腾出空间重试。');
    throw error;
  }
}
export async function atomicUpdate(updater) {
  const work=()=>{const next=updater(load());save(next);return next;};
  if(navigator.locks)return navigator.locks.request('wanxiang-write',work);
  return work();
}
export async function combine(state) {return atomicUpdate(current=>merge(current,state));}
export function rawBackup(){return localStorage.getItem(KEY)||'{}';}
export function lastBackup(){return localStorage.getItem(BACKUP);}
export function readConfig(){try{return JSON.parse(localStorage.getItem('wanxiang-sync-config')||'{}');}catch{return {};}}
export function writeConfig(config){localStorage.setItem('wanxiang-sync-config',JSON.stringify({owner:config.owner,repo:config.repo}));}
