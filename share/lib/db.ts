import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env";

export type Row = Record<string, unknown>;
export type Query = <T = Row>(sql: string, params?: unknown[]) => Promise<T[]>;

interface Driver {
  kind: "postgres" | "pglite";
  query: Query;
  transaction<T>(fn: (q: Query) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const globalStore = globalThis as unknown as { __spoolDb?: Promise<Driver> };

export function schemaSql(): string {
  return fs.readFileSync(path.join(/* turbopackIgnore: true */ process.cwd(), "supabase", "schema.sql"), "utf8");
}

/** Supabase pooler (transaction mode) cannot keep prepared statements, hence prepare:false. */
export async function createPostgresDriver(url: string, max = 5): Promise<Driver> {
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, {
    prepare: false,
    max,
    idle_timeout: 20,
    connect_timeout: 15,
    onnotice: () => {},
  });
  type Unsafe = (text: string, params?: never[]) => Promise<unknown>;
  const run = (unsafe: Unsafe): Query =>
    async <T>(text: string, params: unknown[] = []) => (await unsafe(text, params as never[])) as T[];
  return {
    kind: "postgres",
    query: run((t, p) => sql.unsafe(t, p)),
    transaction: <T>(fn: (q: Query) => Promise<T>) =>
      sql.begin((tx) => fn(run((t, p) => tx.unsafe(t, p)))) as Promise<T>,
    close: () => sql.end({ timeout: 5 }),
  };
}

async function createPgliteDriver(): Promise<Driver> {
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = path.join(dataDir(), "pg");
  fs.mkdirSync(dir, { recursive: true });
  const db = new PGlite(dir);
  await db.waitReady;
  await db.exec(schemaSql());
  return {
    kind: "pglite",
    query: async <T>(text: string, params: unknown[] = []) => (await db.query(text, params)).rows as T[],
    transaction: <T>(fn: (q: Query) => Promise<T>) =>
      db.transaction((tx) =>
        fn(async <R>(text: string, params: unknown[] = []) => (await tx.query(text, params)).rows as R[]),
      ) as Promise<T>,
    close: () => db.close(),
  };
}

function driver(): Promise<Driver> {
  if (!globalStore.__spoolDb) {
    const url = (process.env.DATABASE_URL ?? "").trim();
    const created = url ? createPostgresDriver(url) : createPgliteDriver();
    globalStore.__spoolDb = created;
    created.catch(() => {
      if (globalStore.__spoolDb === created) globalStore.__spoolDb = undefined;
    });
  }
  return globalStore.__spoolDb;
}

/** The one way the app talks to the database. Always parameterised: `query("... where id = $1", [id])`. */
export async function query<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await driver()).query<T>(sql, params);
}

export async function transaction<T>(fn: (q: Query) => Promise<T>): Promise<T> {
  return (await driver()).transaction(fn);
}

export async function closeDb(): Promise<void> {
  const current = globalStore.__spoolDb;
  globalStore.__spoolDb = undefined;
  if (current) await (await current).close();
}

/** Test hook: swap in a specific driver (used to exercise the postgres.js path). */
export function useDriver(d: Promise<Driver> | undefined): void {
  globalStore.__spoolDb = d;
}

export function toIso(v: unknown): string | null {
  if (v == null) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function fromJson<T>(v: unknown, fallback: T): T {
  if (v == null) return fallback;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return v as T;
}
