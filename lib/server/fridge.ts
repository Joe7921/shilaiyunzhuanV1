import {database,HttpError} from './http';
import {applyCommand, blankFridge, dayNow, migrate, StockError, type Envelope} from '../fridge/model';
import type {Stock} from '../planner/local';

export async function readFridge(user:string) {
  const {results}=await database().prepare('SELECT revision, day, payload, operation_id FROM kitchen_fridge_events WHERE user_id=? ORDER BY revision').bind(user)
    .all<{revision:number;day:string;payload:string;operation_id:string}>();
  let state=blankFridge();
  for(const row of results) {
    const data=JSON.parse(row.payload);
    if(row.revision===0) state=migrate(data as Stock[],row.day);
    else state=applyCommand(state,{revision:row.revision-1,opId:row.operation_id,command:data},row.day,true);
  }
  return state;
}
export async function writeFridge(user:string, request:Envelope) {
  const db=database(), payload=JSON.stringify(request.command), day=dayNow();
  async function replay(){
    const prior=await db.prepare('SELECT payload FROM kitchen_fridge_events WHERE user_id=? AND operation_id=?').bind(user,request.opId).first<{payload:string}>();
    if(prior && prior.payload!==payload)throw new HttpError(409,'同一次操作的数据已变化，请重新核对。');
    return !!prior;
  }
  if(await replay())return readFridge(user);
  const state=await readFridge(user);
  if(state.revision!==request.revision && await replay())return state;
  let next;
  try {next=applyCommand(state,request,day);}
  catch(e){if(e instanceof StockError)throw new HttpError(409,e.message);throw e;}
  // A unique next revision commits the complete business operation in one write.
  const result=await db.prepare('INSERT INTO kitchen_fridge_events(user_id,revision,operation_id,day,payload) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING')
    .bind(user,next.revision,request.opId,day,payload).run();
  if(result.meta.changes)return next;
  if(await replay())return readFridge(user);
  throw new HttpError(409,'另一台设备刚刚更新了冰箱，请按最新数量再确认。');
}
