import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createKitchen } from './helpers/node-kitchen.mjs';

const source = `
import {getUser,requireUser} from './lib/server/http';
export {getUser,requireUser};
export {safeReturnPath} from './lib/server/auth-paths';
export {getAuthOptions,verifiedDescopeProfile} from './lib/server/auth-options';
export default {fetch: async request => Response.json({user:await getUser(request)})};
`;
let caseNumber = 0;
async function fixture(t) {
  const kitchen = await createKitchen({source:source + '\nexport const __identityCase=' + caseNumber++ + ';'});
  t.after(() => kitchen.dispose());
  return kitchen;
}
const forged = {'oai-authenticated-user-id':'legacy-owner','oai-authenticated-user-email':'owner@example.test'};
const url = 'https://kitchen.test/api/kitchen?resource=me';

test('browser identity headers cannot authenticate a signed-out caller', async t => {
  const kitchen = await fixture(t);
  assert.deepEqual(await (await kitchen.dispatchFetch(url,{headers:forged})).json(),{user:null});
  await assert.rejects(kitchen.run(() => kitchen.module.requireUser(new Request(url,{headers:forged}))), e => e.status === 401);
});

test('verified database account uses the Descope subject namespace and does not claim old records', async t => {
  const kitchen = await fixture(t);
  await kitchen.db.prepare('INSERT INTO kitchen_profiles(user_id,favorites,updated_at) VALUES(?,?,?)').bind('legacy-owner','[]',new Date().toISOString()).run();
  const response = await kitchen.dispatchFetch(url,{headers:forged},{id:'new-subject',name:'小厨'});
  assert.deepEqual((await response.json()).user,{id:'descope:new-subject',name:'小厨'});
  assert.equal((await kitchen.db.prepare('SELECT COUNT(*) AS n FROM kitchen_identity_links').first()).n,0);
  await kitchen.db.prepare('INSERT INTO kitchen_identity_links(provider,subject,user_id,created_at) VALUES(?,?,?,?)')
    .bind('descope','new-subject','legacy-owner',new Date().toISOString()).run();
  assert.equal((await (await kitchen.dispatchFetch(url,{},'new-subject')).json()).user.id,'legacy-owner');
});

test('unverified and mismatched database email cannot access kitchen data', async t => {
  const kitchen = await fixture(t);
  assert.equal((await (await kitchen.dispatchFetch(url,{}, {id:'unverified',verified:false})).json()).user,null);
  assert.ok((await (await kitchen.dispatchFetch(url,{},'verified')).json()).user);
  assert.equal((await (await kitchen.dispatchFetch(url,{}, {id:'verified',email:'different@example.test'})).json()).user,null);
});

test('public kitchen identity does not expose the email address', async t => {
  const kitchen = await fixture(t);
  assert.deepEqual((await (await kitchen.dispatchFetch(url,{}, {id:'private',name:'owner@example.test'})).json()).user,
    {id:'descope:private',name:'饭友'});
});

test('return paths preserve app navigation and reject external hosts and authentication loops', async t => {
  const kitchen=await fixture(t),safe=kitchen.module.safeReturnPath;
  assert.equal(safe('/?meal=dinner#home/chat'),'/?meal=dinner#home/chat');
  for(const value of [null,'','https://elsewhere.test/','//elsewhere.test/','/\\elsewhere.test/',
    '/signin-with-chatgpt?return_to=/','/signout-with-chatgpt/','/callback','/sign-in','/SIGN-IN',
    '/%73ign-in','/%2573ign-in','/%2f%2felsewhere.test','/api/auth/signin/descope','/\ninvalid'])
    assert.equal(safe(value),'/',String(value));
});

test('provider configuration requires verified claims and hides tokens in the browser session', async t => {
  const kitchen=await fixture(t),options=kitchen.module.getAuthOptions(),provider=options.providers[0];
  assert.equal(options.session.strategy,'database');
  assert.deepEqual(provider.checks,['pkce','state','nonce']);
  assert.equal(provider.client.token_endpoint_auth_method,'none');
  for(const profile of [{sub:'subject',email:'a@example.test',email_verified:false},{sub:'subject',email:'a@example.test',email_verified:'true'},{email:'a@example.test',email_verified:true}])
    assert.equal(kitchen.module.verifiedDescopeProfile(profile),null);
  const session=await options.callbacks.session({session:{expires:new Date().toISOString(),access_token:'hidden',refresh_token:'hidden'},
    user:{id:'auth-user',email:'a@example.test',name:'小厨',image:null,emailVerified:new Date(),id_token:'hidden'}});
  assert.deepEqual(Object.keys(session).sort(),['expires','user']);
  assert.deepEqual(Object.keys(session.user).sort(),['email','id','image','name']);
});

test('real AuthHandler persists first OAuth verification and database logout invalidates the session', async t => {
  const kitchen=await fixture(t),require=createRequire(import.meta.url),sdk=dirname(require.resolve('next-auth'));
  const oauth=require(join(sdk,'core/lib/oauth/callback.js')),original=oauth.default;
  t.after(()=>{oauth.default=original;});
  // Only the external OIDC transport is a fixture. AuthHandler owns callback order,
  // provider profile mapping, official Adapter writes, event dispatch and sessions.
  oauth.default=async({options})=>{
    const raw={sub:'first-oidc-subject',email:'first@example.test',email_verified:true,name:'首位饭友'};
    const account={provider:'descope',providerAccountId:raw.sub,type:'oauth',access_token:'fixture-access',refresh_token:'fixture-refresh',id_token:'fixture-id'};
    const profile=await options.provider.profile(raw,{});
    assert.equal(profile.email_verified,undefined);
    return {OAuthProfile:raw,profile,account,cookies:[]};
  };
  const {AuthHandler}=require(join(sdk,'core/index.js'));
  const response=await AuthHandler({options:kitchen.module.getAuthOptions(),req:new Request('https://kitchen.test/api/auth/callback/descope')});
  assert.equal(response.redirect,'https://kitchen.test');
  const row=await kitchen.db.prepare('SELECT id,email,email_verified FROM auth_users WHERE email=?').bind('first@example.test').first();
  assert.ok(row.email_verified>0,'v4 must not leave the first OAuth user with emailVerified:null');
  const cookie=response.cookies.find(cookie=>cookie.name.endsWith('session-token'));
  assert.ok(cookie);
  const authCookie=cookie.name+'='+cookie.value;
  const session=await AuthHandler({options:kitchen.module.getAuthOptions(),req:new Request('https://kitchen.test/api/auth/session',{headers:{cookie:authCookie}})});
  assert.equal(session.body.user.id,row.id);
  assert.doesNotMatch(JSON.stringify(session.body),/fixture-access|fixture-refresh|fixture-id|sessionToken|access_token|refresh_token|id_token/);
  const csrf=await AuthHandler({options:kitchen.module.getAuthOptions(),req:new Request('https://kitchen.test/api/auth/csrf',{headers:{cookie:authCookie}})});
  const cookieHeader=[authCookie,...csrf.cookies.map(cookie=>cookie.name+'='+cookie.value)].join('; ');
  const logout=await AuthHandler({options:kitchen.module.getAuthOptions(),req:new Request('https://kitchen.test/api/auth/signout',{
    method:'POST',headers:{cookie:cookieHeader,'content-type':'application/json'},body:JSON.stringify({csrfToken:csrf.body.csrfToken,callbackUrl:'https://kitchen.test/'})})});
  assert.ok(logout.redirect);
  assert.equal(await kitchen.module.getAuthOptions().adapter.getSessionAndUser(cookie.value),null);
});
