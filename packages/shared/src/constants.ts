export const BALL_COUNT = 75;
export const BOARD_SIZE = 5;
export const FREE_MARK = 0;

export const COLUMNS = ["B", "I", "N", "G", "O"] as const;

/** Inclusive [min, max] number range for each column of a 75-ball card. */
export const COLUMN_RANGES: ReadonlyArray<readonly [number, number]> = [
  [1, 15],
  [16, 30],
  [31, 45],
  [46, 60],
  [61, 75],
];

export const LEDGER_TYPES = [
  "signup_grant",
  "daily_bonus",
  "buy_in",
  "line_win",
  "full_house_win",
  "referral_bonus",
  "admin_credit",
  "admin_debit",
  "deposit",
  "withdrawal",
  "refund",
] as const;

export type LedgerType = (typeof LEDGER_TYPES)[number];
