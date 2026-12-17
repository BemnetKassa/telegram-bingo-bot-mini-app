import type { AppConfig } from "../config";
import type { Db } from "../db/types";
import { AppError } from "../errors";
import { moveCoins } from "./wallet";

function utcDate(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10);
}

/** Claim the daily bonus. One claim per UTC day per user. */
export async function claimDailyBonus(db: Db, config: AppConfig, userId: string): Promise<{ balance: number; amount: number }> {
  const date = utcDate();
  try {
    return await db.transaction(async (tx) => {
      const existing = await tx.query(
        "SELECT 1 FROM bonus_claims WHERE user_id = $1 AND claim_date = $2",
        [userId, date],
      );
      if (existing.rows.length > 0) {
        throw new AppError("ALREADY_CLAIMED", "Daily bonus already claimed today", 409);
      }
      const move = await moveCoins(tx, {
        userId,
        type: "daily_bonus",
        amount: config.dailyBonus,
        idempotencyKey: `daily_bonus:${userId}:${date}`,
        metadata: { date },
      });
      await tx.query(
        "INSERT INTO bonus_claims (user_id, claim_date, amount, ledger_id) VALUES ($1, $2, $3, $4)",
        [userId, date, config.dailyBonus, move.entryId],
      );
      return { balance: move.balance, amount: config.dailyBonus };
    });
  } catch (err) {
    const pgCode = (err as { code?: string } | null)?.code;
    if (pgCode === "23505") throw new AppError("ALREADY_CLAIMED", "Daily bonus already claimed today", 409);
    throw err;
  }
}
