import { randomUUID } from "node:crypto";
import type { AppConfig } from "../config";
import type { Db } from "../db/types";
import { AppError } from "../errors";
import { moveCoins } from "./wallet";

/** Accepts 09xxxxxxxx, 9xxxxxxxx, 2519xxxxxxxx or +2519xxxxxxxx and returns +2519xxxxxxxx. */
export function normalizeEthiopianPhone(raw: string): string | null {
  const cleaned = (raw ?? "").replace(/[\s()\-.]/g, "");
  const match = /^(?:\+?251|0)?(9\d{8})$/.exec(cleaned);
  return match ? `+251${match[1]}` : null;
}

/**
 * Attach an Ethiopian phone number to an existing player account. Used by both
 * the Telegram bot registration flow and the Mini App first-time onboarding.
 */
export async function registerUserPhone(db: Db, userId: string, rawPhone: string): Promise<string> {
  const phone = normalizeEthiopianPhone(rawPhone);
  if (!phone) throw new AppError("VALIDATION", "Enter a valid Ethiopian phone number like 09xxxxxxxx");
  const user = await db.query<{ id: string; phone: string | null }>(
    "SELECT id, phone FROM users WHERE id = $1",
    [userId],
  );
  if (user.rows.length === 0) throw new AppError("USER_NOT_FOUND", "Player not found", 404);
  if (user.rows[0].phone) {
    throw new AppError("ALREADY_REGISTERED", "This account already has a phone number", 409);
  }
  const taken = await db.query<{ id: string }>("SELECT id FROM users WHERE phone = $1", [phone]);
  if (taken.rows.length > 0) {
    throw new AppError("PHONE_TAKEN", "This phone number is already registered", 409);
  }
  try {
    await db.query("UPDATE users SET phone = $1, registered_at = $2 WHERE id = $3", [
      phone,
      new Date(),
      userId,
    ]);
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "23505") {
      throw new AppError("PHONE_TAKEN", "This phone number is already registered", 409);
    }
    throw err;
  }
  return phone;
}

export interface UserPaymentInfo {
  id: string;
  telegramId: number;
  phone: string | null;
  firstName: string;
  username: string | null;
  gamesPlayed: number;
}

export async function getUserPaymentInfo(db: Db, userId: string): Promise<UserPaymentInfo | null> {
  const res = await db.query<{
    id: string;
    telegram_id: string | number;
    phone: string | null;
    first_name: string;
    username: string | null;
    games_played: number | string;
  }>(
    `SELECT u.id, u.telegram_id, u.phone, u.first_name, u.username,
            (SELECT COUNT(*) FROM game_players gp JOIN games g ON g.id = gp.game_id
              WHERE gp.user_id = u.id AND g.status = 'finished')
            + (SELECT COUNT(DISTINCT be.round_id) FROM bingo_entries be JOIN bingo_rounds br ON br.id = be.round_id
                WHERE be.user_id = u.id AND br.phase = 'finished'
                  AND be.status IN ('won', 'lost')
                  AND COALESCE(br.winner_name, '') <> 'Round cancelled') AS games_played
       FROM users u WHERE u.id = $1`,
    [userId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    telegramId: Number(row.telegram_id),
    phone: row.phone,
    firstName: row.first_name,
    username: row.username,
    gamesPlayed: Number(row.games_played ?? 0),
  };
}

export async function countFinishedGames(db: Db, userId: string): Promise<number> {
  const res = await db.query<{ n: number | string }>(
    `SELECT
       (SELECT COUNT(*) FROM game_players gp JOIN games g ON g.id = gp.game_id
         WHERE gp.user_id = $1 AND g.status = 'finished')
       + (SELECT COUNT(DISTINCT be.round_id) FROM bingo_entries be JOIN bingo_rounds br ON br.id = be.round_id
           WHERE be.user_id = $1 AND br.phase = 'finished'
             AND be.status IN ('won', 'lost')
             AND COALESCE(br.winner_name, '') <> 'Round cancelled') AS n`,
    [userId],
  );
  return Number(res.rows[0]?.n ?? 0);
}

export type PaymentKind = "deposit" | "withdrawal";
export type PaymentMethod = "telebirr" | "cbebirr" | "manual";
export type PaymentStatus = "pending" | "approved" | "rejected";

export interface PaymentRequestRow {
  id: string;
  user_id: string;
  kind: PaymentKind;
  method: PaymentMethod;
  phone: string;
  amount: number;
  reference: string | null;
  payment_message: string | null;
  status: PaymentStatus;
  note: string | null;
  created_at: Date | string;
  reviewed_at: Date | string | null;
  reviewed_by: string | null;
  ledger_id: string | null;
}

export interface PaymentRequestView {
  id: string;
  kind: PaymentKind;
  method: PaymentMethod;
  phone: string;
  amount: number;
  reference: string | null;
  /** Pasted Telebirr confirmation message attached to a deposit request. */
  paymentMessage: string | null;
  status: PaymentStatus;
  note: string | null;
  createdAt: string;
  telegramId?: number;
  firstName?: string;
  username?: string | null;
  gamesPlayed?: number;
}

function toView(row: PaymentRequestRow): PaymentRequestView {
  return {
    id: row.id,
    kind: row.kind,
    method: row.method,
    phone: row.phone,
    amount: Number(row.amount),
    reference: row.reference,
    paymentMessage: row.payment_message ?? null,
    status: row.status,
    note: row.note,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

export interface CreatePaymentInput {
  userId: string;
  kind: PaymentKind;
  method: PaymentMethod;
  amount: number;
  phone?: string | null;
  reference?: string | null;
  /** Full pasted Telebirr transfer-confirmation message for admin verification. */
  paymentMessage?: string | null;
}

/** Maximum stored/displayed length of a pasted Telebirr confirmation message. */
export const MAX_PAYMENT_MESSAGE_LENGTH = 4000;

/**
 * Creates a pending manual payment request. Deposits are credited only when an
 * admin approves. Withdrawals are checked against the 10-game rule and balance
 * up front, then the requested amount is debited from the Main Wallet
 * immediately so the player cannot spend funds that are awaiting payout. A
 * rejected withdrawal is refunded to the Main Wallet.
 */
export async function createPaymentRequest(db: Db, config: AppConfig, input: CreatePaymentInput): Promise<PaymentRequestView> {
  if (input.kind === "deposit" && input.method !== "telebirr") {
    throw new AppError("VALIDATION", "Deposits are supported via Telebirr only");
  }
  if (!Number.isInteger(input.amount) || input.amount <= 0) {
    throw new AppError("VALIDATION", "Amount must be a positive whole number");
  }
  if (input.amount > 1_000_000) throw new AppError("VALIDATION", "Amount is too large");

  const info = await getUserPaymentInfo(db, input.userId);
  if (!info) throw new AppError("USER_NOT_FOUND", "Player not found", 404);
  if (!info.phone) throw new AppError("NOT_REGISTERED", "Register your phone number first", 400);

  const phone = input.phone ? normalizeEthiopianPhone(input.phone) : info.phone;
  if (!phone) throw new AppError("VALIDATION", "Enter a valid Ethiopian phone number (09xxxxxxxx)");

  if (input.kind === "withdrawal") {
    if (info.gamesPlayed < config.minGamesForWithdraw) {
      throw new AppError(
        "WITHDRAW_LOCKED",
        `You must play at least ${config.minGamesForWithdraw} games before withdrawing (you have ${info.gamesPlayed})`,
        400,
      );
    }
    // Only the Main Wallet (winnings + existing balances) is withdrawable; Play Wallet
    // credit from deposits/welcome/referral bonuses can only be used for games.
    const balance = await db.query<{ balance: number }>("SELECT balance FROM wallets WHERE user_id = $1", [input.userId]);
    const current = Number(balance.rows[0]?.balance ?? 0);
    if (input.amount > current) {
      throw new AppError("INSUFFICIENT_FUNDS", "Insufficient withdrawable Main Wallet balance", 400);
    }
  }

  const paymentMessage = input.paymentMessage?.trim().slice(0, MAX_PAYMENT_MESSAGE_LENGTH) || null;
  const id = randomUUID();
  const now = new Date();
  if (input.kind === "withdrawal") {
    // Debit and request creation happen atomically: either both commit (funds
    // are held immediately) or the whole transaction rolls back (no request).
    // The idempotency key matches approval so approving later cannot debit twice.
    await db.transaction(async (tx) => {
      const move = await moveCoins(tx, {
        userId: input.userId,
        type: "withdrawal",
        amount: -input.amount,
        idempotencyKey: `payment:${id}`,
        walletKind: "main",
        metadata: { requestId: id, method: input.method, phone },
      });
      await tx.query(
        `INSERT INTO payment_requests (id, user_id, kind, method, phone, amount, reference, payment_message, status, created_at, ledger_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9, $10)`,
        [id, input.userId, input.kind, input.method, phone, input.amount, input.reference ?? null, paymentMessage, now, move.entryId],
      );
    });
  } else {
    await db.query(
      `INSERT INTO payment_requests (id, user_id, kind, method, phone, amount, reference, payment_message, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9)`,
      [id, input.userId, input.kind, input.method, phone, input.amount, input.reference ?? null, paymentMessage, now],
    );
  }
  return {
    id,
    kind: input.kind,
    method: input.method,
    phone,
    amount: input.amount,
    reference: input.reference ?? null,
    paymentMessage,
    status: "pending",
    note: null,
    createdAt: now.toISOString(),
  };
}

export async function listPaymentRequests(
  db: Db,
  opts: { status?: PaymentStatus; userId?: string; limit?: number } = {},
): Promise<PaymentRequestView[]> {
  const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 20)), 100);
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (opts.status) {
    params.push(opts.status);
    conditions.push(`p.status = $${params.length}`);
  }
  if (opts.userId) {
    params.push(opts.userId);
    conditions.push(`p.user_id = $${params.length}`);
  }
  params.push(limit);
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const res = await db.query<PaymentRequestRow & { telegram_id: string | number; first_name: string; username: string | null }>(
    `SELECT p.*, u.telegram_id, u.first_name, u.username
       FROM payment_requests p JOIN users u ON u.id = p.user_id
       ${where}
       ORDER BY p.created_at DESC LIMIT $${params.length}`,
    params,
  );
  return res.rows.map((row) => ({
    ...toView(row),
    telegramId: Number(row.telegram_id),
    firstName: row.first_name,
    username: row.username,
  }));
}

export async function getPaymentRequest(db: Db, id: string): Promise<PaymentRequestRow | null> {
  const res = await db.query<PaymentRequestRow>("SELECT * FROM payment_requests WHERE id = $1", [id]);
  return res.rows[0] ?? null;
}

/** Resolves a full id or a unique id prefix (what admins see in the bot). */
export async function findPaymentRequestByPrefix(db: Db, prefix: string): Promise<PaymentRequestRow | null> {
  const clean = (prefix ?? "").trim().toLowerCase();
  if (!/^[0-9a-f-]{4,36}$/.test(clean)) return null;
  const res = await db.query<PaymentRequestRow>(
    "SELECT * FROM payment_requests WHERE id::text LIKE $1 ORDER BY created_at DESC LIMIT 2",
    [`${clean}%`],
  );
  if (res.rows.length !== 1) return null;
  return res.rows[0];
}

export interface ReviewResult {
  request: PaymentRequestView;
  /** Total of Play + Main wallets after approval. */
  balance: number;
  playBalance: number;
  mainBalance: number;
}

/**
 * Approves a pending request: deposits are credited to the Play Wallet,
 * withdrawals are debited from the Main Wallet, both idempotently. New
 * withdrawals were already debited when the request was created, so the debit
 * is a no-op via its idempotency key; older pending withdrawals are debited here.
 */
export async function approvePaymentRequest(db: Db, requestId: string, adminUserId: string | null): Promise<ReviewResult> {
  const result = await db.transaction(async (tx) => {
    const found = await tx.query<PaymentRequestRow>("SELECT * FROM payment_requests WHERE id = $1 FOR UPDATE", [requestId]);
    const row = found.rows[0];
    if (!row) throw new AppError("NOT_FOUND", "Payment request not found", 404);
    if (row.status !== "pending") throw new AppError("ALREADY_REVIEWED", `Request is already ${row.status}`, 409);

    const amount = Number(row.amount);
    const isDeposit = row.kind === "deposit";
    const move = await moveCoins(tx, {
      userId: row.user_id,
      type: isDeposit ? "deposit" : "withdrawal",
      amount: isDeposit ? amount : -amount,
      idempotencyKey: `payment:${row.id}`,
      walletKind: isDeposit ? "play" : "main",
      metadata: { requestId: row.id, method: row.method, phone: row.phone },
    });

    const now = new Date();
    const updated = await tx.query<PaymentRequestRow>(
      `UPDATE payment_requests SET status = 'approved', reviewed_at = $1, reviewed_by = $2, ledger_id = $3
       WHERE id = $4 RETURNING *`,
      [now, adminUserId, move.entryId, row.id],
    );
    return {
      request: toView(updated.rows[0]),
      balance: move.balance,
      playBalance: move.playBalance,
      mainBalance: move.mainBalance,
    };
  });
  return result;
}

export async function rejectPaymentRequest(
  db: Db,
  requestId: string,
  adminUserId: string | null,
  reason: string | null,
): Promise<PaymentRequestView> {
  return db.transaction(async (tx) => {
    const found = await tx.query<PaymentRequestRow>("SELECT * FROM payment_requests WHERE id = $1 FOR UPDATE", [requestId]);
    const row = found.rows[0];
    if (!row) throw new AppError("NOT_FOUND", "Payment request not found", 404);
    if (row.status !== "pending") throw new AppError("ALREADY_REVIEWED", `Request is already ${row.status}`, 409);

    if (row.kind === "withdrawal") {
      // New withdrawals are debited when created; return the held funds to the
      // Main Wallet on rejection. Older pending requests (created before the
      // immediate-debit change) have no withdrawal ledger entry, so nothing to refund.
      const debit = await tx.query<{ id: string }>(
        "SELECT id FROM ledger_entries WHERE idempotency_key = $1 AND type = 'withdrawal'",
        [`payment:${row.id}`],
      );
      if (debit.rows.length > 0) {
        await moveCoins(tx, {
          userId: row.user_id,
          type: "refund",
          amount: Number(row.amount),
          idempotencyKey: `payment:${row.id}:refund`,
          walletKind: "main",
          metadata: { requestId: row.id, kind: "withdrawal_refund", reason },
        });
      }
    }

    const updated = await tx.query<PaymentRequestRow>(
      `UPDATE payment_requests SET status = 'rejected', reviewed_at = $1, reviewed_by = $2, note = $3
       WHERE id = $4 RETURNING *`,
      [new Date(), adminUserId, reason, requestId],
    );
    return toView(updated.rows[0]);
  });
}
