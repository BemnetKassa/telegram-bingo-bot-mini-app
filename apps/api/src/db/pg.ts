import pg from "pg";
import type { Db, QueryResult } from "./types";

/** Production adapter for PostgreSQL (including Supabase / Neon connection strings). */
export class PgDb implements Db {
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({
      connectionString,
      // Neon guidance: keep application pools small on the pooled endpoint.
      max: 5,
      idleTimeoutMillis: 60_000,
      // Neon computes can briefly take longer to accept new TLS connections
      // while resuming; allow up to 30s before giving up on pool acquisition.
      connectionTimeoutMillis: 30_000,
      // Keep idle TCP connections alive through NAT/proxies; pooled endpoints
      // such as Neon terminate idle clients on their own schedule.
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
    });
    // A pooled Postgres client can be dropped while idle (Neon scale-to-zero,
    // network reset, proxy timeout). node-postgres emits `error` on the pool;
    // without a listener Node treats it as unhandled and crashes the API.
    this.pool.on("error", (err) => {
      console.error("[db] idle postgres client error:", err.message);
    });
  }

  async query<T = Record<string, unknown>>(text: string, params: readonly unknown[] = []): Promise<QueryResult<T>> {
    const res = await this.pool.query(text, params as unknown[]);
    return { rows: res.rows as T[], rowCount: res.rowCount ?? 0 };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const tx: Db = {
        query: async <R>(text: string, params: readonly unknown[] = []): Promise<QueryResult<R>> => {
          const res = await client.query(text, params as unknown[]);
          return { rows: res.rows as R[], rowCount: res.rowCount ?? 0 };
        },
        exec: async (sql: string): Promise<void> => {
          await client.query(sql);
        },
        transaction: (inner) => inner(tx),
        close: async () => undefined,
      };
      const result = await fn(tx);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
