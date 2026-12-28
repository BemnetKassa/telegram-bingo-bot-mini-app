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

/** App/house fee taken from every stake: 20% (2 ETB out of a 10 ETB stake). */
export const HOUSE_FEE_BPS = 2000;

/** House fee in ETB for a round's total stakes (whole birr, rounded down). */
export function houseFeeFor(grossStake: number): number {
  const gross = Math.max(0, Math.floor(grossStake));
  return Math.floor((gross * HOUSE_FEE_BPS) / 10_000);
}

/** Derash prize pool after the app fee: 8 ETB out of every 10 ETB stake. */
export function prizePoolFor(grossStake: number): number {
  const gross = Math.max(0, Math.floor(grossStake));
  return gross - houseFeeFor(gross);
}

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
