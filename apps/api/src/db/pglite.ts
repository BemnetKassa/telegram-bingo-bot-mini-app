import { PGlite } from "@electric-sql/pglite";
import type { Db, QueryResult } from "./types";

/**
 * Embedded Postgres (WASM) adapter. Used for zero-config local development and
 * tests; production runs on real Postgres through the pg adapter.
 */
export class PGliteDb implements Db {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private readonly db: any;

  constructor(db?: PGlite) {
    this.db = db ?? new PGlite();
  }

  async query<T = Record<string, unknown>>(text: string, params: readonly unknown[] = []): Promise<QueryResult<T>> {
    const res = await this.db.query(text, params as unknown[]);
    return { rows: (res.rows ?? []) as T[], rowCount: res.affectedRows ?? res.rows?.length ?? 0 };
  }

  async exec(sql: string): Promise<void> {
    await this.db.exec(sql);
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx: { query: (text: string, params?: unknown[]) => Promise<{ rows?: unknown[]; affectedRows?: number }>; exec: (sql: string) => Promise<unknown> }) => {
      const txDb: Db = {
        query: async <R>(text: string, params: readonly unknown[] = []): Promise<QueryResult<R>> => {
          const res = await tx.query(text, params as unknown[]);
          return { rows: (res.rows ?? []) as R[], rowCount: res.affectedRows ?? res.rows?.length ?? 0 };
        },
        exec: async (sql: string): Promise<void> => {
          await tx.exec(sql);
        },
        transaction: (inner) => inner(txDb),
        close: async () => undefined,
      };
      return fn(txDb);
    });
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}
