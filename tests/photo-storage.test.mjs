import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const bundle = await build({ stdin: { contents: `export * from './lib/server/photo-storage';
  export { POST as upload } from './app/api/upload/route'; export { GET as image } from './app/api/image/route';`, resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm', plugins: [{ name: 'storage-boundaries', setup(b) {
    b.onResolve({ filter: /^(?:@\/lib\/server\/http|\.\/http)$/ }, () => ({ path: 'http', namespace: 'photo-fixture' }));
    b.onResolve({ filter: /^@vercel\/blob$/ }, () => ({ path: 'blob', namespace: 'photo-fixture' }));
    b.onLoad({ filter: /.*/, namespace: 'photo-fixture' }, args => ({ loader: 'js', contents: args.path === 'blob'
      ? `const f=globalThis.__photoFixture; export const get=(...a)=>f.get(...a),put=(...a)=>f.put(...a),del=(...a)=>f.del(...a),issueSignedToken=(...a)=>f.issueSignedToken(...a),presignUrl=(...a)=>f.presignUrl(...a);`
      : `const f=globalThis.__photoFixture; export const HttpError=f.HttpError,database=()=>f.db;
        export const imageUrl=k=>'/api/image?key='+encodeURIComponent(k),uploadKey=k=>{if(typeof k!=='string'||!/^images\\/[a-f0-9-]{36}\\.(jpg|png|webp)$/.test(k))throw new HttpError(400,'bad key');return k};
        export const requireUser=async r=>{const id=r.headers.get('cookie')?.match(/session=(owner|peer)/)?.[1];if(!id)throw new HttpError(401,'login required');return {id,name:id}};
        export const assertSameOrigin=r=>{if(r.headers.has('origin')&&r.headers.get('origin')!==new URL(r.url).origin)throw new HttpError(403,'origin')};
        export const readJson=async r=>{if(!r.headers.get('content-type')?.startsWith('application/json'))throw new HttpError(415,'json required');return r.json()};
        export const json=(body,status=200)=>Response.json(body,{status}),fail=e=>Response.json({error:e.message},{status:e instanceof HttpError?e.status:500});` }));
  } }] });
let fixtureId = 0;
const source = await readFile('public/images/dishes/tomato-eggs.webp');

async function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of ['0000_flippant_next_avengers.sql','0002_confirmed_meal.sql','0005_photo_upload_tickets.sql'])
    sqlite.exec(await readFile('drizzle/' + file, 'utf8'));
  t.after(() => sqlite.close());
  const state = { files: new Map(), calls: [], getGate: null, batchFailure: null };
  const wrap = (sql, values = []) => ({ sql, values, bind: (...args) => wrap(sql, args),
    async first() { return sqlite.prepare(sql).get(...values) || null; },
    async all() { return { results: sqlite.prepare(sql).all(...values) }; },
    async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } }; },
  });
  const db = { prepare: wrap, async batch(statements) {
    sqlite.exec('BEGIN');
    try {
      const results = [];
      for (const statement of statements) { results.push(await statement.run()); if (state.batchFailure === 'rollback') throw Error('database unavailable'); }
      sqlite.exec('COMMIT');
      if (state.batchFailure === 'response-lost') { state.batchFailure = null; throw Error('commit response lost'); }
      return results;
    } catch (e) { try { sqlite.exec('ROLLBACK'); } catch {} throw e; }
  } };
  globalThis.__photoFixture = { db, HttpError: class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } },
    async issueSignedToken(options) { state.calls.push(['issue', options]); return { clientSigningToken: 'server-only', delegationToken: 'fixture', validUntil: options.validUntil }; },
    async presignUrl(token, options) { state.calls.push(['sign', options]); return { presignedUrl: 'https://private-storage.test/put/' + options.pathname }; },
    async get(path, options) {
      state.calls.push(['get', path, options]);
      const file = state.files.get(path);
      if (!file) return null;
      const reply = { statusCode: 200, blob: { size: file.length, pathname: path }, stream: new Blob([file]).stream() };
      if (state.getGate) { const gate = state.getGate; state.getGate = null; await gate; }
      return reply;
    },
    async put(path, bytes, options) { state.calls.push(['put', path, options]); assert.equal(options.allowOverwrite, false); assert.equal(state.files.has(path), false); state.files.set(path, bytes); return { pathname: path }; },
    async del(path) { state.calls.push(['del', path]); state.files.delete(path); },
  };
  const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64') + '#' + ++fixtureId);
  const request = (body, user = 'owner') => new Request('https://kitchen.test/api/upload', { method: 'POST', headers: {
    'content-type': 'application/json', ...(user ? { cookie: 'session=' + user } : {}) }, body: JSON.stringify(body) });
  async function prepare(bytes = source) {
    const prepared = await api.preparePhoto('owner', { contentType: 'image/webp', size: bytes.length }, new AbortController().signal);
    const ticket = sqlite.prepare('SELECT * FROM kitchen_upload_tickets WHERE id=?').get(prepared.uploadId);
    state.files.set(ticket.staging_key, bytes);
    return { ...prepared, ticket };
  }
  return { api, state, sqlite, prepare, request, signal: () => new AbortController().signal };
}

test('presigned upload is constrained, private, and does not register an unverified image', async t => {
  const f = await fixture(t), prepared = await f.prepare();
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM kitchen_uploads').get().n, 0);
  const issue = f.state.calls.find(c => c[0] === 'issue')[1], sign = f.state.calls.find(c => c[0] === 'sign')[1];
  assert.deepEqual(issue.operations, ['put']); assert.deepEqual(issue.allowedContentTypes, ['image/webp']);
  assert.equal(issue.maximumSizeInBytes, 5 * 1024 * 1024); assert.match(issue.pathname, /^staging\//);
  assert.equal(sign.access, 'private'); assert.equal(sign.allowOverwrite, false); assert.equal(sign.addRandomSuffix, false);
  assert(!JSON.stringify(prepared).includes('server-only'));
  await assert.rejects(f.api.completePhoto('peer', prepared.uploadId, f.signal()), { status: 404 });
  assert.equal(f.state.calls.filter(c => c[0] === 'get').length, 0);
  const forged = new Request('https://kitchen.test/api/upload', { method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': 'owner' }, body: '{}' });
  assert.equal((await f.api.upload(forged)).status, 401);
});

test('5 MiB image completes via storage, replay is idempotent, and final file never has a browser PUT grant', async t => {
  const f = await fixture(t);
  const bytes = Buffer.alloc(f.api.MAX_PHOTO_BYTES); source.copy(bytes);
  bytes.write('JUNK', source.length); bytes.writeUInt32LE(bytes.length - source.length - 8, source.length + 4); bytes.writeUInt32LE(bytes.length - 8, 4);
  const prepared = await f.prepare(bytes), completed = await f.api.completePhoto('owner', prepared.uploadId, f.signal());
  const again = await f.api.completePhoto('owner', prepared.uploadId, f.signal());
  assert.deepEqual(again, completed); assert.match(completed.imageKey, /^images\//);
  assert.notEqual(completed.imageKey, prepared.ticket.staging_key);
  assert.equal(f.state.calls.filter(c => c[0] === 'put').length, 1);
  const registered = f.sqlite.prepare('SELECT * FROM kitchen_uploads').all();
  assert.equal(registered.length, 1); assert.equal(registered[0].bytes, 5 * 1024 * 1024); assert.equal(registered[0].user_id, 'owner');
  assert.equal(f.state.files.has(prepared.ticket.staging_key), false);
  assert.equal(f.state.files.has(completed.imageKey), true);
});

test('invalid bytes are removed and never become a diary image', async t => {
  const f = await fixture(t), prepared = await f.prepare(Buffer.alloc(100));
  await assert.rejects(f.api.completePhoto('owner', prepared.uploadId, f.signal()), { status: 415 });
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM kitchen_uploads').get().n, 0);
  assert.equal(f.sqlite.prepare('SELECT status FROM kitchen_upload_tickets').get().status, 'failed');
  assert.equal(f.state.files.size, 0);
});

test('CAS excludes simultaneous completion and an expired lease can recover without stale deletion', async t => {
  const f = await fixture(t), prepared = await f.prepare();
  let release; f.state.getGate = new Promise(resolve => { release = resolve; });
  const first = f.api.completePhoto('owner', prepared.uploadId, f.signal());
  while (!f.state.calls.some(c => c[0] === 'get')) await new Promise(resolve => setTimeout(resolve, 1));
  await assert.rejects(f.api.completePhoto('owner', prepared.uploadId, f.signal()), { status: 409 });
  f.sqlite.prepare("UPDATE kitchen_upload_tickets SET lease_expires_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second')").run();
  const recovered = await f.api.completePhoto('owner', prepared.uploadId, f.signal());
  release(); const stale = await first;
  assert.deepEqual(stale, recovered);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM kitchen_uploads').get().n, 1);
  assert.equal(f.state.files.size, 1); assert.equal(f.state.files.has(recovered.imageKey), true);
});

test('ambiguous commit result preserves the committed photo; a rolled-back write can retry', async t => {
  const f = await fixture(t), prepared = await f.prepare();
  f.state.batchFailure = 'response-lost';
  const committed = await f.api.completePhoto('owner', prepared.uploadId, f.signal());
  assert.equal(f.state.files.has(committed.imageKey), true);
  const second = await f.prepare(); f.state.batchFailure = 'rollback';
  await assert.rejects(f.api.completePhoto('owner', second.uploadId, f.signal()), { status: 503 });
  assert.equal(f.sqlite.prepare('SELECT status FROM kitchen_upload_tickets WHERE id=?').get(second.uploadId).status, 'pending');
  assert.equal(f.state.files.has(second.ticket.staging_key), true);
  f.state.batchFailure = null;
  const retried = await f.api.completePhoto('owner', second.uploadId, f.signal());
  assert.equal(f.state.files.has(retried.imageKey), true);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM kitchen_uploads').get().n, 2);
});

test('ticket expiration cleans abandoned uploads without deleting an active completion', async t => {
  const f = await fixture(t), active = await f.prepare();
  let release; f.state.getGate = new Promise(resolve => { release = resolve; });
  const completion = f.api.completePhoto('owner', active.uploadId, f.signal());
  while (!f.state.calls.some(c => c[0] === 'get')) await new Promise(resolve => setTimeout(resolve, 1));
  f.sqlite.prepare("UPDATE kitchen_upload_tickets SET expires_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE id=?").run(active.uploadId);
  await assert.rejects(f.api.completePhoto('owner', active.uploadId, f.signal()), { status: 409 });
  assert.equal(f.state.files.has(active.ticket.staging_key), true);
  release(); const saved = await completion; assert.equal(f.state.files.has(saved.imageKey), true);
  const abandoned = await f.prepare();
  f.sqlite.prepare("UPDATE kitchen_upload_tickets SET expires_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE id=?").run(abandoned.uploadId);
  await assert.rejects(f.api.completePhoto('owner', abandoned.uploadId, f.signal()), { status: 410 });
  assert.equal(f.state.files.has(abandoned.ticket.staging_key), false);
});

test('private photo is available only to its owner or through an existing community post', async t => {
  const f = await fixture(t), prepared = await f.prepare(), completed = await f.api.completePhoto('owner', prepared.uploadId, f.signal());
  const picture = user => f.api.image(new Request('https://kitchen.test' + completed.imageUrl, { headers: user ? { cookie: 'session=' + user } : {} }));
  assert.equal((await picture(null)).status, 401); assert.equal((await picture('peer')).status, 404);
  assert.equal((await picture('owner')).status, 200);
  f.sqlite.prepare("INSERT INTO kitchen_posts(id,user_id,author_name,title,body,image_key,visibility,created_at) VALUES ('shared','owner','饭友','晚餐','记录',?,'community',?)").run(completed.imageKey, new Date().toISOString());
  const shared = await picture('peer'); assert.equal(shared.status, 200);
  assert.deepEqual(Buffer.from(await shared.arrayBuffer()), source);
  assert.equal(shared.headers.get('cache-control'), 'private, no-store');
});
