import { randomUUID, timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z, type ZodType } from "zod";
import type { AppConfig } from "./config";
import type { Db } from "./db/types";
import { AppError } from "./errors";
import { validateInitData, signInitData } from "./auth/initData";
import { verifySession, type SessionUser } from "./auth/jwt";
import type { GameEngine } from "./game/engine";
import { isBingoStake, type BingoEngine } from "./game/bingoEngine";
import { listBingoHistory } from "./services/bingoHistory";
import { loginOrRegister } from "./services/users";
import { getWallet, listLedger } from "./services/wallet";
import { adminAdjustBalance } from "./services/admin";
import { getDepositInfo, updateDepositInfo } from "./services/depositInfo";
import { notifyPaymentDecision } from "./services/notifications";
import { getLeaderboard, getUserHistory } from "./services/stats";
import {
  approvePaymentRequest,
  countFinishedGames,
  createPaymentRequest,
  findPaymentRequestByPrefix,
  getPaymentRequest,
  listPaymentRequests,
  normalizeEthiopianPhone,
  registerUserPhone,
  rejectPaymentRequest,
} from "./services/payments";

function parse<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new AppError("VALIDATION", issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid request");
  }
  return result.data;
}

function rateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, _res: Response, next: NextFunction) => {
    const key = req.ip ?? "unknown";
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    entry.count += 1;
    if (entry.count > limit) {
      next(new AppError("RATE_LIMITED", "Too many requests, please slow down", 429));
      return;
    }
    next();
  };
}

export function createApiRouter(db: Db, config: AppConfig, engine: GameEngine, bingoEngine: BingoEngine): Router {
  const router = Router();

  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const user = token ? verifySession(token, config.jwtSecret) : null;
    if (!user) {
      res.status(401).json({ error: { code: "UNAUTHORIZED", message: "Sign in required" } });
      return;
    }
    res.locals.user = user;
    next();
  };

  const getSessionUser = (res: Response): SessionUser => res.locals.user as SessionUser;

  // Tests share one client IP across many requests in a single app instance, so the
  // per-IP rate limiters are bypassed in the test environment.
  const passThrough = (_req: Request, _res: Response, next: NextFunction) => next();
  const authLimiter = config.env === "test" ? passThrough : rateLimiter(30, 60_000);
  const actionLimiter = config.env === "test" ? passThrough : rateLimiter(120, 60_000);

  // Shared-secret guard for endpoints the Telegram bot calls server-to-server.
  const requireBotToken = (req: Request, res: Response, next: NextFunction) => {
    const expected = config.botToken ?? "";
    const provided = String(req.headers["x-bot-token"] ?? "");
    const ok =
      expected.length > 0 &&
      provided.length === expected.length &&
      timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
    if (!ok) {
      res.status(401).json({ error: { code: "UNAUTHORIZED", message: "Invalid bot token" } });
      return;
    }
    next();
  };

  // ------------------------------------------------------------------ health
  router.get("/health", (_req, res) => {
    res.json({ ok: true, uptime: process.uptime() });
  });

  // ------------------------------------------------------------------ config
  router.get("/config", (_req, res) => {
    res.json({
      botUsername: config.botUsername ?? null,
      startingGrant: config.startingGrant,
      referralBonus: config.referralBonus,
    });
  });

  // -------------------------------------------------------------------- auth
  const loginSchema = z.object({
    initData: z.string().min(1),
    // Fallback when the launch URL carried `?startapp=ref_CODE` but Telegram did not mirror it into initData.
    startParam: z.string().max(64).optional(),
  });

  router.post("/auth/telegram", authLimiter, async (req, res) => {
    const body = parse(loginSchema, req.body);
    if (!config.botToken) throw new AppError("AUTH_NOT_CONFIGURED", "BOT_TOKEN is not configured on the server", 503);
    const validated = validateInitData(body.initData, config.botToken, { maxAgeSeconds: config.initDataMaxAgeSeconds });
    if (!validated) throw new AppError("INVALID_INITDATA", "Telegram launch data is invalid or expired", 401);
    const queryStartParam = body.startParam && /^ref_[0-9A-Za-z]{1,16}$/.test(body.startParam) ? body.startParam : null;
    const result = await loginOrRegister(db, config, {
      telegramId: validated.user.id,
      firstName: validated.user.first_name,
      lastName: validated.user.last_name ?? null,
      username: validated.user.username ?? null,
      language: validated.user.language_code ?? null,
      startParam: validated.startParam ?? queryStartParam,
    });
    res.json(result);
  });

  // Development-only shortcut so the Mini App can be tested in a normal browser.
  const devLoginSchema = z.object({ id: z.number().int().positive().max(1_000_000).optional(), firstName: z.string().max(64).optional(), startParam: z.string().max(64).optional() });
  router.post("/auth/dev", authLimiter, async (req, res) => {
    if (!config.allowDevLogin) throw new AppError("NOT_FOUND", "Route not found", 404);
    const body = parse(devLoginSchema, req.body ?? {});
    const n = body.id ?? Math.floor(Date.now() % 100000) + 1;
    const result = await loginOrRegister(db, config, {
      telegramId: 900_000_000 + n,
      firstName: body.firstName?.trim() || `Dev${n}`,
      username: `dev${n}`,
      language: "en",
      startParam: body.startParam ?? null,
    });
    res.json(result);
  });

  // Helper for local development: produce a signed initData string when a bot
  // token is configured in non-production environments.
  router.post("/auth/dev/sign-initdata", authLimiter, (req, res) => {
    if (config.env === "production") throw new AppError("NOT_FOUND", "Route not found", 404);
    if (!config.botToken) throw new AppError("AUTH_NOT_CONFIGURED", "BOT_TOKEN is not configured on the server", 503);
    const body = parse(z.object({ id: z.number().int().positive(), firstName: z.string().max(64).optional(), startParam: z.string().max(64).optional() }), req.body);
    const initData = signInitData(
      { id: body.id, first_name: body.firstName ?? "Tester", username: `tester${body.id}`, language_code: "en" },
      config.botToken,
      { startParam: body.startParam },
    );
    res.json({ initData });
  });

  // ---------------------------------------------------------------------- me
  router.get("/me", requireAuth, async (_req, res) => {
    const session = getSessionUser(res);
    const user = await db.query<{
      id: string; telegram_id: string | number; username: string | null; first_name: string; last_name: string | null;
      language: string; role: string; referral_code: string; is_banned: boolean; phone: string | null;
    }>("SELECT id, telegram_id, username, first_name, last_name, language, role, referral_code, is_banned, phone FROM users WHERE id = $1", [session.id]);
    if (user.rows.length === 0) throw new AppError("UNAUTHORIZED", "Account no longer exists", 401);
    const u = user.rows[0];
    if (u.is_banned) throw new AppError("BANNED", "This account is banned", 403);
    await db.query("UPDATE users SET last_seen_at = $1 WHERE id = $2", [new Date(), session.id]);
    const wallet = await getWallet(db, session.id);
    res.json({
      user: {
        id: u.id,
        telegramId: Number(u.telegram_id),
        firstName: u.first_name,
        lastName: u.last_name,
        username: u.username,
        language: u.language,
        role: u.role,
        referralCode: u.referral_code,
        phone: u.phone,
      },
      ...wallet,
    });
  });

  // First-time Mini App onboarding: attach the player's own Ethiopian phone
  // number to their authenticated account (bot registration remains supported).
  router.post("/me/phone", requireAuth, actionLimiter, async (req, res) => {
    const body = parse(z.object({ phone: z.string().trim().min(7).max(20) }), req.body);
    const session = getSessionUser(res);
    const phone = await registerUserPhone(db, session.id, body.phone);
    res.json({ ok: true, phone });
  });

  router.get("/wallet/ledger", requireAuth, actionLimiter, async (req, res) => {
    const session = getSessionUser(res);
    const limit = Number(req.query.limit ?? 50);
    const entries = await listLedger(db, session.id, Number.isFinite(limit) ? limit : 50);
    res.json({ entries });
  });

  router.get("/wallet/payments", requireAuth, async (req, res) => {
    const session = getSessionUser(res);
    const limit = Number(req.query.limit ?? 10);
    const requests = await listPaymentRequests(db, {
      userId: session.id,
      limit: Number.isFinite(limit) ? limit : 10,
    });
    res.json({ requests });
  });

  // ------------------------------------------------------------------- rooms
  router.get("/rooms", async (_req, res) => {
    res.json({ rooms: engine.listRooms() });
  });

  router.get("/leaderboard", async (req, res) => {
    const limit = Number(req.query.limit ?? 20);
    res.json({ rows: await getLeaderboard(db, Number.isFinite(limit) ? limit : 20) });
  });

  router.get("/me/history", requireAuth, async (req, res) => {
    const session = getSessionUser(res);
    const limit = Number(req.query.limit ?? 20);
    res.json({ rows: await getUserHistory(db, session.id, Number.isFinite(limit) ? limit : 20) });
  });

  // --------------------------------------------------------------- JAH BINGO
  // REST recovery/history endpoints; live state and actions travel over the
  // `/bingo` Socket.IO namespace (see src/bingo/socket.ts).
  router.get("/bingo/state", requireAuth, async (req, res) => {
    const session = getSessionUser(res);
    const stake = Number(req.query.stake ?? 10);
    if (!isBingoStake(stake)) throw new AppError("VALIDATION", "stake must be 10");
    res.json({
      state: bingoEngine.getRoundState(stake, session.id),
      serverNow: Date.now(),
    });
  });

  router.get("/bingo/history", requireAuth, async (req, res) => {
    const session = getSessionUser(res);
    const limit = Number(req.query.limit ?? 30);
    res.json({ rows: await listBingoHistory(db, session.id, Number.isFinite(limit) ? limit : 30) });
  });

  // --------------------------------------------------------------- bot bridge
  // Lets the Telegram bot look up players and their wallet using the shared bot token.
  router.get("/bot/referral-code", authLimiter, requireBotToken, async (req, res) => {
    const telegramId = Number(req.query.telegramId);
    if (!Number.isInteger(telegramId) || telegramId <= 0) throw new AppError("VALIDATION", "telegramId is required");
    const user = await db.query<{ referral_code: string }>("SELECT referral_code FROM users WHERE telegram_id = $1", [telegramId]);
    if (user.rows.length === 0) throw new AppError("USER_NOT_FOUND", "User has not opened the Mini App yet", 404);
    res.json({ referralCode: user.rows[0].referral_code, telegramId });
  });

  const botRegisterSchema = z.object({
    telegramId: z.number().int().positive(),
    firstName: z.string().max(64).optional(),
    lastName: z.string().max(64).nullable().optional(),
    username: z.string().max(64).nullable().optional(),
    language: z.string().max(8).optional(),
    startParam: z.string().max(64).optional(),
  });

  // Registers a player from the bot (so /wallet works before the Mini App is opened).
  router.post("/bot/register", authLimiter, requireBotToken, async (req, res) => {
    const body = parse(botRegisterSchema, req.body);
    const existing = await db.query<{ id: string }>("SELECT id FROM users WHERE telegram_id = $1", [body.telegramId]);
    const created = existing.rows.length === 0;
    const result = await loginOrRegister(db, config, {
      telegramId: body.telegramId,
      firstName: body.firstName?.trim() || `Player${body.telegramId % 10000}`,
      lastName: body.lastName ?? null,
      username: body.username ?? null,
      // Only apply the Telegram locale on first registration so a language
      // chosen with /language is not reset on every /start.
      language: created ? (body.language ?? null) : null,
      startParam: body.startParam ?? null,
    });
    res.json({
      created,
      balance: result.balance,
      playBalance: result.playBalance,
      mainBalance: result.mainBalance,
      language: result.user.language,
      referralCode: result.user.referralCode,
    });
  });

  router.get("/bot/profile", authLimiter, requireBotToken, async (req, res) => {
    const telegramId = Number(req.query.telegramId);
    if (!Number.isInteger(telegramId) || telegramId <= 0) throw new AppError("VALIDATION", "telegramId is required");
    const user = await db.query<{
      id: string; language: string; referral_code: string; is_banned: boolean;
      phone: string | null; role: string; first_name: string; username: string | null;
    }>(
      "SELECT id, language, referral_code, is_banned, phone, role, first_name, username FROM users WHERE telegram_id = $1",
      [telegramId],
    );
    if (user.rows.length === 0) {
      res.json({ found: false, telegramId });
      return;
    }
    const u = user.rows[0];
    const wallet = await getWallet(db, u.id);
    const entries = await listLedger(db, u.id, 5);
    const gamesPlayed = await countFinishedGames(db, u.id);
    res.json({
      found: true,
      telegramId,
      firstName: u.first_name,
      username: u.username,
      ...wallet,
      language: u.language,
      referralCode: u.referral_code,
      isBanned: u.is_banned,
      phone: u.phone,
      registered: Boolean(u.phone),
      role: u.role,
      isAdmin: config.adminIds.includes(telegramId) || u.role === "admin",
      gamesPlayed,
      minGamesForWithdraw: config.minGamesForWithdraw,
      entries,
    });
  });

  // Deposit account details the bot shows after a player picks Telebirr.
  router.get("/bot/deposit-info", authLimiter, requireBotToken, async (_req, res) => {
    res.json(await getDepositInfo(db, config));
  });

  // Phone-only registration (players register from the bot with an Ethiopian mobile number).
  router.post("/bot/register-phone", authLimiter, requireBotToken, async (req, res) => {
    const body = parse(
      z.object({ telegramId: z.number().int().positive(), phone: z.string().min(7).max(20) }),
      req.body,
    );
    const phone = normalizeEthiopianPhone(body.phone);
    if (!phone) throw new AppError("VALIDATION", "Enter a valid Ethiopian phone number like 09xxxxxxxx");
    const user = await db.query<{ id: string }>("SELECT id FROM users WHERE telegram_id = $1", [body.telegramId]);
    if (user.rows.length === 0) throw new AppError("USER_NOT_FOUND", "Open the bot with /start first", 404);
    const registered = await registerUserPhone(db, user.rows[0].id, phone);
    res.json({ ok: true, phone: registered });
  });

  const paymentRequestSchema = z
    .object({
      telegramId: z.number().int().positive(),
      kind: z.enum(["deposit", "withdrawal"]),
      method: z.enum(["telebirr", "cbebirr", "manual"]),
      amount: z.number().int().positive(),
      phone: z.string().max(20).optional(),
      reference: z.string().max(120).optional(),
      paymentMessage: z.string().max(4000).optional(),
    })
    .superRefine((value, ctx) => {
      if (value.kind === "deposit" && value.method !== "telebirr") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["method"],
          message: "Deposits are supported via Telebirr only",
        });
      }
    });

  router.post("/bot/payment-request", actionLimiter, requireBotToken, async (req, res) => {
    const body = parse(paymentRequestSchema, req.body);
    const user = await db.query<{ id: string }>("SELECT id FROM users WHERE telegram_id = $1", [body.telegramId]);
    if (user.rows.length === 0) throw new AppError("USER_NOT_FOUND", "Open the bot with /start first", 404);
    const request = await createPaymentRequest(db, config, {
      userId: user.rows[0].id,
      kind: body.kind,
      method: body.method,
      amount: body.amount,
      phone: body.phone ?? null,
      reference: body.reference ?? null,
      paymentMessage: body.paymentMessage ?? null,
    });
    res.json({ request });
  });

  router.get("/bot/payments", authLimiter, requireBotToken, async (req, res) => {
    const telegramId = Number(req.query.telegramId);
    if (!Number.isInteger(telegramId) || telegramId <= 0) throw new AppError("VALIDATION", "telegramId is required");
    const user = await db.query<{ id: string }>("SELECT id FROM users WHERE telegram_id = $1", [telegramId]);
    if (user.rows.length === 0) {
      res.json({ requests: [] });
      return;
    }
    const requests = await listPaymentRequests(db, { userId: user.rows[0].id, limit: 5 });
    res.json({ requests });
  });

  // Admin actions from the bot (guarded by x-bot-token + ADMIN_TELEGRAM_IDS allowlist).
  async function requireAdminTelegramId(telegramId: number): Promise<string | null> {
    if (!config.adminIds.includes(telegramId)) throw new AppError("FORBIDDEN", "Admin access required", 403);
    const admin = await db.query<{ id: string }>("SELECT id FROM users WHERE telegram_id = $1", [telegramId]);
    return admin.rows[0]?.id ?? null;
  }

  router.get("/bot/admin/payments", authLimiter, requireBotToken, async (req, res) => {
    const telegramId = Number(req.query.telegramId);
    if (!Number.isInteger(telegramId) || telegramId <= 0) throw new AppError("VALIDATION", "telegramId is required");
    await requireAdminTelegramId(telegramId);
    const status = typeof req.query.status === "string" && ["pending", "approved", "rejected"].includes(req.query.status)
      ? (req.query.status as "pending" | "approved" | "rejected")
      : "pending";
    const requests = await listPaymentRequests(db, { status, limit: 15 });
    res.json({ requests });
  });

  router.post("/bot/admin/payments/approve", actionLimiter, requireBotToken, async (req, res) => {
    const body = parse(z.object({ telegramId: z.number().int().positive(), requestId: z.string().min(4).max(36) }), req.body);
    const adminUserId = await requireAdminTelegramId(body.telegramId);
    if (!adminUserId) throw new AppError("FORBIDDEN", "Admin account is not initialized yet (open the bot with /start first)", 403);
    const row = await findPaymentRequestByPrefix(db, body.requestId);
    if (!row) throw new AppError("NOT_FOUND", "Pending request not found (or id is ambiguous)", 404);
    const reviewed = await approvePaymentRequest(db, row.id, adminUserId);
    await db.query(
      `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_user_id, payload, created_at)
       VALUES ($1, $2, 'payment_approve', $3, $4, $5)`,
      [randomUUID(), adminUserId, row.user_id, JSON.stringify({ requestId: row.id, kind: row.kind, amount: row.amount }), new Date()],
    );
    const info = await db.query<{ telegram_id: string | number; first_name: string; language: string }>(
      "SELECT telegram_id, first_name, language FROM users WHERE id = $1",
      [row.user_id],
    );
    res.json({
      ...reviewed,
      telegramId: Number(info.rows[0]?.telegram_id ?? 0),
      firstName: info.rows[0]?.first_name ?? "Player",
      language: info.rows[0]?.language ?? "en",
    });
  });

  router.post("/bot/admin/payments/reject", actionLimiter, requireBotToken, async (req, res) => {
    const body = parse(
      z.object({ telegramId: z.number().int().positive(), requestId: z.string().min(4).max(36), reason: z.string().max(300).optional() }),
      req.body,
    );
    const adminUserId = await requireAdminTelegramId(body.telegramId);
    if (!adminUserId) throw new AppError("FORBIDDEN", "Admin account is not initialized yet (open the bot with /start first)", 403);
    const row = await findPaymentRequestByPrefix(db, body.requestId);
    if (!row) throw new AppError("NOT_FOUND", "Pending request not found (or id is ambiguous)", 404);
    const reviewed = await rejectPaymentRequest(db, row.id, adminUserId, body.reason ?? null);
    await db.query(
      `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_user_id, payload, created_at)
       VALUES ($1, $2, 'payment_reject', $3, $4, $5)`,
      [randomUUID(), adminUserId, row.user_id, JSON.stringify({ requestId: row.id, kind: row.kind, amount: row.amount, reason: body.reason ?? null }), new Date()],
    );
    const info = await db.query<{ telegram_id: string | number; first_name: string; language: string }>(
      "SELECT telegram_id, first_name, language FROM users WHERE id = $1",
      [row.user_id],
    );
    res.json({
      request: reviewed,
      telegramId: Number(info.rows[0]?.telegram_id ?? 0),
      firstName: info.rows[0]?.first_name ?? "Player",
      language: info.rows[0]?.language ?? "en",
    });
  });

  router.post("/bot/language", authLimiter, requireBotToken, async (req, res) => {
    const body = parse(z.object({ telegramId: z.number().int().positive(), language: z.enum(["en", "am"]) }), req.body);
    const updated = await db.query<{ id: string }>("UPDATE users SET language = $1 WHERE telegram_id = $2 RETURNING id", [
      body.language,
      body.telegramId,
    ]);
    if (updated.rows.length === 0) throw new AppError("USER_NOT_FOUND", "User is not registered yet", 404);
    res.json({ ok: true, language: body.language });
  });

  // ------------------------------------------------------------------- admin
  const adjustSchema = z.object({
    targetUserId: z.string().uuid().optional(),
    targetTelegramId: z.number().int().positive().optional(),
    amount: z.number().int().refine((v) => v !== 0, "Amount must be non-zero"),
    reason: z.string().min(1).max(500),
    idempotencyKey: z.string().min(1).max(128),
    // Defaults to the withdrawable Main Wallet when omitted.
    walletKind: z.enum(["main", "play"]).optional(),
  });

  router.post("/admin/adjust", requireAuth, actionLimiter, async (req, res) => {
    const session = getSessionUser(res);
    const body = parse(adjustSchema, req.body);
    const result = await adminAdjustBalance(db, session, body);
    res.json(result);
  });

  router.get("/admin/audit", requireAuth, async (req, res) => {
    const session = getSessionUser(res);
    if (session.role !== "admin" && !config.adminIds.includes(session.telegramId)) {
      throw new AppError("FORBIDDEN", "Admin access required", 403);
    }
    const limit = Math.min(Math.max(1, Number(req.query.limit ?? 50) || 50), 200);
    const rows = await db.query<{ id: string; admin_user_id: string; action: string; target_user_id: string | null; payload: unknown; created_at: Date | string }>(
      "SELECT id, admin_user_id, action, target_user_id, payload, created_at FROM admin_audit_logs ORDER BY created_at DESC LIMIT $1",
      [limit],
    );
    res.json({
      rows: rows.rows.map((r) => ({
        id: r.id,
        adminUserId: r.admin_user_id,
        action: r.action,
        targetUserId: r.target_user_id,
        payload: r.payload,
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      })),
    });
  });

  // Admin Mini App endpoints (authenticated admin session, no bot token needed).
  const requireAdminSession = (res: Response): SessionUser => {
    const session = getSessionUser(res);
    if (session.role !== "admin" && !config.adminIds.includes(session.telegramId)) {
      throw new AppError("FORBIDDEN", "Admin access required", 403);
    }
    return session;
  };

  router.get("/admin/payments", requireAuth, async (req, res) => {
    requireAdminSession(res);
    const status = typeof req.query.status === "string" && ["pending", "approved", "rejected"].includes(req.query.status)
      ? (req.query.status as "pending" | "approved" | "rejected")
      : "pending";
    const requests = await listPaymentRequests(db, { status, limit: 50 });
    res.json({ requests });
  });

  router.post("/admin/payments/:id/approve", requireAuth, actionLimiter, async (req, res) => {
    const session = requireAdminSession(res);
    const requestId = String(req.params.id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new AppError("VALIDATION", "Invalid payment request id");
    const row = await getPaymentRequest(db, requestId);
    if (!row) throw new AppError("NOT_FOUND", "Payment request not found", 404);
    const reviewed = await approvePaymentRequest(db, requestId, session.id);
    await db.query(
      `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_user_id, payload, created_at)
       VALUES ($1, $2, 'payment_approve', $3, $4, $5)`,
      [randomUUID(), session.id, row.user_id, JSON.stringify({ requestId: row.id, kind: row.kind, amount: row.amount }), new Date()],
    );
    const target = await db.query<{ telegram_id: string | number; language: string | null }>(
      "SELECT telegram_id, language FROM users WHERE id = $1",
      [row.user_id],
    );
    if (target.rows[0]) {
      await notifyPaymentDecision(config, {
        telegramId: Number(target.rows[0].telegram_id),
        language: target.rows[0].language,
        kind: row.kind,
        decision: "approved",
        amount: Number(row.amount),
      });
    }
    res.json(reviewed);
  });

  router.post("/admin/payments/:id/reject", requireAuth, actionLimiter, async (req, res) => {
    const session = requireAdminSession(res);
    const requestId = String(req.params.id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new AppError("VALIDATION", "Invalid payment request id");
    const body = parse(z.object({ reason: z.string().max(300).optional() }), req.body ?? {});
    const row = await getPaymentRequest(db, requestId);
    if (!row) throw new AppError("NOT_FOUND", "Payment request not found", 404);
    const reviewed = await rejectPaymentRequest(db, requestId, session.id, body.reason?.trim() || null);
    const reason = body.reason?.trim() || null;
    await db.query(
      `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_user_id, payload, created_at)
       VALUES ($1, $2, 'payment_reject', $3, $4, $5)`,
      [randomUUID(), session.id, row.user_id, JSON.stringify({ requestId: row.id, kind: row.kind, amount: row.amount, reason }), new Date()],
    );
    const target = await db.query<{ telegram_id: string | number; language: string | null }>(
      "SELECT telegram_id, language FROM users WHERE id = $1",
      [row.user_id],
    );
    if (target.rows[0]) {
      await notifyPaymentDecision(config, {
        telegramId: Number(target.rows[0].telegram_id),
        language: target.rows[0].language,
        kind: row.kind,
        decision: "rejected",
        amount: Number(row.amount),
        reason,
      });
    }
    res.json({ request: reviewed });
  });

  // Admin-editable deposit account details (shown by the bot for Telebirr deposits).
  const depositInfoSchema = z.object({
    accountPhone: z.string().min(1).max(40),
    accountName: z.string().min(1).max(120),
    // Optional field; the bot shows it as the support contact in deposit instructions.
    supportUsername: z.string().min(1).max(120).optional(),
  });

  router.get("/admin/deposit-info", requireAuth, async (_req, res) => {
    requireAdminSession(res);
    res.json(await getDepositInfo(db, config));
  });

  router.put("/admin/deposit-info", requireAuth, actionLimiter, async (req, res) => {
    const session = requireAdminSession(res);
    const body = parse(depositInfoSchema, req.body);
    const info = await updateDepositInfo(db, session.id, body);
    await db.query(
      `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_user_id, payload, created_at)
       VALUES ($1, $2, 'deposit_info_update', NULL, $3, $4)`,
      [
        randomUUID(),
        session.id,
        JSON.stringify({
          accountPhone: info.accountPhone,
          accountName: info.accountName,
          supportUsername: info.supportUsername,
        }),
        new Date(),
      ],
    );
    res.json(info);
  });

  return router;
}
