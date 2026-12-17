import { randomUUID } from "node:crypto";
import type { LedgerType } from "@bingo/shared";
import type { Db } from "../db/types";
import { AppError } from "../errors";

export interface MoveInput {
  userId: string;
  type: LedgerType;
  /** Signed integer: positive credits, negative debits. */
  amount: number;
  idempotencyKey: string;
  gameId?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface MoveResult {
  balance: number;
  entryId: string;
  duplicate: boolean;
}

interface LedgerRow {
  id: string;
  balance_after: number;
}

/**
 * Atomically move coins: locks the wallet row, checks for an existing entry
 * with the same idempotency key, appends the ledger entry and updates the
 * cached balance. Balance can never go negative.
 */
export async function moveCoins(db: Db, input: MoveInput): Promise<MoveResult> {
  if (!Number.isInteger(input.amount) || input.amount === 0) {
    throw new AppError("VALIDATION", "Amount must be a non-zero integer");
  }
  try {
    return await db.transaction(async (tx) => {
      const existing = await tx.query<LedgerRow>(
        "SELECT id, balance_after FROM ledger_entries WHERE idempotency_key = $1",
        [input.idempotencyKey],
      );
      if (existing.rows.length > 0) {
        return { balance: Number(existing.rows[0].balance_after), entryId: existing.rows[0].id, duplicate: true };
      }

      const wallet = await tx.query<{ balance: number }>(
        "SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE",
        [input.userId],
      );
      if (wallet.rows.length === 0) {
        throw new AppError("WALLET_NOT_FOUND", "Wallet not found", 404);
      }
      const current = Number(wallet.rows[0].balance);
      const newBalance = current + input.amount;
      if (newBalance < 0) {
        throw new AppError("INSUFFICIENT_FUNDS", "Insufficient balance", 400);
      }

      const now = new Date();
      await tx.query("UPDATE wallets SET balance = $1, updated_at = $2 WHERE user_id = $3", [newBalance, now, input.userId]);
      const entryId = randomUUID();
      await tx.query(
        `INSERT INTO ledger_entries (id, wallet_id, game_id, type, amount, balance_after, idempotency_key, metadata, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          entryId,
          input.userId,
          input.gameId ?? null,
          input.type,
          input.amount,
          newBalance,
          input.idempotencyKey,
          input.metadata ? JSON.stringify(input.metadata) : null,
          now,
        ],
      );
      return { balance: newBalance, entryId, duplicate: false };
    });
  } catch (err) {
    // Two concurrent requests with the same idempotency key: the loser hits the
    // unique index and returns the winner's result instead of failing.
    const pgCode = (err as { code?: string } | null)?.code;
    if (pgCode === "23505") {
      const existing = await db.query<LedgerRow>(
        "SELECT id, balance_after FROM ledger_entries WHERE idempotency_key = $1",
        [input.idempotencyKey],
      );
      if (existing.rows.length > 0) {
        return { balance: Number(existing.rows[0].balance_after), entryId: existing.rows[0].id, duplicate: true };
      }
    }
    throw err;
  }
}

export async function getBalance(db: Db, userId: string): Promise<number> {
  const res = await db.query<{ balance: number }>("SELECT balance FROM wallets WHERE user_id = $1", [userId]);
  if (res.rows.length === 0) throw new AppError("WALLET_NOT_FOUND", "Wallet not found", 404);
  return Number(res.rows[0].balance);
}

export interface LedgerRowView {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  gameId: string | null;
  createdAt: Date | string;
}

export async function listLedger(db: Db, userId: string, limit = 50): Promise<LedgerRowView[]> {
  const capped = Math.min(Math.max(1, Math.floor(limit)), 100);
  const res = await db.query<{ id: string; type: string; amount: number; balance_after: number; game_id: string | null; created_at: Date | string }>(
    `SELECT id, type, amount, balance_after, game_id, created_at
     FROM ledger_entries WHERE wallet_id = $1
     ORDER BY created_at DESC, id DESC LIMIT $2`,
    [userId, capped],
  );
  return res.rows.map((r) => ({
    id: r.id,
    type: r.type,
    amount: Number(r.amount),
    balanceAfter: Number(r.balance_after),
    gameId: r.game_id,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}
