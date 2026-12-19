import { createServer, type Server as HttpServer } from "node:http";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { Server as IOServer } from "socket.io";
import type { AppConfig } from "./config";
import { createDb, type Db } from "./db";
import { PgDb } from "./db/pg";
import { migrate } from "./db/migrations";
import { AppError } from "./errors";
import { GameEngine } from "./game/engine";
import { BingoEngine } from "./game/bingoEngine";
import { attachBingo } from "./bingo/socket";
import { createApiRouter } from "./routes";
import { attachSockets } from "./socket";

export interface AppInstance {
  app: express.Express;
  server: HttpServer;
  io: IOServer;
  db: Db;
  engine: GameEngine;
  bingoEngine: BingoEngine;
  config: AppConfig;
  close(): Promise<void>;
}

export async function createApp(config: AppConfig, opts: { memoryDb?: boolean } = {}): Promise<AppInstance> {
  const db = await createDb(config, { memory: opts.memoryDb });
  // Neon guidance: run schema migrations over the direct (non-pooled)
  // connection and serve application traffic through the pooled one.
  if (!opts.memoryDb && config.env !== "test" && config.databaseUrl && config.databaseUrlUnpooled) {
    const migrationDb = new PgDb(config.databaseUrlUnpooled);
    try {
      await migrate(migrationDb);
    } finally {
      await migrationDb.close();
    }
  } else {
    await migrate(db);
  }

  const engine = new GameEngine(db, config);
  const bingoEngine = new BingoEngine(db, config);
  const app = express();
  app.disable("x-powered-by");

  const origins = config.corsOrigin === "*" ? true : config.corsOrigin.split(",").map((s) => s.trim());
  app.use(cors({ origin: origins }));
  app.use(express.json({ limit: "32kb" }));
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true, uptime: process.uptime() });
  });
  app.use("/api", createApiRouter(db, config, engine, bingoEngine));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    const e = err as { type?: string; status?: number } | null;
    if (e?.type === "entity.parse.failed" || e?.type === "entity.too.large") {
      res.status(400).json({ error: { code: "VALIDATION", message: "Invalid request body" } });
      return;
    }
    console.error("[api] unhandled error", err);
    res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong" } });
  });

  const server = createServer(app);
  const io = new IOServer(server, {
    cors: { origin: origins },
    serveClient: false,
  });
  attachSockets(io, engine, config);
  attachBingo(io, bingoEngine, db, config);
  await engine.start();
  await bingoEngine.start();

  const close = async (): Promise<void> => {
    engine.stop();
    bingoEngine.stop();
    await new Promise<void>((resolve) => io.close(() => resolve()));
    if (server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await db.close();
  };

  return { app, server, io, db, engine, bingoEngine, config, close };
}
