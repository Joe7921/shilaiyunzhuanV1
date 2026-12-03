import { z } from 'zod';
import { normalizeQuantity, type PantryItem } from '../planner/cost';
import type { Stock } from '../planner/local';

const name = z.string().trim().min(1).max(80);
const id = z.string().min(1).max(120);
const amount = z.number().finite().nonnegative().max(1e9);
const date = z.union([z.literal(''), z.string().regex(/^\d{4}-\d\d-\d\d$/).refine(v => {
  const d = new Date(v + 'T12:00:00Z');
  return Number.isFinite(+d) && d.toISOString().startsWith(v);
})]);
export const ingredient = z.object({name, unit:z.string().trim().min(1).max(12), amount});
const purchaseLine = ingredient.extend({
  expires:date.default(''), evidence:z.string().max(160).default(''),
  spec:z.string().max(80).default(''), count:z.number().positive().max(10000).nullable().default(null),
});
const purchase = z.object({kind:z.literal('purchase'),source:z.enum(['manual','photo','order','device']),
  allowRepeat:z.boolean().optional(),items:z.array(purchaseLine).min(1).max(400), images:z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(12).default([])});
const plan = z.object({kind:z.literal('reserve'),taskId:id,title:name,recipeId:id.optional(),servings:z.number().int().min(1).max(50),
  items:z.array(ingredient).min(1).max(100)});
const command = z.discriminatedUnion('kind',[purchase,plan,
  z.object({kind:z.literal('finish'),taskId:id,servings:z.number().int().min(1).max(50).optional(),items:z.array(ingredient).max(100)}),
  z.object({kind:z.literal('cancel'),taskId:id}),
  z.object({kind:z.literal('adjust'),lotId:id,remaining:amount,reason:z.enum(['盘点修正','丢弃'])}),
]);
export const envelope = z.object({opId:id,revision:z.number().int().nonnegative(),command});
export type Command = z.input<typeof command>;
export type Envelope = z.infer<typeof envelope>;
export type PurchaseLine = z.infer<typeof purchaseLine>;
export type Lot = Stock & {original:string;source:string;date:string};
export type Task = {id:string;title:string;recipeId?:string;servings:number;actualServings?:number;items:PantryItem[];actualItems?:PantryItem[];holds:{lotId:string;amount:number}[];status:'open'|'done'|'cancelled'};
export type Purchase = {id:string;source:string;date:string;images:string[];items:PurchaseLine[]};
export type Entry = {id:string;lotId:string;date:string;delta:number;reason:string};
export type Fridge = {revision:number;lots:Lot[];tasks:Task[];purchases:Purchase[];entries:Entry[]};
export const blankFridge = ():Fridge => ({revision:0,lots:[],tasks:[],purchases:[],entries:[]});
export const dayNow = () => new Date(Date.now()+8*3600000).toISOString().slice(0,10);
export const round = (n:number) => Math.round(n*1e6)/1e6;
export class StockError extends Error {}
function check(value:unknown, message:string):asserts value { if (!value) throw new StockError(message); }
export function held(state:Fridge, lotId:string, except?:string) {
  return round(state.tasks.filter(t=>t.status==='open' && t.id!==except)
    .flatMap(t=>t.holds).filter(h=>h.lotId===lotId).reduce((n,h)=>n+h.amount,0));
}
export function usable(state:Fridge, day=dayNow(), except?:string):Stock[] {
  return state.lots.filter(l=>!l.expires||l.expires>=day)
    .map(l=>({...l,amount:round(l.amount-held(state,l.id,except))})).filter(l=>l.amount>0);
}
export function groupItems(items:PantryItem[]) {
  const grouped = new Map<string,PantryItem>();
  for (const i of items) {
    const q=normalizeQuantity(i.name,i.amount,i.unit);
    const key=JSON.stringify([q.name,q.unit]); const prev=grouped.get(key);
    grouped.set(key,{...q,amount:round((prev?.amount||0)+q.amount)});
  }
  return [...grouped.values()];
}
export function allocate(state:Fridge, items:PantryItem[], day:string, except?:string, previousHolds?:Task['holds']) {
  const available=usable(state,day,except).sort((a,b)=>(a.expires||'9999').localeCompare(b.expires||'9999'));
  // At completion consume this meal's own reserved quantities first, then any extra by expiry.
  const original=new Map((previousHolds||[]).map(h=>[h.lotId,h.amount]));
  const pools=[...available.map(l=>({...l,amount:Math.min(l.amount,original.get(l.id)||0)})),
    ...available.map(l=>({...l,amount:round(l.amount-Math.min(l.amount,original.get(l.id)||0))}))].filter(l=>l.amount>0);
  const holds:Task['holds']=[], missing:PantryItem[]=[];
  for(const i of groupItems(items)) {
    if(i.name==='水'&&i.unit==='毫升') continue;
    let left=i.amount;
    for(const lot of pools) {
      if(!left || lot.name!==i.name || lot.unit!==i.unit) continue;
      const take=Math.min(lot.amount,left);
      const prior=holds.find(h=>h.lotId===lot.id);
      if(prior)prior.amount=round(prior.amount+take);else holds.push({lotId:lot.id,amount:take});
      left=round(left-take);
    }
    if(left>0) missing.push({...i,amount:left});
  }
  return {holds,missing};
}
export function migrate(rows:Stock[], day:string):Fridge {
  const state=blankFridge();
  for(const r of rows) {
    const q=normalizeQuantity(r.name,r.amount,r.unit);
    state.lots.push({...r,...q,amount:round(q.amount),original:r.name,date:'',source:'原库存'});
    state.entries.push({id:r.id,lotId:r.id,date:day,delta:round(q.amount),reason:'原库存转入'});
  }
  return state;
}
export function applyCommand(previous:Fridge, action:Envelope, day:string,replay=false):Fridge {
  check(action.revision===previous.revision,'库存已更新，请核对最新数量后重试。');
  // A replay rebuilds a private snapshot. Live edits only publish a validated copy.
  const s=replay?previous:structuredClone(previous), c=action.command;
  function entry(lotId:string, delta:number, reason:string) {
    s.entries.push({id:action.opId,lotId,delta:round(delta),reason,date:day});
  }
  if(c.kind==='purchase') {
    check(replay||c.allowRepeat||!s.purchases.some(p=>p.images.some(hash=>c.images.includes(hash))),'这张图片已经入库，请核对后确认是否为另一笔购买。');
    c.items.forEach((i,n)=>{
      const q=normalizeQuantity(i.name,i.amount,i.unit);
      check(round(q.amount)>0,'请补全数量和单位后入库。');
      const lotId=action.opId+'/'+n;
      check(!s.lots.some(l=>l.id===lotId),'购买批次编号冲突，请重新提交。');
      s.lots.push({...q,amount:round(q.amount),id:lotId,original:i.name,date:day,expires:i.expires,source:c.source});
      entry(lotId,q.amount,'买菜入库');
    });
    s.purchases.push({id:action.opId,date:day,items:c.items,source:c.source,images:c.images});
  } else if(c.kind==='adjust') {
    const lot=s.lots.find(l=>l.id===c.lotId);
    check(lot,'找不到这批食材。');
    check(round(c.remaining)>=held(s,lot.id),'这批食材已有预留，请先调整对应的菜。');
    check(c.reason!=='丢弃'||c.remaining<=lot.amount,'丢弃后的数量不能增加。');
    entry(lot.id,c.remaining-lot.amount,c.reason);
    lot.amount=round(c.remaining);
  } else {
    const task=s.tasks.find(t=>t.id===c.taskId);
    check(!task||task.status==='open','这次做饭已经结束，请查看流水。');
    if(c.kind==='cancel') {check(task,'找不到做饭任务。');task.holds=[];task.status='cancelled';}
    else {
      const {holds,missing}=allocate(s,c.items,day,c.taskId,c.kind==='finish'?task?.holds:undefined);
      check(!missing.length,'库存还缺 '+missing.map(i=>i.name+' '+i.amount+i.unit).join('、'));
      if(c.kind==='reserve') {
        check(c.items.some(i=>i.amount>0),'请填写本餐的食材用量。');
        const next:Task={id:c.taskId,title:c.title,recipeId:c.recipeId,servings:c.servings,items:c.items,holds,status:'open'};
        if(task)Object.assign(task,next);else s.tasks.push(next);
      } else {
        check(task,'找不到做饭任务。');
        for(const h of holds) {
          const lot=s.lots.find(l=>l.id===h.lotId)!;
          lot.amount=round(lot.amount-h.amount);
          entry(lot.id,-h.amount,'做完 '+task.title);
        }
        task.actualItems=c.items;task.actualServings=c.servings??task.servings;task.holds=[];task.status='done';
      }
    }
  }
  s.revision++;
  return s;
}
