import type { Db } from "../db/types";

export interface BingoHistoryEntry {
  /** Round code shown in the UI (e.g. BBZIH02P). */
  gameId: string;
  startedAt: string;
  finishedAt: string | null;
  stake: number;
  cartela: number;
  status: "playing" | "won" | "lost";
  prize: number;
  pattern: string | null;
  winnerName: string | null;
}

interface HistoryQueryRow {
  code: string;
  round_phase: string;
  stake: number;
  cartela: number;
  entry_status: string;
  prize: number;
  pattern: string | null;
  winner_name: string | null;
  winner_pattern: string | null;
  started_at: Date | string;
  finished_at: Date | string | null;
}

function iso(value: Date | string | null): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/** Completed (and live) JAH BINGO entries for one player, newest first. */
export async function listBingoHistory(db: Db, userId: string, limit = 30): Promise<BingoHistoryEntry[]> {
  const capped = Math.min(Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 30)), 100);
  const res = await db.query<HistoryQueryRow>(
    `SELECT r.code, r.phase AS round_phase, r.stake, e.cartela, e.status AS entry_status, e.prize, e.pattern,
            r.winner_name, r.winner_pattern,
            COALESCE(r.live_started_at, e.joined_at) AS started_at,
            COALESCE(r.finished_at, e.finished_at) AS finished_at
     FROM bingo_entries e
     JOIN bingo_rounds r ON r.id = e.round_id
     WHERE e.user_id = $1
     ORDER BY e.joined_at DESC
     LIMIT $2`,
    [userId, capped],
  );

  return res.rows.map((row) => {
    let status: BingoHistoryEntry["status"];
    if (row.entry_status === "won") status = "won";
    else if (row.entry_status === "lost" || row.entry_status === "left") status = "lost";
    else status = row.round_phase === "finished" ? "lost" : "playing";

    let winnerName: string | null;
    if (row.entry_status === "left") winnerName = "Left the round";
    else if (status === "playing") winnerName = null;
    else if (status === "won") winnerName = "You";
    else winnerName = row.winner_name ?? null;

    return {
      gameId: row.code,
      startedAt: iso(row.started_at) ?? new Date(0).toISOString(),
      finishedAt: status === "playing" ? null : iso(row.finished_at),
      stake: Number(row.stake),
      cartela: Number(row.cartela),
      status,
      prize: Number(row.prize ?? 0),
      pattern: row.entry_status === "won" ? (row.pattern ?? row.winner_pattern ?? null) : null,
      winnerName,
    };
  });
}
