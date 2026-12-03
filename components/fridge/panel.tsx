'use client';
import {useState,useEffect,useMemo} from 'react';
import {localFridge,pendingFridge} from '@/lib/fridge/client';
import {dayNow,held,groupItems,usable,round,type Lot} from '@/lib/fridge/model';
import {buildShoppingList} from '@/lib/planner/cost';
import type {Recipe} from '@/lib/recipes';
import {useFridge,type FridgeStore} from './use-fridge';
import {PurchaseForm} from './purchase';
import {CookEditor} from './cook';
import './fridge.css';
function Batch({lot,store}:{lot:Lot;store:FridgeStore}){
  const [value,setValue]=useState(String(lot.amount)),[reason,setReason]=useState<'盘点修正'|'丢弃'>('盘点修正');
  const locked=held(store.state!,lot.id);
  return <li><strong>{lot.original}</strong> {lot.amount}{lot.unit} · 已预占 {locked}{lot.unit} · {lot.date||'原库存'} {lot.expires&&(lot.expires<dayNow()?'已过期 ':'到期 ')+lot.expires}
    <details><summary>盘点或丢弃</summary><select value={reason} onChange={e=>setReason(e.target.value as typeof reason)}><option>盘点修正</option><option>丢弃</option></select>
    <label>调整后剩余<input type="number" min="0" step="any" value={value} onChange={e=>setValue(e.target.value)}/>{lot.unit}</label>
    <button disabled={store.busy||value===''||Number(value)===lot.amount} onClick={()=>store.save({kind:'adjust',lotId:lot.id,remaining:Number(value),reason})}>确认调整</button></details></li>;
}
export function FridgePanel({userId,pool,open}:{userId:string|null;pool:Recipe[];open:(r:Recipe)=>void}){
  const store=useFridge(userId),s=store.state,[buy,setBuy]=useState(false),[edit,setEdit]=useState(''),[people,setPeople]=useState(2);
  const [legacy,setLegacy]=useState<Awaited<ReturnType<typeof localFridge>>|null>(null),[view,setView]=useState(false);
  useEffect(()=>{if(userId)localFridge().then(setLegacy).catch(()=>{});},[userId]);
  const ranks=useMemo(()=>{if(!s||!view)return [];
    const pantry=usable(s);
    return pool.map(recipe=>{const lines=buildShoppingList([{recipe,people}],pantry).items;
      return {recipe,missing:lines.filter(l=>l.toBuy>0),have:lines.filter(l=>l.fromPantry>0).length};})
      .filter(r=>r.have>0).sort((a,b)=>a.missing.length-b.missing.length||b.have-a.have).slice(0,8);},[pool,s,view,people]);
  const pending=s?pendingFridge(userId):null;
  const grouped=groupItems(s?.lots.filter(l=>l.amount>0)||[]), available=groupItems(s?usable(s):[]);
  const guestLots=legacy?.state.lots.filter(l=>l.amount>0)||[], deviceOp='device-'+legacy?.deviceId;
  return <div className="fridge-feature"><div className="fr-actions"><h2>我的冰箱</h2>{!userId&&<small>保存在这台设备上</small>}
    <button className="kitchen-ink-button" disabled={!s} onClick={()=>setBuy(true)}>买菜入库</button></div>
    {store.error&&<p role="alert">{store.error} <button onClick={store.refresh}>刷新</button></p>}
    {!s?<p>正在打开冰箱…</p>:<>
    {pending&&<div role="status">上次库存提交尚未确认。<button disabled={store.busy} onClick={()=>store.save(pending.command,pending.opId)}>核对上次提交</button></div>}
    {guestLots.length>0&&!s.purchases.some(p=>p.id===deviceOp)&&<details><summary>这台设备还有游客库存</summary>
      <p>将 {guestLots.length} 批现存食材复制到当前账号。{legacy?.state.tasks.some(t=>t.status==='open')?'请先在游客冰箱结清进行中的菜。':''}</p>
      <button disabled={store.busy||legacy?.state.tasks.some(t=>t.status==='open')} onClick={()=>store.save({kind:'purchase',source:'device',items:guestLots.map(l=>({name:l.name,amount:l.amount,unit:l.unit,expires:l.expires}))},deviceOp)}>确认导入设备库存</button></details>}
    {buy&&<PurchaseForm store={store} onClose={()=>setBuy(false)}/>}
    {!grouped.length?<p>冰箱还是空的。把刚买的菜记进来，就能按现有食材配菜。</p>:<div className="fr-stock">{grouped.map(g=>{
      const lots=s.lots.filter(l=>l.name===g.name&&l.unit===g.unit&&l.amount>0),free=available.find(i=>i.name===g.name&&i.unit===g.unit)?.amount||0;
      return <details key={g.name+g.unit}><summary><strong>{g.name}</strong> 可用 {free}{g.unit} · 现存 {g.amount}{g.unit} · 预占 {round(lots.reduce((n,l)=>n+held(s,l.id),0))}{g.unit}</summary>
      <ul>{lots.map(l=><Batch lot={l} key={l.id+':'+l.amount} store={store}/>)}</ul></details>;
    })}</div>}
    <h3>进行中的菜</h3>{s.tasks.filter(t=>t.status==='open').map(t=><div key={t.id}><button onClick={()=>setEdit(t.id)}>{t.title} · {t.servings} 人份 · 核对用量</button>
    {edit===t.id&&<CookEditor task={t} seed={t} store={store} onClose={()=>setEdit('')}/>}</div>)}{!s.tasks.some(t=>t.status==='open')&&<p>还没有预占食材的菜。</p>}
    <details onToggle={e=>setView(e.currentTarget.open)}><summary>按冰箱库存配菜</summary><label>用餐人数<input type="number" value={people} min="1" max="50" onChange={e=>setPeople(Math.max(1,Math.min(50,Number(e.target.value))))}/></label>
    {ranks.map(r=><p key={r.recipe.id}><button onClick={()=>open(r.recipe)}>{r.recipe.title}</button> {r.missing.length?'还缺 '+r.missing.map(i=>i.name+' '+i.toBuy+i.unit).join('、'):'食材齐全'}</p>)}{!ranks.length&&<p>没有与当前库存匹配的菜。</p>}</details>
    <details><summary>买菜记录（{s.purchases.length}）</summary>{s.purchases.slice().reverse().map(p=><p key={p.id}>{p.date} · {p.items.map(i=>i.name+' '+i.amount+i.unit).join('、')}</p>)}</details>
    <details><summary>库存流水（{s.entries.length}）</summary>{s.entries.slice().reverse().map((e,i)=>{const l=s.lots.find(l=>l.id===e.lotId);return <p key={i}>{e.date} · {e.reason} · {l?.name} {e.delta>0?'+':''}{e.delta}{l?.unit}</p>;})}</details>
    </>}</div>;
}
