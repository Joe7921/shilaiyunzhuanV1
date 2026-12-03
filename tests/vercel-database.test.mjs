import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { build } from 'esbuild';

const compiled = await build({ entryPoints: ['lib/server/database.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'real-libsql-client', setup(builder) {
    builder.onResolve({ filter: /^@libsql\/client$/ }, () => ({ path: import.meta.resolve('@libsql/client'), external: true }));
  } }],
});
const { createDatabase, database } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));

async function localDatabase(t) {
  const client = createClient({ url: 'file::memory:', intMode: 'number' });
  t.after(() => client.close());
  return { client, db: createDatabase(client) };
}

test('real libSQL preserves JSON scalars and exact changes for conditional writes', async t => {
  const { db } = await localDatabase(t);
  await db.prepare('CREATE TABLE sample(id TEXT PRIMARY KEY, amount REAL, flag INTEGER, optional TEXT, payload TEXT)').run();
  const query = db.prepare('INSERT INTO sample VALUES(?,?,?,?,?)');
  const saved = await query.bind('one', 1.25, true, null, JSON.stringify({ count: 2, active: false })).run();
  assert.equal(saved.meta.changes, 1);
  assert.equal((await db.prepare('INSERT INTO sample(id) VALUES(?) ON CONFLICT DO NOTHING').bind('one').run()).meta.changes, 0);
  assert.equal((await db.prepare('UPDATE sample SET amount=5 WHERE id=? AND amount=?').bind('one', 9).run()).meta.changes, 0);
  const expected = { id: 'one', amount: 1.25, flag: 1, optional: null, payload: '{"count":2,"active":false}' };
  assert.deepEqual(await db.prepare('SELECT * FROM sample').first(), expected);
  const all = await db.prepare('SELECT * FROM sample').all();
  assert.deepEqual(JSON.parse(JSON.stringify(all)).results, [expected]);
  assert.equal(all.meta.changes, 0);
  assert.equal(await db.prepare('SELECT * FROM sample').first('flag'), 1);
  assert.equal(await db.prepare('SELECT * FROM sample WHERE id=?').bind('absent').first(), null);
  await assert.rejects(db.prepare('SELECT * FROM sample').first('missing'), /column/);
  assert.equal((await db.prepare('DELETE FROM sample').run()).meta.changes, 1);
});

test('real libSQL rolls an entire write batch back on constraint failure', async t => {
  const { client, db } = await localDatabase(t);
  await db.prepare('CREATE TABLE account(id TEXT PRIMARY KEY, amount INTEGER NOT NULL CHECK(amount>=0))').run();
  await db.prepare('INSERT INTO account VALUES(?,?)').bind('original', 10).run();
  await assert.rejects(db.batch([
    db.prepare('UPDATE account SET amount=amount-5 WHERE id=?').bind('original'),
    db.prepare('INSERT INTO account VALUES(?,?)').bind('invalid', -1),
  ]));
  assert.equal(await db.prepare('SELECT amount FROM account').first('amount'), 10);
  assert.equal(await db.prepare('SELECT * FROM account WHERE id=?').bind('invalid').first(), null);
  const committed = await db.batch([
    db.prepare('UPDATE account SET amount=amount-3 WHERE id=?').bind('original'),
    db.prepare('INSERT INTO account VALUES(?,?)').bind('second', 3),
  ]);
  assert.deepEqual(committed.map(value => value.meta.changes), [1, 1]);
  await assert.rejects(db.batch([createDatabase(client).prepare('SELECT 1')]), /belong/);
});

test('bindings reject lossy numbers and undefined, and binary results remain JSON serializable', async t => {
  const { db } = await localDatabase(t);
  const statement = db.prepare('SELECT ? AS value');
  for (const value of [undefined, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 9007199254740992n, {}, []])
    assert.throws(() => statement.bind(value), TypeError);
  assert.equal(await statement.bind(false).first('value'), 0);
  assert.equal(await statement.bind(42n).first('value'), 42);
  assert.deepEqual(await statement.bind(new Uint8Array([1, 128, 255])).first('value'), [1, 128, 255]);
});

test('unique fridge revisions return one winner and a zero-change loser', async t => {
  const { db } = await localDatabase(t);
  await db.prepare('CREATE TABLE revisions(user_id TEXT, revision INTEGER, operation_id TEXT, PRIMARY KEY(user_id,revision), UNIQUE(user_id,operation_id))').run();
  const insert = db.prepare('INSERT INTO revisions VALUES(?,?,?) ON CONFLICT DO NOTHING');
  const results = await Promise.all([insert.bind('owner', 1, 'a').run(), insert.bind('owner', 1, 'b').run()]);
  assert.deepEqual(results.map(value => value.meta.changes).sort(), [0, 1]);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM revisions').first('n'), 1);
});

test('a closed cached client is recreated before the next database operation', async t => {
  const saved = new Map(['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN'].map(key => [key, process.env[key]]));
  process.env.TURSO_DATABASE_URL = 'file::memory:';
  delete process.env.TURSO_AUTH_TOKEN;
  t.after(() => {
    database().client.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  });
  const first = database();
  await first.prepare('CREATE TABLE previous_connection(id TEXT)').run();
  first.client.close();
  const reopened = database();
  assert.notEqual(reopened.client, first.client);
  assert.equal(reopened.client.closed, false);
  assert.equal(await reopened.prepare('SELECT 1 AS ready').first('ready'), 1);
});
