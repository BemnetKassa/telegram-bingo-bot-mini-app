import { mkdirSync } from "node:fs";
import type { AppConfig } from "../config";
import { PgDb } from "./pg";
import { PGliteDb } from "./pglite";
import type { Db } from "./types";

/**
 * Choose the database driver:
 *  - test mode (memory / NODE_ENV=test) -> in-memory embedded Postgres
 *  - DATABASE_URL set            -> real PostgreSQL (Neon pooled / any Postgres)
 *  - PGLITE_DATA_DIR set         -> persistent embedded Postgres on disk
 *  - otherwise (development)     -> embedded Postgres persisted to ./data/pglite
 *
 * Tests must never touch a real database even when the root .env carries a
 * DATABASE_URL, so test mode takes precedence over the connection string.
 */
export async function createDb(config: AppConfig, opts: { memory?: boolean } = {}): Promise<Db> {
  if (opts.memory || config.env === "test") {
    return new PGliteDb();
  }
  if (config.databaseUrl) {
    return new PgDb(config.databaseUrl);
  }
  const dir = config.pgliteDataDir ?? "./data/pglite";
  // PGlite creates its directory non-recursively, so make sure parents exist first.
  mkdirSync(dir, { recursive: true });
  const { PGlite } = await import("@electric-sql/pglite");
  return new PGliteDb(new PGlite(dir));
}

export type { Db } from "./types";
