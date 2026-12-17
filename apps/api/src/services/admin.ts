import { randomUUID } from "node:crypto";
import type { Db } from "../db/types";
import { AppError } from "../errors";
import type { SessionUser } from "../auth/jwt";
import { moveCoins } from "./wallet";

export interface AdminAdjustInput {
  targetUserId?: string;
  targetTelegramId?: number;
  amount: number;
  reason: string;
  idempotencyKey: string;
}

export interface AdminAdjustResult {
  userId: string;
  balance: number;
  duplicate: boolean;
}

/** Manual admin credit/debit with mandatory reason and audit log entry. */
export async function adminAdjustBalance(db: Db, admin: SessionUser, input: AdminAdjustInput): Promise<AdminAdjustResult> {
  if (admin.role !== "admin") throw new AppError("FORBIDDEN", "Admin access required", 403);
  if (!input.reason || !input.reason.trim()) throw new AppError("VALIDATION", "A reason is required");
  if (!input.idempotencyKey || !input.idempotencyKey.trim()) throw new AppError("VALIDATION", "idempotencyKey is required");
  if (!Number.isInteger(input.amount) || input.amount === 0) throw new AppError("VALIDATION", "Amount must be a non-zero integer");

  return db.transaction(async (tx) => {
    const target = input.targetUserId
      ? await tx.query<{ id: string }>("SELECT id FROM users WHERE id = $1", [input.targetUserId])
      : input.targetTelegramId !== undefined
        ? await tx.query<{ id: string }>("SELECT id FROM users WHERE telegram_id = $1", [input.targetTelegramId])
        : { rows: [] as { id: string }[] };
    if (target.rows.length === 0) throw new AppError("USER_NOT_FOUND", "Target user not found", 404);
    const targetId = target.rows[0].id;

    const move = await moveCoins(tx, {
      userId: targetId,
      type: input.amount > 0 ? "admin_credit" : "admin_debit",
      amount: input.amount,
      idempotencyKey: `admin:${input.idempotencyKey}`,
      metadata: { reason: input.reason.trim(), adminId: admin.id },
    });

    if (!move.duplicate) {
      await tx.query(
        `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_user_id, payload, created_at)
         VALUES ($1, $2, 'balance_adjust', $3, $4, $5)`,
        [
          randomUUID(),
          admin.id,
          targetId,
          JSON.stringify({ amount: input.amount, reason: input.reason.trim(), idempotencyKey: input.idempotencyKey }),
          new Date(),
        ],
      );
    }
    return { userId: targetId, balance: move.balance, duplicate: move.duplicate };
  });
}
