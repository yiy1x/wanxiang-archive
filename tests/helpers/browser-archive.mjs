function readArchive(count){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('wanxiang-archives-v2');
    request.onupgradeneeded=()=>request.transaction.abort();
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result;
      const record=db.transaction('archives').objectStore('archives').get(new URL('./',location.href).pathname);
      record.onerror=()=>reject(record.error);
      record.onsuccess=()=>{
        const state=record.result?.state;
        db.close();
        if(!state){reject(new Error('No IndexedDB archive for this path'));return;}
        resolve(typeof count==='number'?state.events.length===count:state);
      };
    };
  });
}
export const savedState=page=>page.evaluate(readArchive);
export const waitForEvents=(page,count,timeout=10000)=>page.waitForFunction(readArchive,count,{timeout});
