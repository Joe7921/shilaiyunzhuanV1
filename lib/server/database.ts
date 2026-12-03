import { createClient, type Client, type InStatement, type InValue, type ResultSet } from '@libsql/client';

type JsonValue = null | string | number | boolean | number[];
export type DatabaseResult<T = Record<string, JsonValue>> = {
  success: true;
  results: T[];
  meta: { changes: number; last_row_id: number; duration: number };
};

function safeNumber(value: number | bigint): number {
  const number = Number(value);
  if (!Number.isFinite(number) || (Number.isInteger(number) && !Number.isSafeInteger(number)))
    throw new TypeError('Database number cannot be represented safely.');
  return number;
}

/** Keep JSON values stable across the libSQL wire protocol and Response.json. */
function jsonValue(value: unknown): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return safeNumber(value);
  if (value instanceof ArrayBuffer) return Array.from(new Uint8Array(value));
  if (ArrayBuffer.isView(value)) return Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  throw new TypeError('Unsupported database result value.');
}

function binding(value: unknown): InValue {
  if (value === null || typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') {
    return safeNumber(value);
  }
  if (typeof value === 'bigint') { safeNumber(value); return value; }
  if (value instanceof ArrayBuffer) return value;
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new TypeError('Database bindings must be scalar values; encode JSON explicitly.');
}

function result<T>(set: ResultSet, start: number): DatabaseResult<T> {
  return {
    success: true,
    results: set.rows.map(row => Object.fromEntries(set.columns.map(column => [column, jsonValue(row[column])])) as T),
    meta: { changes: safeNumber(set.rowsAffected), last_row_id: set.lastInsertRowid === undefined ? 0 : safeNumber(set.lastInsertRowid),
      duration: Math.max(0, performance.now() - start) },
  };
}

export class DatabaseStatement {
  constructor(readonly owner: KitchenDatabase, readonly sql: string, readonly args: InValue[] = []) {}
  bind(...values: unknown[]): DatabaseStatement { return new DatabaseStatement(this.owner, this.sql, values.map(binding)); }
  toStatement(): InStatement { return { sql: this.sql, args: this.args }; }
  async all<T = Record<string, JsonValue>>(): Promise<DatabaseResult<T>> {
    const start = performance.now();
    return result<T>(await this.owner.client.execute(this.toStatement()), start);
  }
  async run<T = Record<string, JsonValue>>(): Promise<DatabaseResult<T>> { return this.all<T>(); }
  async first<T = Record<string, JsonValue>>(): Promise<T | null>;
  async first<T = JsonValue>(column: string): Promise<T | null>;
  async first<T>(column?: string): Promise<T | null> {
    const { results } = await this.all<Record<string, JsonValue>>();
    if (!results.length) return null;
    if (column !== undefined) {
      if (!Object.hasOwn(results[0], column)) throw new TypeError('Database column does not exist.');
      return results[0][column] as T;
    }
    return results[0] as T;
  }
}

export class KitchenDatabase {
  constructor(readonly client: Client) {}
  prepare(sql: string): DatabaseStatement {
    if (typeof sql !== 'string' || !sql.trim()) throw new TypeError('Database statement is empty.');
    return new DatabaseStatement(this, sql);
  }
  async batch<T = Record<string, JsonValue>>(statements: DatabaseStatement[]): Promise<DatabaseResult<T>[]> {
    if (!statements.length) return [];
    if (statements.some(statement => !(statement instanceof DatabaseStatement) || statement.owner !== this))
      throw new TypeError('Batch statements must belong to this database.');
    const start = performance.now();
    // libSQL write batches commit all statements, or roll them all back on error.
    return (await this.client.batch(statements.map(statement => statement.toStatement()), 'write')).map(set => result<T>(set, start));
  }
}

export function createDatabase(client: Client): KitchenDatabase { return new KitchenDatabase(client); }

let cached: { url: string; authToken: string | undefined; database: KitchenDatabase } | undefined;
export function database(): KitchenDatabase {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
  if (!url || (!url.startsWith('file:') && !authToken)) throw new Error('Database service is not configured.');
  if (!cached || cached.url !== url || cached.authToken !== authToken || cached.database.client.closed) {
    cached = { url, authToken, database: createDatabase(createClient({ url, authToken, intMode: 'number' })) };
  }
  return cached.database;
}

export function databaseClient(): Client { return database().client; }
