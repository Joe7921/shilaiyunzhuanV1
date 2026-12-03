import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createKitchen,kitchenUserId} from './helpers/node-kitchen.mjs';

test('Node and libSQL preserve profiles, voting, diary permissions, sharing and deletion',async t=>{
  const source = `import * as kitchen from './app/api/kitchen/route';
    import {POST as estimate} from './app/api/estimate/route';
    import {GET as image} from './app/api/image/route';
    export {inspectImage} from './lib/server/images';
    export default {fetch(req){const name=new URL(req.url).pathname.slice(5);
      if(name==='kitchen')return req.method==='GET'?kitchen.GET(req):kitchen.POST(req);
      return ({estimate,image})[name](req)}}`;
  const fixture=await createKitchen({source});t.after(()=>fixture.dispose());
  const db=fixture.db;
  const req=(user,path,init={})=>fixture.dispatchFetch('https://kitchen.test'+path,init,user);
  const get=async(user,path)=>(await req(user,'/api/kitchen'+path)).json();
  async function post(user,body){
    const res=await req(user,'/api/kitchen',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    assert(res.ok,await res.clone().text());return res.json();
  }
  const mine='fixture-a',peer='fixture-b';
  assert.equal((await get(null,'?resource=me')).user,null);
  for(const query of ['?resource=posts&scope=mine','?resource=posts&scope=community','?resource=profile'])
    assert.equal((await req(null,'/api/kitchen'+query)).status,401);
  assert.equal((await get(mine,'?resource=me')).user.id,kitchenUserId(mine));
  await post(mine,{action:'save-profile',favorites:['season-yam-ribs']});
  await post(mine,{action:'save-profile',personality:'fresh'});
  assert.deepEqual(await get(mine,'?resource=profile'),{favorites:['season-yam-ribs'],personality:'fresh'});
  const poll=(await post(mine,{action:'create-poll',title:'测试晚餐',options:[{id:'season-yam-ribs',label:'山药排骨汤'},{id:'tomato-eggs',label:'番茄炒蛋'}]})).poll;
  for(const optionId of ['season-yam-ribs','tomato-eggs']){
    const result=(await post(peer,{action:'vote',id:poll.id,optionId})).poll;
    assert.equal(result.myVote,optionId);assert.equal(result.totalVotes,1);
  }
  assert.equal((await get(mine,'?resource=poll&id='+poll.id)).poll.totalVotes,1);
  const file=await readFile('public/images/dishes/tomato-eggs.webp');
  // The signed upload, validation, and Blob byte flow is covered by photo-storage.test.mjs.
  // Seed its verified DB result to exercise actual diary ownership and foreign keys here.
  const info=fixture.module.inspectImage(file),imageKey=`images/${crypto.randomUUID()}.${info.extension}`;
  const imageUrl='/api/image?key='+encodeURIComponent(imageKey);
  await db.prepare('INSERT INTO kitchen_uploads(key,user_id,mime,bytes,width,height,created_at) VALUES(?,?,?,?,?,?,?)')
    .bind(imageKey,kitchenUserId(mine),info.mime,file.length,info.width,info.height,new Date().toISOString()).run();
  const entry={action:'create-post',title:'测试晚餐',body:'试做记录',recipeId:'season-yam-ribs',imageKey,kcal:300};
  const priv=(await post(mine,{...entry,visibility:'private'})).post;
  assert.equal((await get(mine,'?resource=posts&scope=mine')).posts[0].id,priv.id);
  assert.equal((await get(peer,'?resource=posts&scope=community')).posts.length,0);
  assert.equal((await req(null,imageUrl)).status,401);
  assert.equal((await req(peer,imageUrl)).status,404);
  const pub=(await post(mine,{...entry,visibility:'community'})).post;
  assert.equal((await get(peer,'?resource=posts&scope=community')).posts[0].id,pub.id);
  assert.equal((await get(peer,'?resource=posts&scope=community')).posts[0].imageUrl,imageUrl);
  assert.equal((await req(peer,'/api/kitchen',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...entry,visibility:'private'})})).status,403);
  assert.equal((await req(peer,'/api/kitchen',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'delete-post',id:pub.id})})).status,404);
  assert.equal((await post(peer,{action:'toggle-like',id:pub.id})).likes,1);
  assert.equal((await post(peer,{action:'toggle-like',id:pub.id})).likes,0);
  const ai=await req(mine,'/api/estimate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({imageKey})});
  assert.equal(ai.status,400);assert.match(await ai.text(),/确认菜品/);
  const scanned=await post(mine,{...entry,visibility:'private',mealItems:[{id:'fdc-168878',amount:150}],kcal:999});
  assert.equal(scanned.post.kcal,195);assert.equal(scanned.post.mealEstimate.items[0].amount,150);
  assert.equal((await get(peer,'?resource=posts&scope=community')).posts.some(p=>p.id===scanned.post.id),false);
  await post(mine,{action:'delete-post',id:scanned.post.id});
  for(const {id} of [pub,priv])assert((await post(mine,{action:'delete-post',id})).success);
  assert.equal((await get(mine,'?resource=posts&scope=mine')).posts.length,0);
});

