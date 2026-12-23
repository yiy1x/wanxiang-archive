const encoder=new TextEncoder(), decoder=new TextDecoder();
const ITERATIONS=310000;
export const MAX_BACKUP_BYTES=64*1024*1024;
export function toBase64(bytes) {
  let binary='';
  for(let offset=0;offset<bytes.length;offset+=8192) binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
  return btoa(binary);
}
export function fromBase64(value) {return Uint8Array.from(atob(value),char=>char.charCodeAt(0));}
export async function unlockKey(password){
  if(typeof password!=='string'||password.length<12)throw new Error('同步口令至少 12 个字符，建议使用 4 个无关词组成的长口令。');
  return crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey']);
}
async function derive(password,salt) {
  const material=typeof password==='string'?await unlockKey(password):password;
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:ITERATIONS,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function encrypt(value,password) {
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await derive(password,salt);
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode('wanxiang-v1')},key,encoder.encode(JSON.stringify(value)));
  return {format:'wanxiang-encrypted',version:1,kdf:'PBKDF2-SHA256',iterations:ITERATIONS,salt:toBase64(salt),iv:toBase64(iv),data:toBase64(new Uint8Array(ciphertext))};
}
export async function decrypt(envelope,password) {
  if(envelope?.format!=='wanxiang-encrypted'||envelope.version!==1||envelope.kdf!=='PBKDF2-SHA256'||envelope.iterations!==ITERATIONS||typeof envelope.data!=='string'||envelope.data.length>MAX_BACKUP_BYTES||typeof envelope.salt!=='string'||envelope.salt.length!==24||typeof envelope.iv!=='string'||envelope.iv.length!==16) throw new Error('不支持或过大的加密存档。');
  try {
    const salt=fromBase64(envelope.salt),iv=fromBase64(envelope.iv);
    if(salt.length!==16||iv.length!==12) throw new Error('invalid');
    const key=await derive(password,salt);
    const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:encoder.encode('wanxiang-v1')},key,fromBase64(envelope.data));
    return JSON.parse(decoder.decode(plaintext));
  } catch {throw Object.assign(new Error('口令不匹配或存档已损坏。已停止同步，没有覆盖任何远端数据。'),{code:'unlock_failed'});}
}
