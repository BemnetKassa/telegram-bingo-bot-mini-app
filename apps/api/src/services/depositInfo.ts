import type { AppConfig } from "../config";
import type { Db } from "../db/types";
import { AppError } from "../errors";

const DEFAULT_ACCOUNT_NAME = "JAH BINGO";

export interface DepositInfoView {
  accountPhone: string;
  accountName: string;
  supportUsername: string;
  updatedAt: string | null;
}

export interface DepositInfoInput {
  accountPhone: string;
  accountName: string;
  /** Optional: shown as the support contact in the bot deposit instructions. */
  supportUsername?: string;
}

interface DepositInfoRow {
  account_phone: string;
  account_name: string;
  support_username: string;
  updated_at: Date | string;
}

function looseUsername(raw: string | undefined): string {
  return (raw ?? "")
    .trim()
    .replace(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\//i, "")
    .replace(/^@+/, "")
    .replace(/\/+$/, "")
    .trim();
}

export function normalizeSupportUsername(raw: string): string {
  const username = looseUsername(raw);
  if (!/^[A-Za-z0-9_]{3,32}$/.test(username)) {
    throw new AppError("VALIDATION", "Enter a valid Telegram username (letters, numbers, underscores)");
  }
  return username;
}

/** Keeps the number as the admin typed it (trimmed) so it matches the Telebirr account. */
export function normalizeDepositPhone(raw: string): string {
  const phone = (raw ?? "").trim().replace(/\s+/g, " ");
  const digits = phone.replace(/\D/g, "");
  if (!/^[+\d][\d\s-]*$/.test(phone) || digits.length < 7 || digits.length > 15) {
    throw new AppError("VALIDATION", "Enter a valid deposit phone number like 09xxxxxxxx");
  }
  return phone;
}

export function normalizeAccountName(raw: string): string {
  const name = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!name) throw new AppError("VALIDATION", "Deposit account name is required");
  if (name.length > 80) throw new AppError("VALIDATION", "Deposit account name is too long (80 characters max)");
  return name;
}

function defaultDepositInfo(config: AppConfig): DepositInfoView {
  return {
    accountPhone: (config.telebirrNumber ?? "").trim(),
    accountName: (config.depositAccountName ?? "").trim() || DEFAULT_ACCOUNT_NAME,
    supportUsername: looseUsername(config.adminUsername) || looseUsername(config.botUsername),
    updatedAt: null,
  };
}

function rowToView(row: DepositInfoRow): DepositInfoView {
  return {
    accountPhone: row.account_phone,
    accountName: row.account_name,
    supportUsername: row.support_username,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

/** Returns the admin-saved deposit info, or env/built-in defaults before it is first saved. */
export async function getDepositInfo(db: Db, config: AppConfig): Promise<DepositInfoView> {
  const res = await db.query<DepositInfoRow>(
    "SELECT account_phone, account_name, support_username, updated_at FROM deposit_info WHERE id = 1",
  );
  const defaults = defaultDepositInfo(config);
  if (res.rows.length === 0) return defaults;
  const row = res.rows[0];
  return {
    accountPhone: row.account_phone || defaults.accountPhone,
    accountName: row.account_name || defaults.accountName,
    supportUsername: row.support_username || defaults.supportUsername,
    updatedAt: rowToView(row).updatedAt,
  };
}

/** Admin-only upsert of the singleton deposit info row. */
export async function updateDepositInfo(db: Db, adminUserId: string, input: DepositInfoInput): Promise<DepositInfoView> {
  const accountPhone = normalizeDepositPhone(input.accountPhone);
  const accountName = normalizeAccountName(input.accountName);
  const existing = await db.query<{ support_username: string }>(
    "SELECT support_username FROM deposit_info WHERE id = 1",
  );
  const supportUsername =
    input.supportUsername !== undefined
      ? normalizeSupportUsername(input.supportUsername)
      : existing.rows[0]?.support_username ?? "";
  const res = await db.query<DepositInfoRow>(
    `INSERT INTO deposit_info (id, account_phone, account_name, support_username, updated_at, updated_by)
     VALUES (1, $1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE
       SET account_phone = EXCLUDED.account_phone,
           account_name = EXCLUDED.account_name,
           support_username = EXCLUDED.support_username,
           updated_at = EXCLUDED.updated_at,
           updated_by = EXCLUDED.updated_by
     RETURNING account_phone, account_name, support_username, updated_at`,
    [accountPhone, accountName, supportUsername, new Date(), adminUserId],
  );
  return rowToView(res.rows[0]);
}
