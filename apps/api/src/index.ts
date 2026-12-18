import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";

// Load the repo-root .env regardless of the workspace the process starts in.
const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
loadDotenv({ path: resolve(rootDir, ".env"), quiet: true });

import { loadConfig } from "./config";
import { createApp } from "./app";

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const instance = await createApp(config);

  instance.server.listen(config.port, () => {
    const driver = config.databaseUrl ? "postgres" : "pglite";
    console.log(`[api] listening on http://localhost:${config.port} (env=${config.env}, db=${driver})`);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[api] ${signal} received, shutting down`);
    try {
      await instance.close();
      process.exit(0);
    } catch (err) {
      console.error("[api] shutdown error", err);
      process.exit(1);
    }
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("[api] failed to start", err);
  process.exit(1);
});
