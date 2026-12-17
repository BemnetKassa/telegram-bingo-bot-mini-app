import type { PayoutEntry, PayoutResult, PayoutRule } from "./types";

const BPS = 10_000;

/**
 * Split a pot between the first-line winner and the full-house winner.
 *
 * Rules:
 * - rake = floor(pot * rakeBps / 10000)
 * - distributable = pot - rake
 * - linePool = floor(distributable * lineShareBps / 10000)
 * - fullHousePool = distributable - linePool  (remainder goes to full house)
 * - if one side has no winner, its pool rolls over to the other side
 * - if nobody won, the whole pot is undistributed (engine refunds players)
 *
 * The result always satisfies: rake + totalPaid + undistributed === pot.
 */
export function computePayouts(input: { pot: number; rule: PayoutRule; lineWinner: string | null; fullHouseWinner: string | null }): PayoutResult {
  const pot = Math.max(0, Math.floor(input.pot));
  const { lineShareBps, rakeBps } = input.rule;

  if (pot === 0) {
    return { rake: 0, distributable: 0, linePool: 0, fullHousePool: 0, payouts: [], totalPaid: 0, undistributed: 0 };
  }

  const rake = Math.floor((pot * rakeBps) / BPS);
  const distributable = pot - rake;
  let linePool = Math.floor((distributable * lineShareBps) / BPS);
  let fullHousePool = distributable - linePool;

  if (!input.lineWinner && !input.fullHouseWinner) {
    linePool = 0;
    fullHousePool = 0;
  } else if (!input.lineWinner && input.fullHouseWinner) {
    fullHousePool += linePool;
    linePool = 0;
  } else if (input.lineWinner && !input.fullHouseWinner) {
    linePool += fullHousePool;
    fullHousePool = 0;
  }

  const payouts: PayoutEntry[] = [];
  if (input.lineWinner && linePool > 0) {
    payouts.push({ userId: input.lineWinner, amount: linePool, type: "line_win" });
  }
  if (input.fullHouseWinner && fullHousePool > 0) {
    payouts.push({ userId: input.fullHouseWinner, amount: fullHousePool, type: "full_house_win" });
  }

  const totalPaid = payouts.reduce((sum, p) => sum + p.amount, 0);
  const undistributed = distributable - totalPaid;
  return { rake, distributable, linePool, fullHousePool, payouts, totalPaid, undistributed };
}
