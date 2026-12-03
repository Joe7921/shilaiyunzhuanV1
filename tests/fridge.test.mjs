import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
const model=await build({stdin:{contents:"export * from './lib/fridge/model';export {recipes} from './lib/recipes';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
const {blankFridge,applyCommand,envelope,usable,recipes}=await import('data:text/javascript;base64,'+Buffer.from(model.outputFiles[0].contents).toString('base64'));
const items=(amount,name='鸡蛋',unit='个')=>[{name,amount,unit}];
const buy=(rows)=>({kind:'purchase',source:'manual',items:rows});
test('reserve, revise, cancel and confirm by batch without converting pieces to grams',()=>{
  let s=blankFridge(),i=0;const change=command=>s=applyCommand(s,envelope.parse({opId:'op-'+ ++i,revision:s.revision,command}),'2026-12-03');
  change(buy([{...items(2)[0],expires:'2026-12-05'},...items(5),{...items(8)[0],expires:'2026-12-01'}]));
  change({kind:'reserve',taskId:'dinner',title:'炒蛋',servings:2,items:items(3)});
  assert.equal(s.lots[0].amount,2);assert.deepEqual(s.tasks[0].holds.map(h=>h.amount),[2,1]);
  assert.equal(usable(s,'2026-12-03')[0].amount,4);
  assert.throws(()=>change({kind:'reserve',taskId:'other',title:'汤',servings:1,items:items(5)}),/还缺/);
  assert.throws(()=>change({kind:'adjust',lotId:s.lots[0].id,remaining:1,reason:'丢弃'}),/预留/);
  assert.throws(()=>change({kind:'finish',taskId:'dinner',items:items(5,'鸡蛋','克')}),/还缺/);
  change({kind:'reserve',taskId:'dinner',title:'炒蛋',servings:1,items:items(2)});
  change({kind:'finish',taskId:'dinner',items:items(1)});
  assert.equal(s.lots[0].amount,1);assert.equal(s.entries.at(-1).delta,-1);
  change({kind:'reserve',taskId:'other',title:'汤',servings:1,items:items(2)});
  change({kind:'cancel',taskId:'other'});assert.equal(usable(s,'2026-12-03').reduce((a,b)=>a+b.amount,0),6);
});
test('expiry, incompatible units, cancellation, duplicate orders and actual quantities above the reservation',()=>{
 let state=blankFridge();let op=0;const day='2026-12-03';
 function change(c,date=day){state=applyCommand(state,envelope.parse({opId:'op'+ ++op,revision:state.revision,command:c}),date);}
 const tomatoes=(amount)=>items(amount,'番茄','克');
 const hash='1'.repeat(64);change({...buy([{name:'西红柿',amount:.8,unit:'千克',expires:'2026-12-09'}]),images:[hash]});
 assert.throws(()=>change({...buy(tomatoes(800)),images:[hash]}),/已经入库/);
 change({kind:'reserve',taskId:'soup',title:'汤',servings:2,items:tomatoes(300)});
 assert.equal(usable(state,day)[0].amount,500);
 change({kind:'finish',taskId:'soup',items:tomatoes(250)});assert.equal(usable(state,day)[0].amount,550);
 change({kind:'reserve',taskId:'lunch',title:'午餐',servings:1,items:tomatoes(100)});
 change({kind:'reserve',taskId:'dinner',title:'晚餐',servings:3,items:tomatoes(400)});
 assert.throws(()=>change({kind:'finish',taskId:'lunch',items:tomatoes(200)}),/还缺/);
 change({kind:'finish',taskId:'lunch',items:tomatoes(140)});assert.equal(usable(state,day)[0].amount,10);
 assert.throws(()=>change({kind:'finish',taskId:'dinner',items:tomatoes(300)},'2026-12-10'),/还缺/);
 change({kind:'cancel',taskId:'dinner'},'2026-12-10');assert.equal(usable(state,'2026-12-10').length,0);
 assert.throws(()=>change({kind:'finish',taskId:'dinner',items:[]}),/已经结束/);
});
const api=await build({stdin:{contents:"import * as stock from './app/api/fridge/route';import * as draft from './app/api/fridge/draft/route';import * as chat from './app/api/recipe-chat/route';export default {fetch(r){const p=new URL(r.url).pathname;return p==='/chat'?chat.POST(r):p==='/draft'?draft.POST(r):r.method==='GET'?stock.GET(r):stock.POST(r)}}",resolveDir:process.cwd()},bundle:true,external:['cloudflare:workers','node:buffer'],platform:'browser',format:'esm',write:false,define:{'import.meta.env.DEV':'false'}});
test('D1 migration, account isolation, atomic reservation race, replay and fresh chat reads',async t=>{
 const calls=[];
 const mf=new Miniflare({modules:true,script:api.outputFiles[0].text,compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],bindings:{AI_ROUTES:JSON.stringify({'recipe.chat':{provider:'test',model:'chat'},'fridge.import':{provider:'test',model:'vision'}}),AI_PROVIDERS:JSON.stringify({test:{baseURL:'https://test.invalid/v1',apiKeyEnv:'TEST_KEY'}}),TEST_KEY:'fixture'},outboundService:async req=>{const b=await req.json();calls.push(b);return Response.json({choices:[{message:{content:b.model==='vision'?JSON.stringify({items:[{name:'鸡蛋',amount:2,unit:'个',evidence:'可见两个'}]}):'测试模型答复'}}]});}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 async function migrate(name){const sql=await readFile('drizzle/'+name,'utf8');for(const snippet of sql.split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.prepare(snippet).run();}
 await migrate('0000_flippant_next_avengers.sql');await migrate('0001_kitchen_planner.sql');
 await db.prepare("INSERT INTO kitchen_planner_state(user_id,section,revision,data,updated_at) VALUES('anna','pantry',1,?,'2026-12-03')").bind(JSON.stringify([{id:'old',name:'西红柿',amount:1,unit:'千克',expires:''}])).run();
 await migrate('0003_my_fridge.sql');
 const req=(p,user,body)=>mf.dispatchFetch('https://kitchen.test'+p,{method:body?'POST':'GET',headers:{'content-type':'application/json',...(user?{'oai-authenticated-user-id':user}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const post=(opId,revision,command)=>req('/fridge','anna',{opId,revision,command});
 let s=await (await req('/fridge','anna')).json();assert.equal(s.lots[0].amount,1000);assert.equal(s.lots[0].name,'番茄');
 assert.equal((await req('/fridge',null)).status,401);assert.equal((await (await req('/fridge','bob')).json()).lots.length,0);
 const recipe=recipes.find(r=>r.id==='tomato-eggs');const rows=recipe.ingredients.filter(r=>r.name!=='番茄');
 assert.equal((await post('buy',0,buy(rows))).status,200);assert.equal((await post('buy',0,buy(rows))).status,200);
 assert.equal((await post('buy',0,buy(items(9)))).status,409);
 const input={messages:[{role:'user',content:'按冰箱做两人份'}],preferences:{vegetarian:false,excluded:[],maxTime:0},fridge:{enabled:true,items:items(999,'伪造库存','克')}};
 assert.equal((await req('/chat','bob',input)).status,422);
 assert.equal((await req('/chat','anna',input)).status,200);const message=JSON.stringify(calls.at(-1).messages);assert.match(message,/可用食材齐全/);assert.doesNotMatch(message,/伪造库存/);
 const plan=taskId=>({kind:'reserve',taskId,title:'炒蛋',servings:2,items:recipe.ingredients});
 const race=await Promise.all([post('reserve-a',1,plan('first')),post('reserve-b',1,plan('second'))]);assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
 s=await (await req('/fridge','anna')).json();const task=s.tasks[0];assert.equal(s.revision,2);
 await req('/chat','anna',input);assert.doesNotMatch(calls.at(-1).messages[1].content.split('人份：')[1].split('\n')[0],/鸡蛋/);
 const done={kind:'finish',taskId:task.id,items:items(1)};await post('done',2,done);s=await (await post('done',2,done)).json();
 assert.equal(s.revision,3);assert.equal(s.entries.filter(e=>e.reason==='做完 炒蛋').length,1);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFYQAAAAASUVORK5CYII=','base64');
 for(const source of ['photo','order']){const r=await mf.dispatchFetch('https://kitchen.test/draft?source='+source,{method:'POST',headers:{'oai-authenticated-user-id':'anna','content-type':'image/png'},body:png});assert.equal(r.status,200);assert.equal((await r.json()).items[0].amount,2);assert.equal(calls.at(-1).model,'vision');}
 assert.equal((await (await req('/fridge','anna')).json()).revision,3);
});


test('lost purchase response can be reconciled after a reload using the original operation id',async t=>{
  const buildClient=await build({entryPoints:['lib/fridge/client.ts'],bundle:true,platform:'browser',format:'esm',write:false});
  const url='data:text/javascript;base64,'+Buffer.from(buildClient.outputFiles[0].contents).toString('base64');
  const values=new Map(),calls=[];
  const old=new Map(['fetch','sessionStorage','window'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  t.after(()=>{for(const [key,desc] of old){if(desc)Object.defineProperty(globalThis,key,desc);else delete globalThis[key];}});
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
    getItem:key=>values.get(key)||null,setItem:(key,v)=>values.set(key,v),removeItem:key=>values.delete(key)}});
  Object.defineProperty(globalThis,'window',{configurable:true,value:new EventTarget()});
  let lost=true;
  globalThis.fetch=async(_url,opts)=>{calls.push(JSON.parse(opts.body));if(lost){lost=false;throw new TypeError('response lost after commit');}
    return Response.json({...blankFridge(),revision:1});};
  const first=await import(url+'#before'),command=buy(items(3));
  await assert.rejects(first.saveFridge('anna',0,'original-purchase',command),/lost/);
  const again=await import(url+'#after');
  assert.equal(again.pendingFridge('anna').opId,'original-purchase');assert.equal(again.pendingFridge('bob'),null);
  await assert.rejects(again.saveFridge('anna',1,'unrelated',buy(items(4))),/上次库存/);
  await again.saveFridge('anna',1,'retry-id',command);
  assert.deepEqual(calls[1],calls[0]);assert.equal(again.pendingFridge('anna'),null);
});
