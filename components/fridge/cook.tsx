'use client';
import {runAiTask} from '@/lib/ai/tasks';
import {useState} from 'react';
import type {PantryItem} from '@/lib/planner/cost';
import {allocate,dayNow,round,type Task} from '@/lib/fridge/model';
import {useFridge,type FridgeStore} from './use-fridge';
import {IngredientRows,complete,type DraftRow} from './rows';
type Seed={title:string;recipeId?:string;servings:number;items:DraftRow[]};
export function CookEditor({seed,task,store,onClose}:{seed:Seed;task?:Task;store:FridgeStore;onClose:()=>void}){
  const [rows,setRows]=useState(seed.items),[people,setPeople]=useState(seed.servings),[taskId]=useState(()=>task?.id||crypto.randomUUID());
  const [title,setTitle]=useState(seed.title);
  const items:PantryItem[]=rows.map(r=>({name:r.name.trim(),unit:r.unit.trim(),amount:r.amount??0}));
  // Drafts can contain blank names, unknown quantities, or units awaiting confirmation.
  const measurable=items.filter(i=>i.name&&i.unit&&Number.isFinite(i.amount)&&i.amount>0);
  const missing=store.state?allocate(store.state,measurable,dayNow(),taskId).missing:[];
  const valid=Boolean(store.state&&!store.busy&&title.trim()&&complete(rows,true)&&!missing.length);
  function scale(n:number){if(n>=1&&n<=50&&Number.isInteger(n)){setRows(v=>v.map(i=>({...i,amount:i.amount===null?null:round(i.amount*n/people)})));setPeople(n);}}
  return <section className="fr-card" aria-label="核对做饭用量"><h3>{task?'核对实际用量':'核对预计用量'}</h3>
    <label>菜名<input maxLength={80} value={title} readOnly={!!task} onChange={e=>setTitle(e.target.value)}/></label>
    <label>人数<input type="number" min="1" max="50" value={people} onChange={e=>scale(Number(e.target.value))}/></label>
    {task&&<p>原计划（{task.servings} 人份） · {task.items.map(i=>i.name+' '+i.amount+i.unit).join('、')}</p>}
    <IngredientRows rows={rows} onChange={setRows}/>
    {!!missing.length&&<p role="status">库存还缺 {missing.map(i=>i.name+' '+i.amount+i.unit).join('、')}。可调整用量、移除自行补齐的食材或<a href="#book/fridge">去入库</a>。</p>}
    <div className="fr-actions"><button type="button" onClick={onClose}>收起</button>
    {task&&<button type="button" disabled={store.busy} onClick={async()=>{if(await store.save({kind:'cancel',taskId}))onClose();}}>取消做饭并释放</button>}
    <button type="button" disabled={!valid||!items.some(i=>i.amount>0)} onClick={async()=>{if(await store.save({kind:'reserve',taskId,title,recipeId:seed.recipeId,servings:people,items}))onClose();}}>{task?'更新预占':'确认预占'}</button>
    {task&&<button type="button" className="kitchen-ink-button" disabled={!valid} onClick={async()=>{if(await store.save({kind:'finish',taskId,items,servings:people}))onClose();}}>完成做饭并扣除</button>}</div></section>;
}
export function CookButton({userId,seed,text}:{userId:string|null;seed?:Seed;text?:string}){
  const [open,setOpen]=useState(false);
  return <div className="fridge-feature"><button className="kitchen-line-button" type="button" onClick={()=>setOpen(v=>!v)}>{open?'收起冰箱用量':'按这道菜做饭'}</button>
    {open&&<CookStart key={userId||'guest'} userId={userId} seed={seed} text={text} close={()=>setOpen(false)}/>}</div>;
}
function CookStart({userId,seed,text,close}:{userId:string|null;seed?:Seed;text?:string;close:()=>void}){
  const store=useFridge(userId),[current,setCurrent]=useState(seed),[reading,setReading]=useState(false);
  const task=store.state?.tasks.find(t=>t.status==='open'&&(current?.recipeId?t.recipeId===current.recipeId:t.title===current?.title));
  async function extract(){
    setReading(true);store.setError('');
    try{const data=await runAiTask('fridge.recipe',{text:text||''});
      if(!data.items.length)throw Error('没有识别到食材，请手动填写。');
      setCurrent({title:data.title||'这次做饭',servings:data.servings||1,items:data.items.map((i:DraftRow)=>({...i,unit:i.unit||''}))});
    }catch(e){store.setError(e instanceof Error?e.message:'提取失败');}finally{setReading(false);}
  }
  return <>{store.error&&<p role="alert">{store.error}</p>}{!current?<div className="fr-actions">
    <button disabled={reading} onClick={extract}>{reading?'正在整理…':'从这条回复提取食材'}</button>
    <button onClick={()=>setCurrent({title:'这次做饭',servings:1,items:[]})}>手动填写用量</button></div>:
    store.state?<CookEditor key={task?.id||current.title} seed={task||current} task={task} store={store} onClose={close}/>:<p>正在读取冰箱…</p>}</>;
}
