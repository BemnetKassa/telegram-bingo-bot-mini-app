import type { HistoryRow, LeaderboardRow } from "@bingo/shared";
import type { Db } from "../db/types";

export async function getLeaderboard(db: Db, limit = 20): Promise<LeaderboardRow[]> {
  const capped = Math.min(Math.max(1, Math.floor(limit)), 100);
  const res = await db.query<{ user_id: string; name: string; total_won: number; wins: number }>(
    `SELECT u.id AS user_id,
            COALESCE(NULLIF(TRIM(u.first_name || ' ' || COALESCE(u.last_name, '')), ''), 'Player') AS name,
            CAST(SUM(l.amount) AS INTEGER) AS total_won,
            COUNT(*) AS wins
     FROM ledger_entries l
     JOIN wallets w ON w.user_id = l.wallet_id
     JOIN users u ON u.id = w.user_id
     WHERE l.type IN ('line_win', 'full_house_win')
     GROUP BY u.id, u.first_name, u.last_name
     ORDER BY total_won DESC, wins DESC
     LIMIT $1`,
    [capped],
  );
  return res.rows.map((r, i) => ({
    rank: i + 1,
    userId: r.user_id,
    name: r.name,
    totalWon: Number(r.total_won),
    wins: Number(r.wins),
  }));
}

export async function getUserHistory(db: Db, userId: string, limit = 20): Promise<HistoryRow[]> {
  const capped = Math.min(Math.max(1, Math.floor(limit)), 100);
  const res = await db.query<{
    game_id: string;
    room_name: string;
    started_at: Date | string;
    card_count: number;
    paid_amount: number;
    payout: number;
  }>(
    `SELECT gp.game_id, r.name AS room_name, g.started_at, gp.card_count, gp.paid_amount, gp.payout
     FROM game_players gp
     JOIN games g ON g.id = gp.game_id
     JOIN rooms r ON r.id = g.room_id
     WHERE gp.user_id = $1 AND g.status = 'finished'
     ORDER BY g.started_at DESC
     LIMIT $2`,
    [userId, capped],
  );
  return res.rows.map((r) => ({
    gameId: r.game_id,
    roomName: r.room_name,
    playedAt: r.started_at instanceof Date ? r.started_at.toISOString() : String(r.started_at),
    cardCount: Number(r.card_count),
    paidAmount: Number(r.paid_amount),
    payout: Number(r.payout),
    won: Number(r.payout) > 0,
  }));
}
