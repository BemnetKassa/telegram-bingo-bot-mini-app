import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LeaderboardRow, MeResponse, RoomSummary } from "@bingo/shared";
import { api, ApiError } from "../lib/api";
import { formatCoins, formatCountdown } from "../lib/format";
import { useNow } from "../lib/hooks";
import { roomDisplayName, useI18n } from "../lib/i18n";
import { haptic } from "../lib/telegram";
import type { BingoClientSocket } from "../lib/socket";
import { IconCheck, IconCoin, IconGift, IconTrophy, IconUsers } from "../components/Icons";

interface RoomEntry {
  summary: RoomSummary;
  deadline: number | null;
}

interface LobbyProps {
  token: string;
  user: MeResponse["user"];
  socket: BingoClientSocket;
  onOpenRoom: (roomId: string) => void;
  onBalance: (balance: number) => void;
}

function roomAccent(code: string): string {
  if (code === "bronze") return "from-orange-500/80 to-amber-700/80";
  if (code === "silver") return "from-slate-300/80 to-slate-500/80";
  if (code === "gold") return "from-amber-300/90 to-yellow-600/90";
  return "from-indigo-500/80 to-violet-700/80";
}

function roomEmblem(code: string): string {
  if (code === "bronze") return "🥉";
  if (code === "silver") return "🥈";
  if (code === "gold") return "🥇";
  return "🎱";
}

function toEntry(summary: RoomSummary, prevDeadline?: number | null): RoomEntry {
  if (summary.status === "waiting" && summary.countdownMs !== null) {
    return { summary, deadline: Date.now() + summary.countdownMs };
  }
  return { summary, deadline: prevDeadline ?? null };
}

export function Lobby({ token, user, socket, onOpenRoom, onBalance }: LobbyProps) {
  const { t, lang } = useI18n();
  const now = useNow(250);
  const [rooms, setRooms] = useState<RoomEntry[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [bonusClaimed, setBonusClaimed] = useState<boolean | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(null);
  const [loadError, setLoadError] = useState(false);
  const subscribedRef = useRef<Set<string>>(new Set());
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((text: string, tone: "ok" | "err" = "ok") => {
    setToast({ text, tone });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const loadRooms = useCallback(async () => {
    try {
      const res = await api.rooms();
      setRooms((prev) => {
        const deadlines = new Map(prev.map((e) => [e.summary.id, e.deadline]));
        const next = res.rooms.map((s) => toEntry(s, deadlines.get(s.id)));
        // Refresh subscriptions for any new rooms.
        for (const r of res.rooms) {
          if (!subscribedRef.current.has(r.id)) {
            subscribedRef.current.add(r.id);
            socket.emit("room:subscribe", { roomId: r.id });
          }
        }
        return next.sort((a, b) => a.summary.buyIn - b.summary.buyIn);
      });
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, [socket]);

  const loadLeaderboard = useCallback(async () => {
    try {
      const res = await api.leaderboard();
      setLeaderboard(res.rows);
    } catch {
      // non-critical
    }
  }, []);

  const loadBonusStatus = useCallback(async () => {
    try {
      const res = await api.ledger(token);
      const today = new Date().toISOString().slice(0, 10);
      const claimed = res.entries.some((e) => e.type === "daily_bonus" && e.createdAt.slice(0, 10) === today);
      setBonusClaimed(claimed);
    } catch {
      setBonusClaimed(false);
    }
  }, [token]);

  useEffect(() => {
    void loadRooms();
    void loadLeaderboard();
    void loadBonusStatus();
    const poll = window.setInterval(() => {
      void loadRooms();
      void loadLeaderboard();
    }, 10000);
    return () => window.clearInterval(poll);
  }, [loadRooms, loadLeaderboard, loadBonusStatus]);

  useEffect(() => {
    const onRoomUpdate = (summary: RoomSummary) => {
      setRooms((prev) => {
        const exists = prev.some((e) => e.summary.id === summary.id);
        const prevEntry = prev.find((e) => e.summary.id === summary.id);
        const entry = toEntry(summary, prevEntry?.deadline);
        const next = exists ? prev.map((e) => (e.summary.id === summary.id ? entry : e)) : [...prev, entry];
        return next.sort((a, b) => a.summary.buyIn - b.summary.buyIn);
      });
    };
    socket.on("room:update", onRoomUpdate);
    return () => {
      socket.off("room:update", onRoomUpdate);
      for (const roomId of subscribedRef.current) {
        socket.emit("room:unsubscribe", { roomId });
      }
      subscribedRef.current.clear();
    };
  }, [socket]);

  const claimBonus = async () => {
    if (claiming || bonusClaimed) return;
    setClaiming(true);
    try {
      const res = await api.dailyBonus(token);
      onBalance(res.balance);
      setBonusClaimed(true);
      haptic("success");
      showToast(`+${formatCoins(res.amount)} ${t("coins")}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "ALREADY_CLAIMED") {
        setBonusClaimed(true);
        showToast(t("claimedToday"), "err");
      } else {
        haptic("error");
        showToast(t("claimFailed"), "err");
      }
    } finally {
      setClaiming(false);
    }
  };

  const sortedLeaderboard = useMemo(() => leaderboard.slice(0, 5), [leaderboard]);

  return (
    <div className="space-y-5 px-4 pb-6 pt-3">
      {/* Greeting */}
      <div className="flex items-end justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-widest text-indigo-300/80">{t("tagline")}</p>
          <h1 className="mt-0.5 text-2xl font-extrabold tracking-tight">
            {lang === "am" ? "ሰላም" : "Hi"}, {user.firstName} 👋
          </h1>
        </div>
      </div>

      {/* Daily bonus */}
      <section className="animate-rise relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-indigo-600/70 via-violet-600/50 to-fuchsia-600/50 p-4 shadow-xl shadow-indigo-950/40">
        <div className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex items-center gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 text-amber-200 ring-1 ring-white/20">
            <IconGift width={26} height={26} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-base font-bold leading-tight">{t("dailyBonus")}</p>
            <p className="text-xs text-white/70">{t("dailyBonusReady")}</p>
          </div>
          <button
            type="button"
            onClick={() => void claimBonus()}
            disabled={claiming || bonusClaimed === true}
            className={`flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-bold transition active:scale-95 ${
              bonusClaimed
                ? "bg-white/10 text-white/60"
                : "bg-gradient-to-b from-amber-300 to-amber-500 text-amber-950 shadow-lg shadow-amber-900/30"
            }`}
          >
            {bonusClaimed ? <IconCheck width={16} height={16} /> : <IconCoin width={16} height={16} />}
            {bonusClaimed ? t("claimedToday") : t("claim")}
          </button>
        </div>
      </section>

      {toast && (
        <div
          className={`animate-rise fixed left-1/2 top-16 z-50 -translate-x-1/2 rounded-full px-4 py-2 text-sm font-semibold shadow-xl ${
            toast.tone === "ok" ? "bg-emerald-500 text-emerald-950" : "bg-rose-500 text-white"
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Rooms */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-bold uppercase tracking-wider text-white/60">{t("rooms")}</h2>
          <span className="flex items-center gap-1 text-xs text-white/40">
            <IconUsers width={14} height={14} /> {t("prizeSplit")}
          </span>
        </div>

        {loadError && rooms.length === 0 && (
          <div className="glass rounded-2xl p-4 text-center text-sm text-white/70">
            <p>{t("connectFailed")}</p>
            <button type="button" onClick={() => void loadRooms()} className="mt-2 rounded-full bg-white/10 px-4 py-1.5 text-xs font-semibold">
              {t("retry")}
            </button>
          </div>
        )}
        {!loadError && rooms.length === 0 && (
          <div className="glass h-24 animate-pulse rounded-2xl" />
        )}

        {rooms.map(({ summary: room, deadline }) => {
          const waiting = room.status === "waiting";
          const remaining = deadline !== null ? Math.max(0, deadline - now) : 0;
          const total = Math.max(1, room.intermissionMs);
          const pct = waiting ? Math.min(100, (remaining / total) * 100) : 100;
          return (
            <button
              key={room.id}
              type="button"
              onClick={() => {
                haptic("select");
                onOpenRoom(room.id);
              }}
              className="glass group relative block w-full overflow-hidden rounded-3xl p-3.5 text-left transition active:scale-[0.985]"
            >
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br ${roomAccent(room.code)} text-2xl shadow-inner ring-1 ring-white/20`}
                >
                  {roomEmblem(room.code)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-base font-bold">{roomDisplayName(room.code, lang)}</p>
                    {waiting ? (
                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white/70">
                        {t("waiting")}
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-300">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />
                        {t("live")}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-white/60">
                    <span className="flex items-center gap-1 font-semibold text-amber-300">
                      <IconCoin width={13} height={13} />
                      {formatCoins(room.cardPrice)} <span className="font-normal text-white/45">/ {t("card")}</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <IconUsers width={13} height={13} />
                      {room.players}
                    </span>
                    <span>
                      {t("pot")}: <span className="font-semibold text-white/80">{formatCoins(room.pot)}</span>
                    </span>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  {waiting ? (
                    <>
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-white/40">{t("roundStartsIn")}</p>
                      <p className="text-lg font-black tabular-nums text-white">{formatCountdown(remaining)}</p>
                    </>
                  ) : (
                    <p className="text-sm font-black uppercase tracking-wider text-rose-300">{t("live")}</p>
                  )}
                </div>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                <div
                  className={`h-full rounded-full transition-[width] duration-300 ease-linear ${
                    waiting ? "bg-gradient-to-r from-indigo-400 to-fuchsia-400" : "animate-pulse bg-gradient-to-r from-rose-400 to-amber-400"
                  }`}
                  style={{ width: `${waiting ? pct : 100}%` }}
                />
              </div>
            </button>
          );
        })}
      </section>

      {/* Leaderboard preview */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <h2 className="flex items-center gap-1.5 text-sm font-bold uppercase tracking-wider text-white/60">
            <IconTrophy width={15} height={15} className="text-amber-300" /> {t("ranking")}
          </h2>
        </div>
        <div className="glass overflow-hidden rounded-3xl">
          {sortedLeaderboard.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-white/45">{t("noRanking")}</p>
          ) : (
            sortedLeaderboard.map((row) => (
              <div key={row.userId} className="flex items-center gap-3 border-b border-white/[0.05] px-4 py-2.5 last:border-0">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-black ${
                    row.rank === 1
                      ? "bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950"
                      : row.rank === 2
                        ? "bg-slate-300 text-slate-900"
                        : row.rank === 3
                          ? "bg-orange-400 text-orange-950"
                          : "bg-white/10 text-white/60"
                  }`}
                >
                  {row.rank}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                  {row.name}
                  {row.userId === user.id && <span className="ml-1.5 text-[10px] font-bold text-indigo-300">({t("you")})</span>}
                </span>
                <span className="flex items-center gap-1 text-sm font-bold tabular-nums text-amber-300">
                  <IconCoin width={14} height={14} />
                  {formatCoins(row.totalWon)}
                </span>
              </div>
            ))
          )}
        </div>
      </section>

    </div>
  );
}
