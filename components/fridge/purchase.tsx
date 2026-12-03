'use client';
import {useEffect,useState} from 'react';
import {runAiTask} from '@/lib/ai/tasks';
import {complete,emptyRow,IngredientRows,type DraftRow} from './rows';
import type {FridgeStore} from './use-fridge';
type Source='manual'|'photo'|'order';
async function prepare(file:File,top:number,bottom:number){
  const obj=URL.createObjectURL(file);
  try{
    const image=new Image();image.src=obj;await image.decode();
    const y=Math.round(image.height*top/100),h=image.height-y-Math.round(image.height*bottom/100);
    const ratio=Math.min(1,1800/Math.max(image.width,h)),canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.width*ratio));canvas.height=Math.max(1,Math.round(h*ratio));
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('设备无法处理这张图片');
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,y,image.width,h,0,0,canvas.width,canvas.height);
    const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('处理图片失败')),'image/jpeg',0.88));
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
    return {blob,hash};
  }finally{URL.revokeObjectURL(obj);}
}
export function PurchaseForm({store,onClose}:{store:FridgeStore;onClose:()=>void}){
  const [source,setSource]=useState<Source>('manual'),[rows,setRows]=useState<DraftRow[]>([emptyRow()]);
  const [files,setFiles]=useState<File[]>([]),[urls,setUrls]=useState<string[]>([]),[hashes,setHashes]=useState<string[]>([]);
  const [top,setTop]=useState(0),[bottom,setBottom]=useState(0),[reading,setReading]=useState(false),[hint,setHint]=useState('');
  const [bulk,setBulk]=useState('');
  function importText(){
    const parsed:DraftRow[]=[];
    for(const raw of bulk.split(/[，、,；;\n]+/).map(x=>x.trim()).filter(Boolean)){
      const m=raw.match(/^(.+?)\s*(\d+(?:\.\d+)?)\s*(千克|公斤|克|毫升|升|个|颗|片|根|只|枚|斤|kg|g|ml|L)$/i);
      if(!m||Number(m[2])<=0){setHint('请为每项填写数量和单位，例如「鸡蛋2个，土豆300克」。');return;}
      parsed.push({name:m[1].trim(),amount:Number(m[2]),unit:m[3]});
    }
    setRows(old=>old.filter(r=>r.name||r.amount).concat(parsed));setBulk('');setHint('');
  }
  const [duplicate,setDuplicate]=useState(false),[allow,setAllow]=useState(false);
  useEffect(()=>{const u=files.map(f=>URL.createObjectURL(f));setUrls(u);return ()=>u.forEach(v=>URL.revokeObjectURL(v));},[files]);
  function reset(s:Source){setSource(s);setFiles([]);setRows(old=>{const keep=old.filter(r=>r.name||r.amount!==null||r.unit);return keep.length?keep:s==='manual'?[emptyRow()]:[];});setHint('');}
  async function recognize(){
    setReading(true);setHint('');let fresh:DraftRow[]=[];const seen=new Set(hashes);
    let duplicateFound=duplicate;
    try{
      for(const f of files){
        const {blob,hash}=await prepare(f,top,bottom);
        if(seen.has(hash))continue;
        const data=await runAiTask('fridge.import',{source:source==='order'?'order':'photo',image:blob});
        duplicateFound ||= !!store.state?.purchases.some(p=>p.images.includes(hash));
        fresh=fresh.concat(data.items.map((i:DraftRow)=>({...i,unit:i.unit||''})));seen.add(hash);
      }
      setFiles([]);setHint(fresh.length?'请核对每行总量。重复商品可合并或移除。':'没有读到新的商品，可换图或手动添加。');
    }catch(e){setHint(e instanceof Error?e.message:'识别未完成');}
    finally{setRows(old=>old.filter(r=>r.name||r.unit||r.amount!==null).concat(fresh));setDuplicate(duplicateFound);setHashes([...seen]);setReading(false);}
  }
  return <section className="fr-card" aria-label="买菜入库"><h3>买菜入库</h3>
    <fieldset disabled={reading||store.busy}><legend>来源</legend>{(['manual','photo','order'] as const).map((s,i)=><label key={s}><input type="radio" name="fr-source" checked={source===s} onChange={()=>reset(s)}/>{['手动填写','食材实拍','订单截图'][i]}</label>)}</fieldset>
    {source!=='manual'&&<div>{source==='photo'&&<label>用相机拍照<input type="file" accept="image/*" capture="environment" disabled={reading} onChange={e=>setFiles(Array.from(e.target.files||[]).slice(0,1))}/></label>}<label>选择图片<input type="file" accept="image/*" multiple disabled={reading} onChange={e=>setFiles(Array.from(e.target.files||[]).slice(0,Math.max(0,12-hashes.length)))}/></label>
      {!!files.length&&<><div className="fr-previews">{urls.map(u=><img key={u} src={u} alt="待识别原图" style={{clipPath:'inset('+top+'% 0 '+bottom+'% 0)'}}/>)}</div>
      <label>裁掉顶部 {top}%<input type="range" min="0" max="45" value={top} onChange={e=>setTop(+e.target.value)}/></label>
      <label>裁掉底部 {bottom}%<input type="range" min="0" max="45" value={bottom} onChange={e=>setBottom(+e.target.value)}/></label>
      <p>可裁掉地址等信息，确认后将裁剪图发给识别模型。</p>
      <button type="button" disabled={reading} onClick={recognize}>{reading?'正在识别…':'识别食材'}</button></>}</div>}
    {source==='manual'&&<details><summary>批量录入</summary><label>食材清单<textarea placeholder="鸡蛋2个，土豆300克" value={bulk} onChange={e=>setBulk(e.target.value)}/></label><button disabled={!bulk.trim()} onClick={importText}>填入核对表</button></details>}
    {hint&&<p role="status">{hint}</p>}
    <IngredientRows rows={rows} onChange={setRows} purchase/>
    {(duplicate||store.state?.purchases.some(p=>p.images.some(h=>hashes.includes(h))))&&<label><input type="checkbox" checked={allow} onChange={e=>setAllow(e.target.checked)}/>识别到以前入库过的图片，我确认这是另一笔购买</label>}
    <div className="fr-actions"><button onClick={onClose} disabled={reading||store.busy}>取消</button>
    <button className="kitchen-ink-button" disabled={reading||store.busy||!rows.length||!complete(rows)||(duplicate&&!allow)} onClick={async()=>{
      if(await store.save({kind:'purchase',source,allowRepeat:allow,items:rows.map(r=>({...r,amount:r.amount!})),images:hashes}))onClose();
    }}>确认入库</button></div></section>;
}
