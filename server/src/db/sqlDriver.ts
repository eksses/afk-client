/**
 * Minimal SQL driver abstraction.
 *
 * The repository layer writes one set of queries using `?` placeholders.
 * SQLite runs them directly; the PostgreSQL driver rewrites them to `$1..$n`.
 * This keeps local mode (zero setup) and cloud mode (Neon) behaviourally identical.
 */
export interface SqlDriver {
  dialect: 'sqlite' | 'postgres';
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  run(sql: string, params?: unknown[]): Promise<void>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

function toPostgresPlaceholders(sql: string): string {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

interface RawStatement {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): unknown;
}

interface RawDatabase {
  prepare(sql: string): RawStatement;
  exec(sql: string): void;
  close(): void;
  pragma?(value: string): unknown;
}

const asSqliteValue = (value: unknown) =>
  typeof value === 'boolean' ? (value ? 1 : 0) : value === undefined ? null : value;

/**
 * Opens a SQLite database.
 *
 * Uses Node's built-in `node:sqlite` (no native build, works on first launch
 * for non-technical users). If `better-sqlite3` happens to be installed it is
 * preferred for slightly higher throughput.
 */
export async function createSqliteDriver(file: string): Promise<SqlDriver> {
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(path.dirname(file), { recursive: true });

  let raw: RawDatabase;
  let engine = 'node:sqlite';

  try {
    // Optional accelerator: not installed by default so first launch never needs a compiler.
    const specifier = 'better-sqlite3';
    const mod = (await import(specifier)) as unknown as { default: new (file: string) => unknown };
    raw = new mod.default(file) as RawDatabase;
    engine = 'better-sqlite3';
  } catch {
    const { DatabaseSync } = await import('node:sqlite');
    raw = new DatabaseSync(file) as unknown as RawDatabase;
  }

  try {
    raw.pragma?.('journal_mode = WAL');
    raw.pragma?.('busy_timeout = 5000');
  } catch {
    // Better-sqlite3 / node:sqlite may differ slightly; both defaults are safe.
  }

  return {
    dialect: 'sqlite',
    async all<T>(sql: string, params: unknown[] = []) {
      return raw.prepare(sql).all(...params.map(asSqliteValue)) as T[];
    },
    async get<T>(sql: string, params: unknown[] = []) {
      const row = raw.prepare(sql).get(...params.map(asSqliteValue));
      return (row as T) ?? null;
    },
    async run(sql: string, params: unknown[] = []) {
      raw.prepare(sql).run(...params.map(asSqliteValue));
    },
    async exec(sql: string) {
      raw.exec(sql);
    },
    async close() {
      raw.close();
    },
    // Surfaced in the boot log so users can see which engine was used.
    ...({ engine } as object)
  } as SqlDriver & { engine: string };
}

export async function createPostgresDriver(connectionString: string): Promise<SqlDriver> {
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(connectionString);

  return {
    dialect: 'postgres',
    async all<T>(query: string, params: unknown[] = []) {
      const rows = await sql(toPostgresPlaceholders(query), params as never[]);
      return rows as T[];
    },
    async get<T>(query: string, params: unknown[] = []) {
      const rows = await sql(toPostgresPlaceholders(query), params as never[]);
      return ((rows as T[])[0] ?? null) as T | null;
    },
    async run(query: string, params: unknown[] = []) {
      await sql(toPostgresPlaceholders(query), params as never[]);
    },
    async exec(multiStatement: string) {
      for (const statement of multiStatement.split(';')) {
        const trimmed = statement.trim();
        if (trimmed) await sql(trimmed);
      }
    },
    async close() {
      /* Neon's HTTP driver keeps no persistent socket. */
    }
  };
}
