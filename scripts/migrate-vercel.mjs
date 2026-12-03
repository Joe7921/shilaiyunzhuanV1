import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createClient } from '@libsql/client';

export const APPROVED_SNAPSHOT_SHA256 = '5ad4cde33028dcae80ddc0d20cdcde60ee9acc3e7974df1cd287917be211b2bb';
export const APPROVED_COUNTS = Object.freeze({ kitchen_likes: 0, kitchen_pitfalls: 0, kitchen_planner_state: 0,
  kitchen_polls: 0, kitchen_posts: 0, kitchen_profiles: 1, kitchen_uploads: 0, kitchen_votes: 0 });
const SOURCE_PROJECT = 'appgprj_6b0797f4663c81918f1fbc28eb7b17dc';
const SOURCE_ORIGIN = 'https://shilai-yunzhuan.joe7921.chatgpt.site';
const definitions = {
  kitchen_uploads: { columns: ['key', 'user_id', 'mime', 'bytes', 'width', 'height', 'created_at'], pk: ['key'], numbers: ['bytes', 'width', 'height'] },
  kitchen_profiles: { columns: ['user_id', 'favorites', 'personality', 'updated_at'], pk: ['user_id'], nullable: ['personality'] },
  kitchen_polls: { columns: ['id', 'user_id', 'title', 'options', 'created_at'], pk: ['id'] },
  kitchen_posts: { columns: ['id', 'user_id', 'author_name', 'title', 'body', 'image_key', 'recipe_id', 'kcal', 'visibility', 'created_at', 'meal_estimate'],
    pk: ['id'], numbers: ['kcal'], nullable: ['image_key', 'recipe_id', 'kcal', 'meal_estimate'] },
  kitchen_likes: { columns: ['post_id', 'user_id', 'active', 'created_at'], pk: ['post_id', 'user_id'], numbers: ['active'] },
  kitchen_votes: { columns: ['poll_id', 'user_id', 'option_id', 'updated_at'], pk: ['poll_id', 'user_id'] },
  kitchen_pitfalls: { columns: ['recipe_id', 'user_id', 'topic', 'updated_at'], pk: ['recipe_id', 'user_id', 'topic'] },
  kitchen_planner_state: { columns: ['user_id', 'section', 'data', 'revision', 'updated_at'], pk: ['user_id', 'section'], numbers: ['revision'] },
};
const tableNames = Object.keys(definitions);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sameKeys = (object, keys) => record(object) && Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
const identical = (left, right) => JSON.stringify(left) === JSON.stringify(right);
export class MigrationError extends Error {}
const reject = message => { throw new MigrationError(message); };

/** Validate the complete raw Sites export, never a hand-picked row projection. */
export function validateLegacySnapshot(snapshot, { expectedCounts = APPROVED_COUNTS } = {}) {
  if (!sameKeys(snapshot, ['projectId', 'sourceUrl', 'exportedAt', 'binding', 'tables'])
      || snapshot.projectId !== SOURCE_PROJECT || snapshot.binding !== 'DB'
      || typeof snapshot.sourceUrl !== 'string' || typeof snapshot.exportedAt !== 'string'
      || !Number.isFinite(Date.parse(snapshot.exportedAt))) reject('Legacy snapshot metadata is invalid.');
  let source;
  try { source = new URL(snapshot.sourceUrl); } catch { reject('Legacy snapshot source is invalid.'); }
  if (source.origin !== SOURCE_ORIGIN || source.username || source.password || source.search || source.hash)
    reject('Legacy snapshot source is invalid.');
  if (!sameKeys(snapshot.tables, tableNames) || !sameKeys(expectedCounts, tableNames)) reject('Legacy snapshot must contain all eight source tables.');
  for (const [name, definition] of Object.entries(definitions)) {
    const table = snapshot.tables[name];
    if (!sameKeys(table, ['columns', 'rows']) || !identical(table.columns, definition.columns) || !Array.isArray(table.rows))
      reject(`Legacy snapshot has an invalid projection: ${name}.`);
    if (!Number.isSafeInteger(expectedCounts[name]) || expectedCounts[name] < 0 || table.rows.length !== expectedCounts[name])
      reject(`Legacy snapshot row count does not match approval: ${name}.`);
    const keys = new Set();
    for (const row of table.rows) {
      if (!sameKeys(row, definition.columns)) reject(`Legacy snapshot row has an invalid projection: ${name}.`);
      for (const column of definition.columns) {
        const value = row[column];
        if (value === null && definition.nullable?.includes(column)) continue;
        if (definition.numbers?.includes(column)) {
          if (typeof value !== 'number' || !Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
            reject(`Legacy snapshot has an invalid numeric value: ${name}.`);
        } else if (typeof value !== 'string') reject(`Legacy snapshot has an invalid text value: ${name}.`);
      }
      if (!row.user_id?.trim()) reject(`Legacy snapshot owner is missing: ${name}.`);
      const key = JSON.stringify(definition.pk.map(column => row[column]));
      if (keys.has(key)) reject(`Legacy snapshot repeats a primary key: ${name}.`);
      keys.add(key);
    }
  }
  return snapshot;
}

export async function readLegacySnapshot(path, { expectedSha256 = APPROVED_SNAPSHOT_SHA256, expectedCounts = APPROVED_COUNTS } = {}) {
  const bytes = await readFile(path), digest = sha256(bytes);
  if (typeof expectedSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(expectedSha256) || digest !== expectedSha256.toLowerCase())
    reject('Legacy snapshot SHA256 does not match approval.');
  let snapshot;
  try { snapshot = JSON.parse(bytes.toString('utf8')); } catch { reject('Legacy snapshot is not valid JSON.'); }
  return { snapshot: validateLegacySnapshot(snapshot, { expectedCounts }), digest };
}

export function splitMigration(sql) {
  return sql.split('--> statement-breakpoint').map(statement => statement.trim()).filter(Boolean);
}

async function migrationFiles(directory) {
  const names = (await readdir(directory)).filter(name => /^\d{4}_[a-z0-9_-]+\.sql$/i.test(name)).sort();
  if (!['0000_', '0001_', '0002_', '0003_'].every(prefix => names.some(name => name.startsWith(prefix))))
    reject('Required migrations 0000 through 0003 are missing.');
  if (new Set(names.map(name => name.slice(0, 4))).size !== names.length) reject('Migration numbers must be unique.');
  return Promise.all(names.map(async name => {
    const bytes = await readFile(resolve(directory, name));
    return { name, checksum: sha256(bytes), statements: splitMigration(bytes.toString('utf8')) };
  }));
}

async function bootstrap(client) {
  await client.execute('PRAGMA foreign_keys=ON');
  const foreignKeys = await client.execute('PRAGMA foreign_keys');
  if (Number(foreignKeys.rows[0]?.foreign_keys) !== 1) reject('Foreign-key enforcement must be enabled.');
  await client.batch([
    `CREATE TABLE IF NOT EXISTS kitchen_schema_migrations (name TEXT PRIMARY KEY NOT NULL, sha256 TEXT NOT NULL, applied_at TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS kitchen_legacy_imports (source_project_id TEXT PRIMARY KEY NOT NULL, snapshot_sha256 TEXT NOT NULL UNIQUE, counts_json TEXT NOT NULL, applied_at TEXT NOT NULL)`,
  ], 'write');
}

async function importLegacy(client, approved) {
  const { snapshot, digest } = approved;
  const counts = Object.fromEntries(tableNames.map(name => [name, snapshot.tables[name].rows.length]));
  const transaction = await client.transaction('write');
  let inserted = 0;
  try {
    const prior = await transaction.execute({ sql: 'SELECT snapshot_sha256,counts_json FROM kitchen_legacy_imports WHERE source_project_id=?', args: [snapshot.projectId] });
    if (prior.rows.length && (prior.rows[0].snapshot_sha256 !== digest || prior.rows[0].counts_json !== JSON.stringify(counts)))
      reject('A different legacy snapshot is already registered; no data was overwritten.');
    for (const name of tableNames) {
      const definition = definitions[name];
      const projection = await transaction.execute(`PRAGMA table_info("${name}")`);
      if (!definition.columns.every(column => projection.rows.some(row => row.name === column))) reject(`Target schema is incomplete: ${name}.`);
      for (const row of snapshot.tables[name].rows) {
        const columns = definition.columns.map(column => `"${column}"`).join(',');
        const where = definition.pk.map(column => `"${column}"=?`).join(' AND ');
        const found = await transaction.execute({ sql: `SELECT ${columns} FROM "${name}" WHERE ${where}`, args: definition.pk.map(column => row[column]) });
        if (found.rows.length) {
          if (!definition.columns.every(column => found.rows[0][column] === row[column]))
            reject(`Existing legacy data differs: ${name}; no data was overwritten.`);
          continue;
        }
        if (prior.rows.length) reject(`Registered legacy data is missing: ${name}; no data was recreated.`);
        // Preserve the original Sites user_id. Linking a verified new identity is a separate operation.
        await transaction.execute({ sql: `INSERT INTO "${name}" (${columns}) VALUES (${definition.columns.map(() => '?').join(',')})`,
          args: definition.columns.map(column => row[column]) });
        inserted++;
      }
    }
    const violations = await transaction.execute('PRAGMA foreign_key_check');
    if (violations.rows.length) reject('Legacy import would violate foreign keys.');
    if (!prior.rows.length) await transaction.execute({
      sql: 'INSERT INTO kitchen_legacy_imports(source_project_id,snapshot_sha256,counts_json,applied_at) VALUES(?,?,?,?)',
      args: [snapshot.projectId, digest, JSON.stringify(counts), new Date().toISOString()],
    });
    await transaction.commit();
    return { counts, inserted, verified: prior.rows.length > 0, sha256: digest };
  } catch (error) {
    try { await transaction.rollback(); } catch { /* Preserve the original failure. */ }
    throw error;
  } finally { transaction.close(); }
}

export async function migrateDatabase(client, { directory = fileURLToPath(new URL('../drizzle/', import.meta.url)), snapshotPath,
  expectedSha256 = APPROVED_SNAPSHOT_SHA256, expectedCounts = APPROVED_COUNTS } = {}) {
  // Read and validate all artifacts before opening a write transaction.
  const [files, approved] = await Promise.all([migrationFiles(directory), snapshotPath
    ? readLegacySnapshot(snapshotPath, { expectedSha256, expectedCounts }) : undefined]);
  await bootstrap(client);
  const previous = await client.execute('SELECT name,sha256 FROM kitchen_schema_migrations ORDER BY name');
  const applied = new Map(previous.rows.map(row => [row.name, row.sha256]));
  for (const [name, checksum] of applied) {
    const file = files.find(file => file.name === name);
    if (!file || file.checksum !== checksum) reject(`Applied migration checksum differs: ${name}.`);
  }
  let gap = false;
  for (const file of files) {
    if (!applied.has(file.name)) gap = true;
    else if (gap) reject('Applied migrations are not an ordered prefix.');
  }
  const changes = [];
  let legacy;
  for (const file of files) {
    // The old pantry must exist before 0003 creates its migration events and guards.
    if (approved && !legacy && file.name.slice(0, 4) >= '0003') legacy = await importLegacy(client, approved);
    if (applied.has(file.name)) continue;
    await client.batch([...file.statements, {
      sql: 'INSERT INTO kitchen_schema_migrations(name,sha256,applied_at) VALUES(?,?,?)',
      args: [file.name, file.checksum, new Date().toISOString()],
    }], 'write');
    changes.push(file.name);
  }
  if (approved && !legacy) legacy = await importLegacy(client, approved);
  const violations = await client.execute('PRAGMA foreign_key_check');
  if (violations.rows.length) reject('Database foreign-key validation failed.');
  return { applied: changes, alreadyApplied: applied.size, ...(legacy ? { legacy } : {}) };
}

async function main() {
  const args = process.argv.slice(2), options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--snapshot', '--snapshot-sha256'].includes(args[i]) || !args[i + 1]) reject('Use --snapshot <raw-export.json> [--snapshot-sha256 <approved-sha256>].');
    if (args[i] === '--snapshot') options.snapshotPath = resolve(args[i + 1]);
    else options.expectedSha256 = args[i + 1];
  }
  const url = process.env.TURSO_DATABASE_URL?.trim(), authToken = process.env.TURSO_AUTH_TOKEN?.trim();
  if (!url || (!url.startsWith('file:') && !authToken)) reject('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN must be configured.');
  const client = createClient({ url, authToken, intMode: 'number' });
  try { console.log(JSON.stringify(await migrateDatabase(client, options))); }
  finally { client.close(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    // Database error text can contain bound values; never print it from an import command.
    console.error(error instanceof MigrationError ? error.message : 'Database migration failed; no credentials or row contents are logged.');
    process.exitCode = 1;
  });
}
