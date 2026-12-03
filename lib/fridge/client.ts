'use client';
import {applyCommand,dayNow,envelope,migrate,type Command,type Fridge} from './model';

type DeviceData={state:Fridge; receipts:Record<string,string>;deviceId:string};
let opening:Promise<IDBDatabase>|undefined;
function device(){
  opening??=new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('sl-fridge',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('inventory');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>{opening=undefined;reject(Error('设备冰箱暂时无法打开。'));};
  });
  return opening;
}
export async function localFridge(change?:{opId:string;revision:number;command:Command}):Promise<DeviceData>{
  const db=await device();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('inventory','readwrite'),store=tx.objectStore('inventory'),get=store.get('guest');
    let data:DeviceData;
    tx.oncomplete=()=>resolve(data);
    tx.onerror=()=>reject(Error('设备库存没有保存成功，请重试。'));
    get.onsuccess=()=>{
      try{
        data=get.result??{state:migrate(JSON.parse(localStorage.getItem('sl-desk-guest')||'{}').pantry||[],dayNow()),receipts:{},deviceId:crypto.randomUUID()};
        if(change){
          const action=envelope.parse(change),payload=JSON.stringify(action.command);
          if(Object.hasOwn(data.receipts,action.opId)){
            if(data.receipts[action.opId]!==payload)throw Error('同次操作内容已变化。');
          }else{
            data.state=applyCommand(data.state,action,dayNow());
            data.receipts[action.opId]=payload;
          }
        }
        if(change||!get.result)store.put(data,'guest');
      }catch(e){tx.abort();reject(e);}
    };
  });
}
type Pending={revision:number;opId:string;command:Command};
function pendingKey(userId:string){return 'sl-fridge-pending:'+userId;}
export function pendingFridge(userId:string|null):Pending|null{
  if(!userId)return null;
  const raw=sessionStorage.getItem(pendingKey(userId));
  if(!raw)return null;
  return JSON.parse(raw) as Pending;
}
export async function loadFridge(userId:string|null):Promise<Fridge>{
  if(!userId)return (await localFridge()).state;
  const r=await fetch('/api/fridge',{cache:'no-store',headers:{'X-Fridge-Owner':userId}});
  if(!r.ok)throw Error('未能读取账号冰箱，请重新打开。');
  return r.json();
}
export async function saveFridge(userId:string|null, revision:number,opId:string,command:Command):Promise<Fridge>{
  const input={revision,opId,command};
  let next:Fridge;
  if(!userId)next=(await localFridge(input)).state;
  else{
    const pending=pendingFridge(userId);
    if(pending&&JSON.stringify(pending.command)!==JSON.stringify(command))throw Error('上次库存提交尚未确认，请先在饭本核对上次提交。');
    const operation=pending||input;
    sessionStorage.setItem(pendingKey(userId),JSON.stringify(operation));
    const r=await fetch('/api/fridge',{method:'POST',headers:{'Content-Type':'application/json','X-Fridge-Owner':userId},body:JSON.stringify(operation)});
    const body=await r.json() as Fridge&{error?:string};
    if(!r.ok){
      if(r.status>=400&&r.status<500)sessionStorage.removeItem(pendingKey(userId));
      throw Error(body.error||'保存失败，请重试。');
    }
    sessionStorage.removeItem(pendingKey(userId));next=body;
  }
  window.dispatchEvent(new Event('fridge-change'));
  return next;
}
