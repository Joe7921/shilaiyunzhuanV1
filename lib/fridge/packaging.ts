/** Only a stated net amount per package can be multiplied by a purchased count. */
export function packageTotal(spec:string,count:number|null|undefined){
  if(!count||!Number.isFinite(count)||count<=0)return null;
  const m=/^(\d+(?:\.\d+)?)\s*(千克|公斤|克|毫升|升|斤|个|枚|根|片|颗)\s*(?:[/／每]\s*(?:盒|袋|包|瓶|份|件|箱|提|罐))?$/.exec(spec.trim());
  if(!m)return null;
  const amount=Number((Number(m[1])*count).toFixed(6));
  return amount>0&&amount<=1e9?{amount,unit:m[2]}:null;
}
