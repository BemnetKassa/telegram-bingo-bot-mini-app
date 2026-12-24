import { randomUUID } from "node:crypto";
import type { LedgerType, WalletBalances, WalletKind } from "@bingo/shared";
import type { Db } from "../db/types";
import { AppError } from "../errors";

export interface MoveInput {
  userId: string;
  type: LedgerType;
  /** Signed integer: positive credits, negative debits. */
  amount: number;
  idempotencyKey: string;
  /**
   * Wallet bucket to move. Defaults to "main" (the withdrawable wallet) so
   * winnings and admin adjustments land there; bonus/deposit credits pass "play".
   */
  walletKind?: WalletKind;
  gameId?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface MoveResult extends WalletBalances {
  entryId: string;
  duplicate: boolean;
  walletKind: WalletKind;
}

interface WalletRow {
  balance: number;
  play_balance: number;
}

interface LedgerRow {
  id: string;
  balance_after: number;
  wallet_kind: string;
}

function toKind(value: unknown): WalletKind {
  return value === "play" ? "play" : "main";
}

function toBalances(row: WalletRow): WalletBalances {
  const mainBalance = Number(row.balance ?? 0);
  const playBalance = Number(row.play_balance ?? 0);
  return { balance: mainBalance + playBalance, playBalance, mainBalance };
}

function pgErrorCode(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}

function parseMetadata(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return typeof raw === "object" ? (raw as Record<string, unknown>) : null;
}

interface InsertEntryInput {
  walletId: string;
  gameId: string | null;
  type: LedgerType;
  amount: number;
  balanceAfter: number;
  idempotencyKey: string;
  walletKind: WalletKind;
  metadata: Record<string, unknown> | null;
  now: Date;
}

async function insertLedgerEntry(tx: Db, entry: InsertEntryInput): Promise<string> {
  const id = randomUUID();
  await tx.query(
    `INSERT INTO ledger_entries (id, wallet_id, game_id, type, amount, balance_after, idempotency_key, metadata, wallet_kind, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      id,
      entry.walletId,
      entry.gameId,
      entry.type,
      entry.amount,
      entry.balanceAfter,
      entry.idempotencyKey,
      entry.metadata ? JSON.stringify(entry.metadata) : null,
      entry.walletKind,
      entry.now,
    ],
  );
  return id;
}

async function readBalances(db: Db, userId: string): Promise<WalletBalances> {
  const res = await db.query<WalletRow>("SELECT balance, play_balance FROM wallets WHERE user_id = $1", [userId]);
  return res.rows.length > 0 ? toBalances(res.rows[0]) : { balance: 0, playBalance: 0, mainBalance: 0 };
}

/**
 * Atomically move coins in one wallet bucket: locks the wallet row, checks for
 * an existing entry with the same idempotency key, appends the ledger entry and
 * updates the cached bucket balance. A bucket can never go negative.
 */
export async function moveCoins(db: Db, input: MoveInput): Promise<MoveResult> {
  if (!Number.isInteger(input.amount) || input.amount === 0) {
    throw new AppError("VALIDATION", "Amount must be a non-zero integer");
  }
  const walletKind = toKind(input.walletKind ?? "main");
  try {
    return await db.transaction(async (tx) => {
      const existing = await tx.query<LedgerRow>(
        "SELECT id, balance_after, wallet_kind FROM ledger_entries WHERE idempotency_key = $1",
        [input.idempotencyKey],
      );
      if (existing.rows.length > 0) {
        const entry = existing.rows[0];
        const balances = await readBalances(tx, input.userId);
        return {
          ...balances,
          entryId: entry.id,
          duplicate: true,
          walletKind: toKind(entry.wallet_kind),
        };
      }

      const wallet = await tx.query<WalletRow>("SELECT balance, play_balance FROM wallets WHERE user_id = $1 FOR UPDATE", [
        input.userId,
      ]);
      if (wallet.rows.length === 0) {
        throw new AppError("WALLET_NOT_FOUND", "Wallet not found", 404);
      }
      const current = toBalances(wallet.rows[0]);
      const currentBucket = walletKind === "main" ? current.mainBalance : current.playBalance;
      const newBucket = currentBucket + input.amount;
      if (newBucket < 0) {
        throw new AppError(
          "INSUFFICIENT_FUNDS",
          walletKind === "main" ? "Insufficient Main Wallet balance" : "Insufficient Play Wallet balance",
          400,
        );
      }
      const newMain = walletKind === "main" ? newBucket : current.mainBalance;
      const newPlay = walletKind === "play" ? newBucket : current.playBalance;

      const now = new Date();
      await tx.query("UPDATE wallets SET balance = $1, play_balance = $2, updated_at = $3 WHERE user_id = $4", [
        newMain,
        newPlay,
        now,
        input.userId,
      ]);
      const entryId = await insertLedgerEntry(tx, {
        walletId: input.userId,
        gameId: input.gameId ?? null,
        type: input.type,
        amount: input.amount,
        balanceAfter: newBucket,
        idempotencyKey: input.idempotencyKey,
        walletKind,
        metadata: input.metadata ?? null,
        now,
      });
      return {
        balance: newMain + newPlay,
        playBalance: newPlay,
        mainBalance: newMain,
        entryId,
        duplicate: false,
        walletKind,
      };
    });
  } catch (err) {
    // Two concurrent requests with the same idempotency key: the loser hits the
    // unique index and returns the winner's result instead of failing.
    if (pgErrorCode(err) === "23505") {
      const existing = await db.query<LedgerRow>(
        "SELECT id, balance_after, wallet_kind FROM ledger_entries WHERE idempotency_key = $1",
        [input.idempotencyKey],
      );
      if (existing.rows.length > 0) {
        const entry = existing.rows[0];
        const balances = await readBalances(db, input.userId);
        return {
          ...balances,
          entryId: entry.id,
          duplicate: true,
          walletKind: toKind(entry.wallet_kind),
        };
      }
    }
    throw err;
  }
}

export interface BuyInInput {
  userId: string;
  /** Positive integer cost to debit. */
  amount: number;
  /** Base idempotency key; bucket suffixes ":play" / ":main" are appended. */
  idempotencyKey: string;
  gameId?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface BuyInResult extends WalletBalances {
  entryIds: string[];
  duplicate: boolean;
  playDebited: number;
  mainDebited: number;
}

interface BucketEntryRow {
  id: string;
  amount: number;
  wallet_kind: string;
}

async function findBucketEntries(db: Db, baseKey: string): Promise<BucketEntryRow[]> {
  const res = await db.query<BucketEntryRow>(
    "SELECT id, amount, wallet_kind FROM ledger_entries WHERE idempotency_key IN ($1, $2, $3) ORDER BY wallet_kind",
    [baseKey, `${baseKey}:play`, `${baseKey}:main`],
  );
  return res.rows;
}

function debitsFromEntries(rows: BucketEntryRow[]): { playDebited: number; mainDebited: number } {
  let playDebited = 0;
  let mainDebited = 0;
  for (const row of rows) {
    if (toKind(row.wallet_kind) === "play") playDebited += -Number(row.amount);
    else mainDebited += -Number(row.amount);
  }
  return { playDebited, mainDebited };
}

/**
 * Debits a game entry fee Play Wallet first, then Main Wallet for any shortfall.
 * Both buckets are updated atomically and each moved bucket gets its own ledger
 * row (keyed "<base>:play" / "<base>:main") recording the original split so a
 * later refund can restore it exactly.
 */
export async function debitBuyIn(db: Db, input: BuyInInput): Promise<BuyInResult> {
  if (!Number.isInteger(input.amount) || input.amount <= 0) {
    throw new AppError("VALIDATION", "Amount must be a positive integer");
  }
  const baseKey = input.idempotencyKey;
  const playKey = `${baseKey}:play`;
  const mainKey = `${baseKey}:main`;

  try {
    return await db.transaction(async (tx) => {
      const wallet = await tx.query<WalletRow>(
        "SELECT balance, play_balance FROM wallets WHERE user_id = $1 FOR UPDATE",
        [input.userId],
      );
      if (wallet.rows.length === 0) throw new AppError("WALLET_NOT_FOUND", "Wallet not found", 404);
      const balances = toBalances(wallet.rows[0]);

      const existing = await tx.query<BucketEntryRow>(
        "SELECT id, amount, wallet_kind FROM ledger_entries WHERE idempotency_key IN ($1, $2, $3) ORDER BY wallet_kind",
        [baseKey, playKey, mainKey],
      );
      if (existing.rows.length > 0) {
        return {
          ...balances,
          entryIds: existing.rows.map((row) => row.id),
          duplicate: true,
          ...debitsFromEntries(existing.rows),
        };
      }

      const playDebited = Math.min(balances.playBalance, input.amount);
      const mainDebited = input.amount - playDebited;
      if (mainDebited > balances.mainBalance) {
        throw new AppError("INSUFFICIENT_FUNDS", "Insufficient balance", 400);
      }
      const newPlay = balances.playBalance - playDebited;
      const newMain = balances.mainBalance - mainDebited;

      const now = new Date();
      await tx.query("UPDATE wallets SET balance = $1, play_balance = $2, updated_at = $3 WHERE user_id = $4", [
        newMain,
        newPlay,
        now,
        input.userId,
      ]);

      const baseMeta = input.metadata ?? {};
      const entryIds: string[] = [];
      if (playDebited > 0) {
        entryIds.push(
          await insertLedgerEntry(tx, {
            walletId: input.userId,
            gameId: input.gameId ?? null,
            type: "buy_in",
            amount: -playDebited,
            balanceAfter: newPlay,
            idempotencyKey: playKey,
            walletKind: "play",
            metadata: {
              ...baseMeta,
              bucket: "play",
              totalAmount: input.amount,
              playPortion: playDebited,
              mainPortion: mainDebited,
            },
            now,
          }),
        );
      }
      if (mainDebited > 0) {
        entryIds.push(
          await insertLedgerEntry(tx, {
            walletId: input.userId,
            gameId: input.gameId ?? null,
            type: "buy_in",
            amount: -mainDebited,
            balanceAfter: newMain,
            idempotencyKey: mainKey,
            walletKind: "main",
            metadata: {
              ...baseMeta,
              bucket: "main",
              totalAmount: input.amount,
              playPortion: playDebited,
              mainPortion: mainDebited,
            },
            now,
          }),
        );
      }

      return {
        balance: newMain + newPlay,
        playBalance: newPlay,
        mainBalance: newMain,
        entryIds,
        duplicate: false,
        playDebited,
        mainDebited,
      };
    });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      const rows = await findBucketEntries(db, baseKey);
      if (rows.length > 0) {
        const balances = await readBalances(db, input.userId);
        return {
          ...balances,
          entryIds: rows.map((row) => row.id),
          duplicate: true,
          ...debitsFromEntries(rows),
        };
      }
    }
    throw err;
  }
}

export interface RefundInput {
  userId: string;
  /** Positive integer amount to return. */
  amount: number;
  /** Base idempotency key; bucket suffixes ":play" / ":main" are appended. */
  idempotencyKey: string;
  gameId?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface RefundResult extends WalletBalances {
  entryIds: string[];
  duplicate: boolean;
  playRefunded: number;
  mainRefunded: number;
}

function creditsFromEntries(rows: BucketEntryRow[]): { playRefunded: number; mainRefunded: number } {
  let playRefunded = 0;
  let mainRefunded = 0;
  for (const row of rows) {
    if (toKind(row.wallet_kind) === "play") playRefunded += Number(row.amount);
    else mainRefunded += Number(row.amount);
  }
  return { playRefunded, mainRefunded };
}

/**
 * Works out how much of a refund goes back to each wallet, mirroring how the
 * original buy-in was split between Play and Main. Buy-ins from before the
 * two-wallet split (no split metadata) were paid from the old single balance,
 * which is now the Main Wallet, so those refunds go to Main.
 */
async function resolveRefundSplit(
  db: Db,
  input: RefundInput,
): Promise<{ playRefunded: number; mainRefunded: number }> {
  const allMain = { playRefunded: 0, mainRefunded: input.amount };
  if (!input.gameId) return allMain;
  const res = await db.query<{ amount: number; metadata: unknown }>(
    "SELECT amount, metadata FROM ledger_entries WHERE wallet_id = $1 AND game_id = $2 AND type = 'buy_in' ORDER BY created_at, id",
    [input.userId, input.gameId],
  );
  if (res.rows.length === 0) return allMain;

  const totalBuyIn = res.rows.reduce((sum, row) => sum + -Number(row.amount), 0);
  if (totalBuyIn <= 0) return allMain;

  let split: Record<string, unknown> | null = null;
  for (const row of res.rows) {
    const meta = parseMetadata(row.metadata);
    if (meta && typeof meta.playPortion === "number" && typeof meta.mainPortion === "number") {
      split = meta;
      break;
    }
  }
  if (!split) return allMain;

  const playPortion = Math.max(0, Number(split.playPortion));
  const cartelas = Array.isArray(split.cartelas)
    ? split.cartelas.filter((value): value is number => typeof value === "number")
    : null;
  const refundCartela =
    input.metadata && typeof input.metadata.cartela === "number" ? input.metadata.cartela : null;

  let playRefunded: number;
  if (cartelas && cartelas.length > 0 && refundCartela !== null && cartelas.includes(refundCartela)) {
    const perCartela = totalBuyIn / cartelas.length;
    if (Number.isInteger(perCartela) && input.amount === perCartela) {
      // Exact per-cartela allocation so refunding every cartela restores the
      // original Play/Main split to the birr.
      const index = cartelas.indexOf(refundCartela);
      const base = Math.floor(playPortion / cartelas.length);
      const remainder = playPortion % cartelas.length;
      playRefunded = base + (index < remainder ? 1 : 0);
    } else {
      playRefunded =
        input.amount >= totalBuyIn
          ? playPortion
          : Math.min(playPortion, Math.floor((playPortion * input.amount) / totalBuyIn));
    }
  } else {
    playRefunded =
      input.amount >= totalBuyIn
        ? playPortion
        : Math.min(playPortion, Math.floor((playPortion * input.amount) / totalBuyIn));
  }
  playRefunded = Math.max(0, Math.min(input.amount, playRefunded));
  return { playRefunded, mainRefunded: input.amount - playRefunded };
}

/**
 * Credits a refund back to the wallets that funded the original buy-in (Play
 * first, then Main). Idempotent per base key, with per-bucket ledger rows.
 */
export async function creditRefund(db: Db, input: RefundInput): Promise<RefundResult> {
  if (!Number.isInteger(input.amount) || input.amount <= 0) {
    throw new AppError("VALIDATION", "Amount must be a positive integer");
  }
  const baseKey = input.idempotencyKey;
  const playKey = `${baseKey}:play`;
  const mainKey = `${baseKey}:main`;

  try {
    return await db.transaction(async (tx) => {
      const wallet = await tx.query<WalletRow>(
        "SELECT balance, play_balance FROM wallets WHERE user_id = $1 FOR UPDATE",
        [input.userId],
      );
      if (wallet.rows.length === 0) throw new AppError("WALLET_NOT_FOUND", "Wallet not found", 404);
      const balances = toBalances(wallet.rows[0]);

      const existing = await tx.query<BucketEntryRow>(
        "SELECT id, amount, wallet_kind FROM ledger_entries WHERE idempotency_key IN ($1, $2, $3) ORDER BY wallet_kind",
        [baseKey, playKey, mainKey],
      );
      if (existing.rows.length > 0) {
        return {
          ...balances,
          entryIds: existing.rows.map((row) => row.id),
          duplicate: true,
          ...creditsFromEntries(existing.rows),
        };
      }

      const { playRefunded, mainRefunded } = await resolveRefundSplit(tx, input);
      const newPlay = balances.playBalance + playRefunded;
      const newMain = balances.mainBalance + mainRefunded;

      const now = new Date();
      await tx.query("UPDATE wallets SET balance = $1, play_balance = $2, updated_at = $3 WHERE user_id = $4", [
        newMain,
        newPlay,
        now,
        input.userId,
      ]);

      const baseMeta = input.metadata ?? {};
      const entryIds: string[] = [];
      if (playRefunded > 0) {
        entryIds.push(
          await insertLedgerEntry(tx, {
            walletId: input.userId,
            gameId: input.gameId ?? null,
            type: "refund",
            amount: playRefunded,
            balanceAfter: newPlay,
            idempotencyKey: playKey,
            walletKind: "play",
            metadata: {
              ...baseMeta,
              bucket: "play",
              totalAmount: input.amount,
              playPortion: playRefunded,
              mainPortion: mainRefunded,
            },
            now,
          }),
        );
      }
      if (mainRefunded > 0) {
        entryIds.push(
          await insertLedgerEntry(tx, {
            walletId: input.userId,
            gameId: input.gameId ?? null,
            type: "refund",
            amount: mainRefunded,
            balanceAfter: newMain,
            idempotencyKey: mainKey,
            walletKind: "main",
            metadata: {
              ...baseMeta,
              bucket: "main",
              totalAmount: input.amount,
              playPortion: playRefunded,
              mainPortion: mainRefunded,
            },
            now,
          }),
        );
      }

      return {
        balance: newMain + newPlay,
        playBalance: newPlay,
        mainBalance: newMain,
        entryIds,
        duplicate: false,
        playRefunded,
        mainRefunded,
      };
    });
  } catch (err) {
    if (pgErrorCode(err) === "23505") {
      const rows = await findBucketEntries(db, baseKey);
      if (rows.length > 0) {
        const balances = await readBalances(db, input.userId);
        return {
          ...balances,
          entryIds: rows.map((row) => row.id),
          duplicate: true,
          ...creditsFromEntries(rows),
        };
      }
    }
    throw err;
  }
}

/** Both wallet balances for a player. `balance` is their total. */
export async function getWallet(db: Db, userId: string): Promise<WalletBalances> {
  const res = await db.query<WalletRow>("SELECT balance, play_balance FROM wallets WHERE user_id = $1", [userId]);
  if (res.rows.length === 0) throw new AppError("WALLET_NOT_FOUND", "Wallet not found", 404);
  return toBalances(res.rows[0]);
}

/** Total ETB across Play and Main wallets. */
export async function getBalance(db: Db, userId: string): Promise<number> {
  return (await getWallet(db, userId)).balance;
}

export interface LedgerRowView {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  walletKind: WalletKind;
  gameId: string | null;
  createdAt: Date | string;
}

export async function listLedger(db: Db, userId: string, limit = 50): Promise<LedgerRowView[]> {
  const capped = Math.min(Math.max(1, Math.floor(limit)), 100);
  const res = await db.query<{
    id: string;
    type: string;
    amount: number;
    balance_after: number;
    wallet_kind: string;
    game_id: string | null;
    created_at: Date | string;
  }>(
    `SELECT id, type, amount, balance_after, wallet_kind, game_id, created_at
     FROM ledger_entries WHERE wallet_id = $1
     ORDER BY created_at DESC, id DESC LIMIT $2`,
    [userId, capped],
  );
  return res.rows.map((r) => ({
    id: r.id,
    type: r.type,
    amount: Number(r.amount),
    balanceAfter: Number(r.balance_after),
    walletKind: toKind(r.wallet_kind),
    gameId: r.game_id,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}
