'use client';
import {packageTotal} from '@/lib/fridge/packaging';
export type DraftRow={name:string;amount:number|null;unit:string;spec?:string;count?:number|null;evidence?:string;expires?:string};
export const emptyRow=():DraftRow=>({name:'',amount:null,unit:''});
export function IngredientRows({rows,onChange,purchase=false}:{rows:DraftRow[];onChange:(rows:DraftRow[])=>void;purchase?:boolean}){
  function patch(i:number,data:Partial<DraftRow>){
    const next={...rows[i],...data};
    if('spec' in data||'count' in data){
      const total=packageTotal(next.spec||'',next.count);
      if(total)Object.assign(next,total);
      else if(packageTotal(rows[i].spec||'',rows[i].count))next.amount=null;
    }
    onChange(rows.map((r,j)=>j===i?next:r));
  }
  return <div className="fr-rows">{rows.map((r,i)=><div className="fr-row" key={i}>
    <label>食材<input aria-label={'食材 '+(i+1)} value={r.name} maxLength={80} onChange={e=>patch(i,{name:e.target.value})}/></label>
    <label>{purchase?'总量':'用量'}<input aria-label={'数量 '+(i+1)} type="number" min="0" step="any" placeholder="待确认" value={r.amount??''} onChange={e=>patch(i,{amount:e.target.value===''?null:Number(e.target.value)})}/></label>
    <label>单位<input aria-label={'单位 '+(i+1)} placeholder="克、个…" maxLength={12} value={r.unit} onChange={e=>patch(i,{unit:e.target.value})}/></label>
    <button type="button" aria-label={'移除第'+(i+1)+'行'} onClick={()=>onChange(rows.filter((_,j)=>j!==i))}>移除</button>
    {purchase&&r.name&&rows.some((other,j)=>j!==i&&other.name.trim()===r.name.trim()&&other.amount===r.amount&&other.unit===r.unit)&&<small>疑似重复商品，请核对是否两笔都买了。</small>}
    {purchase&&<details><summary>{r.spec||r.evidence||'规格与到期日'}</summary>
      <label>包装规格<input value={r.spec||''} onChange={e=>patch(i,{spec:e.target.value})}/></label>
      <label>购买件数<input type="number" min="0" value={r.count??''} onChange={e=>patch(i,{count:Number(e.target.value)||null})}/></label>
      <label>到期日<input type="date" value={r.expires||''} onChange={e=>patch(i,{expires:e.target.value})}/></label>
      {r.evidence&&<small>{r.evidence}</small>}</details>}
    </div>)}<button type="button" onClick={()=>onChange([...rows,emptyRow()])}>＋ 添加一行</button></div>;
}
export function complete(rows:DraftRow[],zero=false){return rows.every(i=>i.name.trim()&&i.unit.trim()&&i.amount!==null&&Number.isFinite(i.amount)&&(zero?i.amount>=0:i.amount>0));}
