import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, copyFile, writeFile, appendFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createClient } from '@libsql/client';
import { migrateDatabase, splitMigration, validateLegacySnapshot } from '../scripts/migrate-vercel.mjs';

const columns = {
  kitchen_likes: ['post_id', 'user_id', 'active', 'created_at'],
  kitchen_pitfalls: ['recipe_id', 'user_id', 'topic', 'updated_at'],
  kitchen_planner_state: ['user_id', 'section', 'data', 'revision', 'updated_at'],
  kitchen_polls: ['id', 'user_id', 'title', 'options', 'created_at'],
  kitchen_posts: ['id', 'user_id', 'author_name', 'title', 'body', 'image_key', 'recipe_id', 'kcal', 'visibility', 'created_at', 'meal_estimate'],
  kitchen_profiles: ['user_id', 'favorites', 'personality', 'updated_at'],
  kitchen_uploads: ['key', 'user_id', 'mime', 'bytes', 'width', 'height', 'created_at'],
  kitchen_votes: ['poll_id', 'user_id', 'option_id', 'updated_at'],
};
const profile = user_id => ({ user_id, favorites: '["tomato-eggs"]', personality: 'fixture', updated_at: '2026-12-04T00:00:00.000Z' });
function fixture() {
  return { projectId: 'appgprj_6b0797f4663c81918f1fbc28eb7b17dc', sourceUrl: 'https://shilai-yunzhuan.joe7921.chatgpt.site',
    exportedAt: '2026-12-04T00:00:00.000Z', binding: 'DB',
    tables: Object.fromEntries(Object.entries(columns).map(([table, fields]) => [table, { columns: fields, rows: table === 'kitchen_profiles' ? [profile('legacy-owner')] : [] }])) };
}

async function setup(t, snapshot = fixture()) {
  const folder = await mkdtemp(join(tmpdir(), 'food-vercel-migrate-'));
  const directory = join(folder, 'drizzle'); await mkdir(directory);
  for (const name of (await readdir('drizzle')).filter(name => /^\d{4}_.+\.sql$/.test(name))) await copyFile(resolve('drizzle', name), join(directory, name));
  const client = createClient({ url: 'file::memory:', intMode: 'number' });
  t.after(async () => {
    client.close();
    await rm(folder, { recursive: true, force: true });
  });
  const bytes = Buffer.from(JSON.stringify(snapshot));
  const snapshotPath = join(folder, 'raw-export.json'); await writeFile(snapshotPath, bytes);
  const options = { directory, snapshotPath, expectedSha256: createHash('sha256').update(bytes).digest('hex'),
    expectedCounts: Object.fromEntries(Object.entries(snapshot.tables).map(([name, table]) => [name, table.rows.length])) };
  return { client, options, directory, snapshotPath };
}

test('all real migrations import the complete approved snapshot once without assigning a new account', async t => {
  const { client, options } = await setup(t);
  const first = await migrateDatabase(client, options);
  assert(first.applied.includes('0000_flippant_next_avengers.sql'));
  assert(first.applied.includes('0003_my_fridge.sql'));
  assert.equal(first.legacy.inserted, 1);
  const rows = await client.execute('SELECT user_id,favorites,personality FROM kitchen_profiles');
  assert.equal(rows.rows.length, 1); assert.equal(rows.rows[0].user_id, 'legacy-owner');
  assert.equal((await client.execute("SELECT COUNT(*) AS n FROM kitchen_profiles WHERE user_id='new-registration'")).rows[0].n, 0);
  const again = await migrateDatabase(client, options);
  assert.deepEqual(again.applied, []); assert.equal(again.legacy.inserted, 0); assert.equal(again.legacy.verified, true);
  assert.equal((await client.execute('SELECT COUNT(*) AS n FROM kitchen_profiles')).rows[0].n, 1);
  assert.equal((await client.execute('PRAGMA foreign_key_check')).rows.length, 0);
});

test('a legacy pantry is imported before 0003 and guarded afterward', async t => {
  const snapshot = fixture();
  const payload = JSON.stringify([{ id: 'old-stock', name: '鸡蛋', amount: 2, unit: '个', expires: '' }]);
  snapshot.tables.kitchen_planner_state.rows.push({ user_id: 'legacy-owner', section: 'pantry', data: payload, revision: 1, updated_at: '2026-12-04T00:00:00.000Z' });
  const { client, options } = await setup(t, snapshot);
  await migrateDatabase(client, options);
  const event = (await client.execute('SELECT user_id,revision,operation_id,payload FROM kitchen_fridge_events')).rows[0];
  assert.equal(event.user_id, 'legacy-owner'); assert.equal(event.revision, 0); assert.equal(event.operation_id, 'legacy'); assert.equal(event.payload, payload);
  await assert.rejects(client.execute("UPDATE kitchen_planner_state SET data='[]' WHERE section='pantry'"), /fridge_migrated/);
  assert.equal((await migrateDatabase(client, options)).legacy.verified, true);
});

test('Descope migration preserves existing identity ownership and enforces provider and account constraints', async t => {
  const { client, options, directory } = await setup(t);
  const path = join(directory, '0006_descope_auth.sql');
  const sql = await readFile(path);
  await unlink(path);
  await migrateDatabase(client, options);
  await client.execute("INSERT INTO kitchen_identity_links VALUES('clerk','old-sub','legacy-owner','2026-12-04')");
  await writeFile(path, sql);
  const migrated = await migrateDatabase(client, options);
  assert.deepEqual(migrated.applied, ['0006_descope_auth.sql']);
  assert.equal(migrated.legacy.verified, true);
  assert.equal((await client.execute("SELECT user_id FROM kitchen_identity_links WHERE provider='clerk' AND subject='old-sub'")).rows[0].user_id, 'legacy-owner');
  await client.execute("INSERT INTO kitchen_identity_links VALUES('descope','new-sub','legacy-owner','2026-12-04')");
  await assert.rejects(client.execute("INSERT INTO kitchen_identity_links VALUES('unknown','sub','someone','2026-12-04')"), /CHECK/);
  await assert.rejects(client.execute("INSERT INTO kitchen_identity_links VALUES('descope','other-sub','legacy-owner','2026-12-04')"), /UNIQUE/);
  await assert.rejects(client.execute("INSERT INTO auth_sessions VALUES('session','missing-user',9999999999999)"), /FOREIGN KEY/);
  await client.execute("INSERT INTO auth_users(id,email,email_verified) VALUES('auth-user','fixture@example.invalid',1796342400000)");
  await client.execute("INSERT INTO auth_sessions VALUES('session','auth-user',9999999999999)");
  await client.execute("DELETE FROM auth_users WHERE id='auth-user'");
  assert.equal((await client.execute('SELECT COUNT(*) AS n FROM auth_sessions')).rows[0].n, 0);
  assert.equal((await client.execute('PRAGMA foreign_key_check')).rows.length, 0);
});

test('changed applied SQL is rejected, and a failing migration rolls back its schema and ledger', async t => {
  const { client, options, directory } = await setup(t);
  await migrateDatabase(client, options);
  const file = join(directory, '0002_confirmed_meal.sql'), original = await readFile(file);
  await appendFile(file, '\n-- changed after execution');
  await assert.rejects(migrateDatabase(client, options), /checksum/);
  await writeFile(file, original);
  await writeFile(join(directory, '9999_atomic_failure.sql'), 'CREATE TABLE atomic_probe(id TEXT);\n--> statement-breakpoint\nINSERT INTO nonexistent_table VALUES(1);');
  await assert.rejects(migrateDatabase(client, options));
  assert.equal((await client.execute("SELECT name FROM sqlite_master WHERE name='atomic_probe'")).rows.length, 0);
  assert.equal((await client.execute("SELECT name FROM kitchen_schema_migrations WHERE name='9999_atomic_failure.sql'")).rows.length, 0);
});

test('incomplete projections, unapproved counts and SHA mismatch fail before any schema write', async t => {
  const snapshot = fixture(); delete snapshot.tables.kitchen_uploads;
  assert.throws(() => validateLegacySnapshot(snapshot), /eight/);
  const partial = fixture(); partial.tables.kitchen_profiles.columns = ['user_id'];
  assert.throws(() => validateLegacySnapshot(partial), /projection/);
  const extra = fixture(); extra.tables.kitchen_profiles.rows.push(profile('other'));
  assert.throws(() => validateLegacySnapshot(extra), /count/);
  const { client, options } = await setup(t);
  await assert.rejects(migrateDatabase(client, { ...options, expectedSha256: '0'.repeat(64) }), /SHA256/);
  assert.equal((await client.execute("SELECT name FROM sqlite_master WHERE name='kitchen_schema_migrations'")).rows.length, 0);
});

test('reimport never overwrites changed rows and a partial conflicting import rolls back', async t => {
  const { client, options } = await setup(t);
  await migrateDatabase(client, options);
  await client.execute("UPDATE kitchen_profiles SET personality='changed-by-user' WHERE user_id='legacy-owner'");
  await assert.rejects(migrateDatabase(client, options), /differs/);
  assert.equal((await client.execute('SELECT personality FROM kitchen_profiles')).rows[0].personality, 'changed-by-user');
  const snapshot = fixture(); snapshot.tables.kitchen_profiles.rows.push(profile('conflict'));
  const other = await setup(t, snapshot);
  await migrateDatabase(other.client, { directory: other.directory });
  await other.client.execute("INSERT INTO kitchen_profiles(user_id,personality,updated_at) VALUES('conflict','existing','2026-12-04')");
  await assert.rejects(migrateDatabase(other.client, other.options), /differs/);
  const unchanged = await other.client.execute('SELECT user_id FROM kitchen_profiles');
  assert.deepEqual(unchanged.rows.map(row => row.user_id), ['conflict']);
  assert.equal((await other.client.execute('SELECT COUNT(*) AS n FROM kitchen_legacy_imports')).rows[0].n, 0);
});

test('statement breakpoints preserve the complete SQLite trigger body', () => {
  const sql = "CREATE TABLE demo(id TEXT);\n--> statement-breakpoint\nCREATE TRIGGER guard BEFORE INSERT ON demo BEGIN SELECT RAISE(ABORT,'guard'); END;";
  assert.equal(splitMigration(sql).length, 2);
  assert(splitMigration(sql)[1].endsWith("RAISE(ABORT,'guard'); END;"));
});

test('a real file database preserves migrated data after the process exits and a fresh process reopens it', async t => {
  const { directory, options } = await setup(t);
  const url = pathToFileURL(join(directory, 'persisted.db')).href;
  const moduleUrl = pathToFileURL(resolve('scripts/migrate-vercel.mjs')).href;
  const libsqlUrl = import.meta.resolve('@libsql/client');
  const prelude = `import {createClient} from ${JSON.stringify(libsqlUrl)}; import {migrateDatabase} from ${JSON.stringify(moduleUrl)}; const client=createClient({url:${JSON.stringify(url)},intMode:'number'});`;
  const run = promisify(execFile);
  // Process boundaries release native SQLite handles before Windows deletes the fixture folder.
  await run(process.execPath, ['--input-type=module', '-e', prelude + `try {await migrateDatabase(client,${JSON.stringify(options)});} finally {client.close();}`]);
  const reopened = await run(process.execPath, ['--input-type=module', '-e', prelude
    + `try {const result=await migrateDatabase(client,${JSON.stringify(options)}); const row=await client.execute('SELECT COUNT(*) AS n FROM kitchen_profiles'); console.log(JSON.stringify({count:row.rows[0].n,changes:result.applied.length,verified:result.legacy.verified}));} finally {client.close();}`]);
  assert.deepEqual(JSON.parse(reopened.stdout), { count: 1, changes: 0, verified: true });
});
