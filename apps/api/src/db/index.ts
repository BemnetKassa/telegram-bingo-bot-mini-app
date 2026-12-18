import { mkdirSync } from "node:fs";
import type { AppConfig } from "../config";
import { PgDb } from "./pg";
import { PGliteDb } from "./pglite";
import type { Db } from "./types";

/**
 * Choose the database driver:
 *  - DATABASE_URL set            -> real PostgreSQL (production / Supabase)
 *  - PGLITE_DATA_DIR set         -> persistent embedded Postgres on disk
 *  - NODE_ENV=test or test mode  -> in-memory embedded Postgres
 *  - otherwise (development)     -> embedded Postgres persisted to ./data/pglite
 */
export async function createDb(config: AppConfig, opts: { memory?: boolean } = {}): Promise<Db> {
  if (config.databaseUrl) {
    return new PgDb(config.databaseUrl);
  }
  if (opts.memory || config.env === "test") {
    return new PGliteDb();
  }
  const dir = config.pgliteDataDir ?? "./data/pglite";
  // PGlite creates its directory non-recursively, so make sure parents exist first.
  mkdirSync(dir, { recursive: true });
  const { PGlite } = await import("@electric-sql/pglite");
  return new PGliteDb(new PGlite(dir));
}

export type { Db } from "./types";
