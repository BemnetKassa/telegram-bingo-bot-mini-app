import { useCallback, useEffect, useState } from "react";
import type { LeaderboardRow, MeResponse } from "@bingo/shared";
import { api } from "../lib/api";
import { formatCoins } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { IconCoin, IconTrophy } from "../components/Icons";

const MEDALS = ["🥇", "🥈", "🥉"];

export function Ranking({ user }: { user: MeResponse["user"] }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<LeaderboardRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.leaderboard();
      setRows(res.rows);
      setFailed(false);
    } catch {
      setFailed(true);
      setRows((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(id);
  }, [load]);

  const top = rows?.slice(0, 3) ?? [];
  const rest = rows?.slice(3) ?? [];

  return (
    <div className="space-y-4 px-4 pb-6 pt-3">
      <div className="flex items-center gap-2">
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-300 ring-1 ring-amber-300/25">
          <IconTrophy width={22} height={22} />
        </div>
        <div>
          <h1 className="text-xl font-extrabold tracking-tight">{t("ranking")}</h1>
          <p className="text-xs text-white/45">{t("totalWon")}</p>
        </div>
      </div>

      {failed && rows?.length === 0 && (
        <div className="glass rounded-2xl p-4 text-center text-sm text-white/60">{t("connectFailed")}</div>
      )}
      {rows === null && <div className="glass h-40 animate-pulse rounded-3xl" />}
      {rows !== null && rows.length === 0 && (
        <div className="glass rounded-3xl px-4 py-10 text-center text-sm text-white/45">{t("noRanking")}</div>
      )}

      {top.length > 0 && (
        <div className="grid grid-cols-3 items-end gap-2">
          {[1, 0, 2].map((idx) => {
            const row = top[idx];
            if (!row) return <div key={idx} />;
            const heights = idx === 0 ? "h-32" : idx === 1 ? "h-24" : "h-20";
            const colors =
              idx === 0
                ? "from-amber-400/35 to-amber-600/10 border-amber-300/30"
                : idx === 1
                  ? "from-slate-300/25 to-slate-500/10 border-slate-300/25"
                  : "from-orange-400/25 to-orange-600/10 border-orange-300/25";
            return (
              <div
                key={row.userId}
                className={`animate-rise flex flex-col items-center justify-end rounded-2xl border bg-gradient-to-t ${colors} ${heights} px-2 pb-2.5 text-center`}
              >
                <span className="text-2xl leading-none">{MEDALS[row.rank - 1] ?? "🏅"}</span>
                <p className="mt-1 w-full truncate text-xs font-bold">{row.name}</p>
                <p className="mt-0.5 flex items-center gap-0.5 text-[11px] font-black tabular-nums text-amber-200">
                  <IconCoin width={11} height={11} />
                  {formatCoins(row.totalWon)}
                </p>
              </div>
            );
          })}
        </div>
      )}

      {rest.length > 0 && (
        <div className="glass overflow-hidden rounded-3xl">
          {rest.map((row) => (
            <div
              key={row.userId}
              className={`flex items-center gap-3 border-b border-white/[0.05] px-4 py-3 last:border-0 ${
                row.userId === user.id ? "bg-indigo-500/10" : ""
              }`}
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-xs font-black text-white/60">
                {row.rank}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">
                  {row.name}
                  {row.userId === user.id && <span className="ml-1.5 text-[10px] font-bold text-indigo-300">({t("you")})</span>}
                </p>
                <p className="text-[11px] text-white/40">
                  {row.wins} {t("wins")}
                </p>
              </div>
              <span className="flex shrink-0 items-center gap-1 text-sm font-extrabold tabular-nums text-amber-300">
                <IconCoin width={14} height={14} />
                {formatCoins(row.totalWon)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
