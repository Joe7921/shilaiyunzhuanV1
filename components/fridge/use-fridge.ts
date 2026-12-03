'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {loadFridge,saveFridge} from '@/lib/fridge/client';
import {type Fridge,type Command} from '@/lib/fridge/model';
export function useFridge(userId:string|null){
  const [state,setState]=useState<Fridge|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const pending=useRef(false),retry=useRef({key:'',id:''});
  const refresh=useCallback(async()=>{
    try{const next=await loadFridge(userId);setState(old=>old&&old.revision>next.revision?old:next);}
    catch(e){setError(e instanceof Error?e.message:'读取库存失败');}
  },[userId]);
  useEffect(()=>{void refresh();window.addEventListener('fridge-change',refresh);window.addEventListener('focus',refresh);
    return ()=>{window.removeEventListener('fridge-change',refresh);window.removeEventListener('focus',refresh);};},[refresh]);
  async function save(command:Command,stableId?:string){
    if(!state||pending.current)return false;
    const key=JSON.stringify(command);
    if(retry.current.key!==key)retry.current={key,id:stableId||crypto.randomUUID()};
    pending.current=true;setBusy(true);setError('');
    try{setState(await saveFridge(userId,state.revision,retry.current.id,command));retry.current={key:'',id:''};return true;}
    catch(e){setError(e instanceof Error?e.message:'保存失败');await refresh();return false;}
    finally{pending.current=false;setBusy(false);}
  }
  return {state,error,setError,busy,save,refresh};
}
export type FridgeStore=ReturnType<typeof useFridge>;
