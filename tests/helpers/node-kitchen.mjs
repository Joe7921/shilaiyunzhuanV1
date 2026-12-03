import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const context = new AsyncLocalStorage();
const realFetch = globalThis.fetch.bind(globalThis);
let previousFixture = Promise.resolve();

function subject(session) { return typeof session === 'string' ? session : session?.userId || session?.id || null; }
export function kitchenUserId(session) { const id = subject(session); return id ? 'descope:' + id : null; }
export async function fixtureGetServerSession() {
  const active = context.getStore(), id = subject(active?.session);
  if (!id) return null;
  const properties = typeof active.session === 'object' ? active.session : {};
  const authUserId = 'fixture-auth:' + id;
  const name = properties.name || '测试饭友', email = properties.email || id + '@example.test';
  // Represent an SDK-authenticated account, while identity lookup and legacy links stay real.
  await active.fixture.db.prepare('INSERT INTO auth_users (id,name,email,email_verified,image) VALUES (?,?,?,?,NULL) ON CONFLICT(id) DO NOTHING')
    .bind(authUserId, name, email, properties.verified === false ? null : Date.now()).run();
  await active.fixture.db.prepare('INSERT INTO auth_accounts (user_id,type,provider,provider_account_id) VALUES (?,?,?,?) ON CONFLICT(provider,provider_account_id) DO NOTHING')
    .bind(authUserId, 'oauth', 'descope', id).run();
  return { user: { id: authUserId, name, email, image: null }, expires: new Date(Date.now() + 86_400_000).toISOString() };
}
async function fixtureFetch(input, init) {
  const active = context.getStore();
  if (!active) return realFetch(input, init);
  const request = input instanceof Request && init === undefined ? input : new Request(input, init);
  if (active.fixture.outboundService) return active.fixture.outboundService(request);
  if (['localhost', '127.0.0.1', '[::1]'].includes(new URL(request.url).hostname)) return realFetch(request);
  throw new Error('Unexpected outbound network request in Node kitchen fixture.');
}
globalThis.fetch = fixtureFetch;

/** One active fixture per test process; requests inside it may run concurrently with distinct sessions. */
export async function createKitchen(options = {}) {
  let release;
  const lease = new Promise(resolve => { release = resolve; });
  const before = previousFixture;
  previousFixture = before.then(() => lease);
  await before;
  const original = new Map(), managedBindings = new Set(), abort = new AbortController();
  let module, db, disposed = false;
  const state = { outboundService: options.outboundService, db: null };
  function setEnv(key, value) {
    if (!original.has(key)) original.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  function bindings(values) {
    for (const key of managedBindings) if (!Object.hasOwn(values, key)) setEnv(key, undefined);
    managedBindings.clear();
    for (const [key, value] of Object.entries(values)) {
      if (['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'NODE_ENV'].includes(key)) throw Error('Fixture database/environment is fixed.');
      setEnv(key, value); managedBindings.add(key);
    }
  }
  async function dispose() {
    if (disposed) return;
    disposed = true;
    abort.abort();
    await new Promise(resolve => setImmediate(resolve));
    db?.client.close();
    for (const [key, value] of original) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    release();
  }
  try {
    globalThis.fetch = fixtureFetch;
    setEnv('NODE_ENV', 'test');
    setEnv('TURSO_DATABASE_URL', 'file::memory:');
    setEnv('TURSO_AUTH_TOKEN', undefined);
    setEnv('AI_ROUTES', undefined); setEnv('AI_PROVIDERS', undefined);
    setEnv('NEXTAUTH_URL', 'https://kitchen.test');
    setEnv('NEXTAUTH_SECRET', 'fixture-auth-secret-with-at-least-thirty-two-characters');
    setEnv('DESCOPE_PROJECT_ID', 'PfixtureKitchenProject');
    setEnv('DESCOPE_BASE_URL', 'https://api.descope.com');
    setEnv('NEXT_PUBLIC_DESCOPE_BASE_URL', 'https://api.descope.com');
    bindings(options.bindings || {});
    if (options.module) module = options.module;
    else {
      const { compileNode } = await import('./compile-node.mjs');
      if (typeof options.source !== 'string') throw Error('Node fixture needs an explicit source module.');
      module = await compileNode(options.source + "\nexport {database as __nodeKitchenDatabase} from './lib/server/database';");
    }
    if (typeof module.__nodeKitchenDatabase !== 'function') throw Error('Fixture module must export database as __nodeKitchenDatabase.');
    db = module.__nodeKitchenDatabase();
    state.db = db;
    const appliedMigrations = new Set();
    async function migrate(name) {
      const sql = await readFile(resolve('drizzle', name), 'utf8');
      const statements = sql.split('--> statement-breakpoint').map(value => value.trim()).filter(Boolean);
      await db.batch(statements.map(sql => db.prepare(sql)));
      appliedMigrations.add(name);
    }
    async function migrateRemaining() {
      const names = (await readdir(resolve('drizzle'))).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
      for (const name of names) if (!appliedMigrations.has(name)) await migrate(name);
    }
    if (options.migrations !== false) {
      const names = (await readdir(resolve('drizzle'))).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
      for (const name of names) {
        await migrate(name);
        if (options.migrations && options.migrations !== 'all' && name === options.migrations) break;
      }
    }
    const run = (callback, session = null) => context.run({ fixture: state, session }, callback);
    return { module, db, client: db.client, migrate, migrateRemaining, dispose, run,
      setOptions(next) { if (next.bindings !== undefined) bindings(next.bindings); if ('outboundService' in next) state.outboundService = next.outboundService; },
      dispatchFetch(input, init = {}, session = null) {
        if (disposed) throw Error('Node kitchen fixture is closed.');
        const request = new Request(input, { ...init, ...(init.body instanceof ReadableStream ? { duplex: 'half' } : {}) });
        const scoped = new Request(request, { signal: AbortSignal.any([request.signal, abort.signal]) });
        const fetch = module.default?.fetch || module.fetch;
        if (typeof fetch !== 'function') throw Error('Fixture module needs a fetch handler.');
        return run(() => fetch(scoped), session);
      },
    };
  } catch (error) { await dispose(); throw error; }
}
