import { randomUUID } from "node:crypto";
import { randomCode } from "@bingo/shared";
import type { AppConfig } from "../config";
import type { Db } from "../db/types";
import { AppError } from "../errors";
import { signSession, type SessionUser } from "../auth/jwt";
import { moveCoins } from "./wallet";

export interface UserRow {
  id: string;
  telegram_id: string | number;
  username: string | null;
  first_name: string;
  last_name: string | null;
  language: string;
  role: string;
  is_banned: boolean;
  referral_code: string;
  referred_by: string | null;
  phone: string | null;
}

export interface LoginParams {
  telegramId: number;
  firstName: string;
  lastName?: string | null;
  username?: string | null;
  language?: string | null;
  startParam?: string | null;
}

export interface PublicUser {
  id: string;
  telegramId: number;
  firstName: string;
  lastName: string | null;
  username: string | null;
  language: string;
  role: string;
  referralCode: string;
  phone: string | null;
}

export interface LoginResult {
  token: string;
  user: PublicUser;
  /** Total of Play + Main wallets. */
  balance: number;
  playBalance: number;
  mainBalance: number;
  startedParam?: string;
}

function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    telegramId: Number(row.telegram_id),
    firstName: row.first_name,
    lastName: row.last_name,
    username: row.username,
    language: row.language,
    role: row.role,
    referralCode: row.referral_code,
    phone: row.phone ?? null,
  };
}

function normalizeLanguage(lang?: string | null): string {
  const lower = (lang ?? "").toLowerCase();
  return lower.startsWith("am") ? "am" : "en";
}

/**
 * Register or log in a Telegram user. Creates the wallet and the signup grant
 * on first login, applies admin role from config, and records a pending
 * referral when launched with a "ref_<code>" start parameter.
 */
export async function loginOrRegister(db: Db, config: AppConfig, params: LoginParams): Promise<LoginResult> {
  const isAdmin = config.adminIds.includes(params.telegramId);
  const role = isAdmin ? "admin" : "player";
  const now = new Date();

  const result = await db.transaction(async (tx) => {
    const existing = await tx.query<UserRow>("SELECT * FROM users WHERE telegram_id = $1", [params.telegramId]);
    let user = existing.rows[0];
    let newReferral: { referrerId: string; referralId: string } | null = null;

    if (user) {
      if (user.is_banned) throw new AppError("BANNED", "This account is banned", 403);
      await tx.query(
        `UPDATE users SET username = $1, first_name = $2, last_name = $3, last_seen_at = $4,
           language = COALESCE($5, language), role = $6 WHERE id = $7`,
        [
          params.username ?? user.username,
          params.firstName || user.first_name,
          params.lastName ?? user.last_name,
          now,
          params.language ? normalizeLanguage(params.language) : null,
          role,
          user.id,
        ],
      );
      const refreshed = await tx.query<UserRow>("SELECT * FROM users WHERE id = $1", [user.id]);
      user = refreshed.rows[0];
    } else {
      const id = randomUUID();
      let referredBy: string | null = null;
      const refCode = params.startParam?.startsWith("ref_") ? params.startParam.slice(4).toUpperCase() : null;
      if (refCode) {
        const referrer = await tx.query<{ id: string }>("SELECT id FROM users WHERE referral_code = $1", [refCode]);
        if (referrer.rows.length > 0) referredBy = referrer.rows[0].id;
      }
      const referralCode = randomCode(8);
      await tx.query(
        `INSERT INTO users (id, telegram_id, username, first_name, last_name, language, role, referral_code, referred_by, created_at, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
        [
          id,
          params.telegramId,
          params.username ?? null,
          params.firstName || "Player",
          params.lastName ?? null,
          normalizeLanguage(params.language),
          role,
          referralCode,
          referredBy,
          now,
        ],
      );
      await tx.query("INSERT INTO wallets (user_id, balance, updated_at) VALUES ($1, 0, $2)", [id, now]);
      if (config.startingGrant > 0) {
        // The welcome bonus is Play Wallet credit (usable for games, not withdrawable).
        await moveCoins(tx, {
          userId: id,
          type: "signup_grant",
          amount: config.startingGrant,
          idempotencyKey: `signup:${id}`,
          walletKind: "play",
        });
      }
      if (referredBy) {
        const referralId = randomUUID();
        await tx.query(
          "INSERT INTO referrals (id, referrer_id, referee_id, status, created_at) VALUES ($1, $2, $3, 'pending', $4)",
          [referralId, referredBy, id, now],
        );
        newReferral = { referrerId: referredBy, referralId };
      }
      const created = await tx.query<UserRow>("SELECT * FROM users WHERE id = $1", [id]);
      user = created.rows[0];
    }

    const wallet = await tx.query<{ balance: number; play_balance: number }>(
      "SELECT balance, play_balance FROM wallets WHERE user_id = $1",
      [user.id],
    );
    const mainBalance = Number(wallet.rows[0]?.balance ?? 0);
    const playBalance = Number(wallet.rows[0]?.play_balance ?? 0);
    return { user, balance: mainBalance + playBalance, playBalance, mainBalance, newReferral };
  });

  const publicUser = toPublicUser(result.user);
  const sessionUser: SessionUser = {
    id: publicUser.id,
    telegramId: publicUser.telegramId,
    role: publicUser.role === "admin" ? "admin" : "player",
    firstName: publicUser.firstName,
  };
  const token = signSession(sessionUser, config.jwtSecret, config.jwtTtlSeconds);
  return {
    token,
    user: publicUser,
    balance: result.balance,
    playBalance: result.playBalance,
    mainBalance: result.mainBalance,
  };
}

export async function getUserById(db: Db, userId: string): Promise<UserRow | null> {
  const res = await db.query<UserRow>("SELECT * FROM users WHERE id = $1", [userId]);
  return res.rows[0] ?? null;
}
