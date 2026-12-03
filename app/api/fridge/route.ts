import {assertSameOrigin,fail,HttpError,json,readJson,requireUser} from '@/lib/server/http';
import {envelope} from '@/lib/fridge/model';
import {readFridge,writeFridge} from '@/lib/server/fridge';
export const dynamic='force-dynamic';
async function owner(req:Request){
  const account=(await requireUser(req)).id, expected=req.headers.get('X-Fridge-Owner');
  if(expected&&expected!==account)throw new HttpError(409,'登录账号已切换，请重新打开饭本。');
  return account;
}
export async function GET(req:Request){
  try{return json(await readFridge(await owner(req)));}catch(e){return fail(e);}
}
export async function POST(req:Request){
  try{
    assertSameOrigin(req);
    const user=await owner(req), parsed=envelope.safeParse(await readJson(req));
    if(!parsed.success)throw new HttpError(400,'请核对食材名称、数量、单位和日期。');
    return json(await writeFridge(user,parsed.data));
  }catch(e){return fail(e);}
}
