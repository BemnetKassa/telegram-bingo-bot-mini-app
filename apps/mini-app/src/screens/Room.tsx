import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ClaimResult,
  ClaimType,
  GameResult,
  GameSnapshot,
  MeResponse,
  QueueState,
  RoomSummary,
} from "@bingo/shared";
import { api } from "../lib/api";
import { formatCoins, formatCountdown, shortSeed } from "../lib/format";
import { useNow } from "../lib/hooks";
import { claimErrorKey, roomDisplayName, useI18n } from "../lib/i18n";
import { haptic } from "../lib/telegram";
import type { BingoClientSocket } from "../lib/socket";
import { Ball } from "../components/Ball";
import { CardView } from "../components/CardView";
import { NumberBoard } from "../components/NumberBoard";
import { IconBack, IconCheck, IconClose, IconCoin, IconGrid, IconUsers } from "../components/Icons";

interface RoomScreenProps {
  token: string;
  user: MeResponse["user"];
  balance: number;
  socket: BingoClientSocket;
  roomId: string;
  onBack: () => void;
  onBalance: (balance: number) => void;
}

interface Toast {
  id: number;
  text: string;
  tone: "ok" | "err" | "info";
}

export function RoomScreen({ token, user, balance, socket, roomId, onBack, onBalance }: RoomScreenProps) {
  const { t, lang } = useI18n();
  const now = useNow(250);
  const [room, setRoom] = useState<RoomSummary | null>(null);
  const [queue, setQueue] = useState<QueueState | null>(null);
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [lastBall, setLastBall] = useState<number | null>(null);
  const [result, setResult] = useState<GameResult | null>(null);
  const [cardChoice, setCardChoice] = useState(1);
  const [showBoard, setShowBoard] = useState(false);
  const [pending, setPending] = useState(false);
  const [connected, setConnected] = useState(socket.connected);
  const [waitingDeadline, setWaitingDeadline] = useState<number | null>(null);
  const [waitingTotal, setWaitingTotal] = useState(30000);
  const [callDeadline, setCallDeadline] = useState<number | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<number | null>(null);
  const tRef = useRef(t);
  tRef.current = t;
  const pendingTimer = useRef<number | null>(null);

  const showToast = useCallback((text: string, tone: Toast["tone"] = "ok", duration = 2400) => {
    setToast({ id: Date.now(), text, tone });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), duration);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      if (pendingTimer.current) window.clearTimeout(pendingTimer.current);
    };
  }, []);

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
    };
  }, [socket]);

  useEffect(() => {
    setRoom(null);
    setQueue(null);
    setSnapshot(null);
    setResult(null);
    setLastBall(null);
    setWaitingDeadline(null);
    setCallDeadline(null);

    socket.emit("room:subscribe", { roomId });

    const onRoomUpdate = (summary: RoomSummary) => {
      if (summary.id !== roomId) return;
      setRoom(summary);
      if (summary.status === "waiting" && summary.countdownMs !== null) {
        setWaitingTotal(Math.max(1, summary.intermissionMs));
        setWaitingDeadline(Date.now() + summary.countdownMs);
      } else {
        setWaitingDeadline(null);
      }
    };

    const onQueueState = (q: QueueState) => {
      if (q.roomId !== roomId) return;
      setQueue(q);
      setPending(false);
      if (pendingTimer.current) window.clearTimeout(pendingTimer.current);
    };

    const onSnapshot = (s: GameSnapshot | null) => {
      if (s && s.roomId !== roomId) return;
      setSnapshot(s);
      setCallDeadline(s ? Date.now() + s.countdownMs : null);
    };

    const onStarted = (p: { roomId: string; gameId: string }) => {
      if (p.roomId !== roomId) return;
      setResult(null);
      setLastBall(null);
      setSnapshot(null);
      setShowBoard(false);
      setWaitingDeadline(null);
    };

    const onCalled = (p: { roomId: string; gameId: string; number: number; called: number[]; countdownMs: number }) => {
      if (p.roomId !== roomId) return;
      setLastBall(p.number);
      setCallDeadline(Date.now() + p.countdownMs);
      setSnapshot((prev) =>
        prev && prev.gameId === p.gameId ? { ...prev, called: p.called, countdownMs: p.countdownMs } : prev,
      );
      haptic("light");
    };

    const onFinished = (r: GameResult) => {
      if (r.roomId !== roomId) return;
      setResult(r);
      setSnapshot(null);
      setLastBall(null);
      setCallDeadline(null);
      haptic(r.myPayout > 0 ? "success" : "light");
    };

    const onClaimResult = (c: ClaimResult) => {
      const tr = tRef.current;
      const mine = c.playerKey === user.id;
      if (c.valid) {
        if (c.claimType === "line") {
          haptic("success");
          showToast(mine ? `✅ ${tr("claimAccepted")}` : tr("lineWonBy").replace("{name}", c.name), "ok");
        }
        // Full house: the game:finished modal takes over, no toast needed.
      } else if (mine) {
        haptic("error");
        showToast(tr(claimErrorKey(c.reason)), "err");
      }
    };

    const onError = (e: { code: string; message: string }) => {
      setPending(false);
      if (pendingTimer.current) window.clearTimeout(pendingTimer.current);
      haptic("error");
      if (e.code === "ROOM_NOT_FOUND") {
        showToast(tRef.current("errorGeneric"), "err");
        onBack();
        return;
      }
      showToast(e.message || tRef.current("errorGeneric"), "err", 3000);
    };

    socket.on("room:update", onRoomUpdate);
    socket.on("queue:state", onQueueState);
    socket.on("game:snapshot", onSnapshot);
    socket.on("game:started", onStarted);
    socket.on("number:called", onCalled);
    socket.on("game:finished", onFinished);
    socket.on("claim:result", onClaimResult);
    socket.on("error:message", onError);

    return () => {
      socket.emit("room:unsubscribe", { roomId });
      socket.off("room:update", onRoomUpdate);
      socket.off("queue:state", onQueueState);
      socket.off("game:snapshot", onSnapshot);
      socket.off("game:started", onStarted);
      socket.off("number:called", onCalled);
      socket.off("game:finished", onFinished);
      socket.off("claim:result", onClaimResult);
      socket.off("error:message", onError);
    };
  }, [socket, roomId, user.id, onBack, showToast]);

  const calledSet = useMemo(() => new Set(snapshot?.called ?? []), [snapshot?.called]);

  const handleJoin = () => {
    if (!room) return;
    const cost = cardChoice * room.cardPrice;
    if (balance < cost) {
      haptic("error");
      showToast(t("notEnough"), "err");
      return;
    }
    setPending(true);
    haptic("medium");
    socket.emit("room:join", { roomId, cardCount: cardChoice });
    if (pendingTimer.current) window.clearTimeout(pendingTimer.current);
    pendingTimer.current = window.setTimeout(() => setPending(false), 4000);
  };

  const handleLeave = () => {
    haptic("select");
    socket.emit("room:leave", { roomId });
  };

  const handleClaim = (claimType: ClaimType) => {
    if (!snapshot?.joined) return;
    haptic("medium");
    socket.emit("claim:bingo", { roomId, claimType });
  };

  const handleContinue = () => {
    setResult(null);
    haptic("select");
    void api
      .me(token)
      .then((res) => onBalance(res.balance))
      .catch(() => undefined);
  };

  // ---------------------------------------------------------------- derived UI
  const maxCards = room?.maxCardsPerPlayer ?? 4;
  const cardCost = room ? cardChoice * room.cardPrice : 0;
  const isCalling = snapshot !== null;
  const inQueue = queue?.roomId === roomId && queue.joined;
  const queuedCards = queue?.roomId === roomId ? queue.cardCount : 0;
  const waitingRemaining = waitingDeadline !== null ? Math.max(0, waitingDeadline - now) : null;
  const waitingPct = waitingRemaining !== null ? Math.min(100, (waitingRemaining / waitingTotal) * 100) : 0;
  const callInterval = room?.callIntervalMs ?? 5000;
  const callRemaining = callDeadline !== null ? Math.max(0, callDeadline - now) : 0;
  const callPct = Math.max(0, Math.min(100, (1 - callRemaining / callInterval) * 100));
  const pot = snapshot?.pot ?? room?.pot ?? 0;
  const playerCount = snapshot ? snapshot.players.length : (room?.players ?? 0);

  const roomTitle = room ? roomDisplayName(room.code, lang) : t("loading");

  return (
    <div className="flex min-h-full flex-col">
      {/* Header */}
      <header className="sticky top-0 z-20 flex items-center gap-2.5 border-b border-white/[0.06] bg-night-950/85 px-3 py-2.5 backdrop-blur-xl">
        <button
          type="button"
          onClick={() => {
            haptic("select");
            onBack();
          }}
          aria-label={t("back")}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-white/80 transition active:scale-90"
        >
          <IconBack width={20} height={20} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-extrabold leading-tight">{roomTitle}</p>
          <p className="flex items-center gap-1 text-[11px] text-white/50">
            <IconUsers width={12} height={12} /> {playerCount} · {t("pot")} {formatCoins(pot)}
          </p>
        </div>
        {isCalling ? (
          <span className="flex items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-rose-300">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />
            {t("live")}
          </span>
        ) : (
          <span className="rounded-full bg-white/[0.07] px-2.5 py-1 text-[11px] font-bold tabular-nums text-white/70">
            {waitingRemaining !== null ? formatCountdown(waitingRemaining) : "…"}
          </span>
        )}
        <span className="flex items-center gap-1 rounded-full bg-amber-400/10 px-2.5 py-1 text-xs font-bold tabular-nums text-amber-300 ring-1 ring-amber-300/20">
          <IconCoin width={13} height={13} />
          {formatCoins(balance)}
        </span>
      </header>

      {!connected && (
        <div className="bg-rose-500/15 px-4 py-1.5 text-center text-xs font-medium text-rose-200">{t("connectFailed")}</div>
      )}

      {/* Toast */}
      {toast && (
        <div
          key={toast.id}
          className={`animate-rise fixed left-1/2 top-16 z-[60] w-max max-w-[90vw] -translate-x-1/2 rounded-2xl px-4 py-2 text-center text-sm font-semibold shadow-xl ${
            toast.tone === "ok"
              ? "bg-emerald-500 text-emerald-950"
              : toast.tone === "err"
                ? "bg-rose-500 text-white"
                : "bg-white text-night-900"
          }`}
        >
          {toast.text}
        </div>
      )}

      {!room && (
        <div className="space-y-4 px-4 pt-4">
          <div className="glass h-32 animate-pulse rounded-3xl" />
          <div className="glass h-48 animate-pulse rounded-3xl" />
        </div>
      )}

      {/* =============================== WAITING PHASE =============================== */}
      {room && !isCalling && (
        <div className="animate-rise flex-1 space-y-3.5 px-4 pb-8 pt-4">
          <div className="glass rounded-3xl p-4 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-indigo-300/80">{t("roundStartsIn")}</p>
            <p className="mt-1 text-5xl font-black tabular-nums tracking-tight">
              {waitingRemaining !== null ? formatCountdown(waitingRemaining) : "0:00"}
            </p>
            <div className="mx-auto mt-3 h-2 max-w-xs overflow-hidden rounded-full bg-white/[0.07]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-400 to-fuchsia-400 transition-[width] duration-300 ease-linear"
                style={{ width: `${waitingPct}%` }}
              />
            </div>
            <p className="mt-2.5 text-xs text-white/45">{t("prizeSplit")}</p>
          </div>

          {inQueue ? (
            <div className="glass rounded-3xl border-emerald-400/25 p-5 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30">
                <IconCheck width={26} height={26} />
              </div>
              <p className="mt-2.5 text-lg font-extrabold text-emerald-300">{t("inQueue")}</p>
              <p className="mt-0.5 text-xs text-white/55">{t("inQueueHint")}</p>
              <div className="mx-auto mt-3 flex max-w-xs items-center justify-between rounded-2xl bg-black/25 px-4 py-2.5 text-sm">
                <span className="text-white/60">
                  {queuedCards} × {t("card")}
                </span>
                <span className="font-bold text-amber-300">
                  {formatCoins(queuedCards * room.cardPrice)} {t("coins")}
                </span>
              </div>
              <button
                type="button"
                onClick={handleLeave}
                className="mt-4 w-full rounded-2xl border border-rose-400/30 bg-rose-500/10 py-3 text-sm font-bold text-rose-300 transition active:scale-[0.98]"
              >
                {t("leaveQueue")}
              </button>
            </div>
          ) : (
            <div className="glass space-y-4 rounded-3xl p-4">
              <p className="text-center text-sm font-bold text-white/85">{t("chooseCards")}</p>
              <div className="grid grid-cols-4 gap-2">
                {Array.from({ length: maxCards }, (_, i) => i + 1).map((n) => {
                  const active = cardChoice === n;
                  const cost = n * room.cardPrice;
                  const affordable = balance >= cost;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => {
                        setCardChoice(n);
                        haptic("select");
                      }}
                      className={`relative rounded-2xl border px-1 py-2.5 text-center transition active:scale-95 ${
                        active
                          ? "border-indigo-400 bg-gradient-to-b from-indigo-500/50 to-fuchsia-500/30 shadow-lg shadow-indigo-950/40"
                          : "border-white/10 bg-white/[0.04]"
                      } ${!affordable ? "opacity-45" : ""}`}
                    >
                      <div className="text-xl font-black leading-none">{n}</div>
                      <div className="mt-1 text-[10px] font-semibold text-white/55">
                        {n === 1 ? t("card") : t("cards")}
                      </div>
                      <div className="mt-0.5 text-[10px] font-bold text-amber-300">{formatCoins(cost)}</div>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between rounded-2xl bg-black/25 px-4 py-2.5 text-sm">
                <span className="text-white/60">
                  {t("totalCost")} · {cardChoice} × {formatCoins(room.cardPrice)}
                </span>
                <span className="font-extrabold text-amber-300">
                  {formatCoins(cardCost)} {t("coins")}
                </span>
              </div>

              <button
                type="button"
                onClick={handleJoin}
                disabled={!connected || pending || balance < cardCost}
                className="w-full rounded-2xl bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500 py-3.5 text-base font-extrabold text-white shadow-lg shadow-indigo-950/50 transition active:scale-[0.98] disabled:opacity-45 disabled:saturate-50"
              >
                {balance < cardCost
                  ? t("notEnough")
                  : pending
                    ? t("loading")
                    : `${t("joinRound")} · ${formatCoins(cardCost)} ${t("coins")}`}
              </button>
              <p className="text-center text-[11px] text-white/40">
                {t("balance")}: {formatCoins(balance)} {t("coins")}
              </p>
            </div>
          )}
        </div>
      )}

      {/* =============================== CALLING PHASE =============================== */}
      {snapshot && (
        <div className="animate-rise flex-1 space-y-3 px-3 pb-32 pt-3">
          {/* Last called + recent + countdown */}
          <div className="glass rounded-3xl p-3">
            <div className="flex items-center gap-3">
              <div className="shrink-0 text-center">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-widest text-white/45">{t("lastCalled")}</p>
                {lastBall !== null ? (
                  <div key={lastBall} className="animate-pop">
                    <Ball n={lastBall} size="lg" />
                  </div>
                ) : (
                  <div className="flex h-20 w-20 items-center justify-center rounded-full border border-dashed border-white/15 text-lg text-white/30">
                    …
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between text-[11px] text-white/50">
                  <span className="font-semibold uppercase tracking-wider">{t("recentBalls")}</span>
                  <span className="tabular-nums">
                    {snapshot.called.length} / 75
                  </span>
                </div>
                <div className="mt-2 flex min-h-8 flex-wrap items-center gap-1.5">
                  {snapshot.called.length === 0 && <span className="text-xs text-white/35">{t("waitingForPlayer")}</span>}
                  {[...snapshot.called]
                    .slice(-8)
                    .reverse()
                    .map((n, i) => (
                      <Ball key={n} n={n} size="sm" dim={i > 2} />
                    ))}
                </div>
                <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-amber-400 transition-[width] duration-200 ease-linear"
                    style={{ width: `${callPct}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Line winner banner */}
          {snapshot.lineWinnerName && (
            <div className="rounded-2xl border border-amber-300/25 bg-amber-400/10 px-3 py-2 text-center text-xs font-semibold text-amber-200">
              🏆 {t("lineWonBy").replace("{name}", snapshot.lineWinnerName)}
            </div>
          )}

          {/* Spectator notice */}
          {!snapshot.joined && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-center">
              <p className="text-sm font-semibold text-white/85">{t("spectating")}</p>
              <p className="mt-0.5 text-xs text-white/50">{t("waitingNext")}</p>
            </div>
          )}

          {/* My cards */}
          {snapshot.joined && (
            <div className={`grid gap-2.5 ${snapshot.myCards.length >= 2 ? "grid-cols-2" : "grid-cols-1"}`}>
              {snapshot.myCards.map((c) => (
                <CardView
                  key={c.index}
                  numbers={c.numbers}
                  called={calledSet}
                  index={c.index}
                  compact={snapshot.myCards.length >= 2}
                />
              ))}
            </div>
          )}

          {/* Players */}
          <div className="glass rounded-2xl p-2.5">
            <div className="flex flex-wrap gap-1.5">
              {snapshot.players.map((p) => (
                <span
                  key={p.key}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    p.key === user.id
                      ? "bg-indigo-500/25 text-indigo-100 ring-1 ring-indigo-400/40"
                      : p.isBot
                        ? "bg-white/[0.05] text-white/50"
                        : "bg-white/[0.08] text-white/80"
                  }`}
                >
                  {p.name}
                  {p.isBot ? " 🤖" : ""}
                  <span className="opacity-60">
                    · {p.cardCount} {p.cardCount === 1 ? t("card") : t("cards")}
                  </span>
                </span>
              ))}
            </div>
          </div>

          {/* Board toggle */}
          <button
            type="button"
            onClick={() => {
              setShowBoard((v) => !v);
              haptic("select");
            }}
            className="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] py-2.5 text-xs font-bold text-white/70 transition active:scale-[0.99]"
          >
            <IconGrid width={15} height={15} /> {t("allBalls")} {showBoard ? "▲" : "▼"}
          </button>
          {showBoard && (
            <div className="glass animate-rise rounded-3xl p-3">
              <NumberBoard called={calledSet} />
            </div>
          )}

          {/* Sticky claim buttons */}
          {snapshot.joined && (
            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-night-950/90 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-xl">
              <div className="mx-auto flex max-w-md gap-2.5">
                <button
                  type="button"
                  onClick={() => handleClaim("line")}
                  disabled={snapshot.lineWinnerName !== null}
                  className="flex-1 rounded-2xl bg-gradient-to-b from-amber-300 to-amber-500 py-3.5 text-sm font-black uppercase tracking-wide text-amber-950 shadow-lg shadow-amber-950/30 transition active:scale-95 disabled:opacity-35 disabled:saturate-50"
                >
                  {t("claimLine")}
                </button>
                <button
                  type="button"
                  onClick={() => handleClaim("full_house")}
                  className="flex-1 rounded-2xl bg-gradient-to-b from-emerald-400 to-emerald-600 py-3.5 text-sm font-black uppercase tracking-wide text-emerald-950 shadow-lg shadow-emerald-950/30 transition active:scale-95"
                >
                  {t("claimFullHouse")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =============================== RESULT MODAL =============================== */}
      {result && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3 backdrop-blur-sm sm:items-center">
          <div className="animate-rise no-scrollbar max-h-[88vh] w-full max-w-md overflow-y-auto rounded-3xl border border-white/10 bg-night-900 p-5 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-indigo-300/80">{t("round")}</p>
                <h2 className="text-2xl font-extrabold tracking-tight">{t("roundResult")}</h2>
              </div>
              <button
                type="button"
                onClick={handleContinue}
                aria-label={t("continue")}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.07] text-white/60 active:scale-90"
              >
                <IconClose width={18} height={18} />
              </button>
            </div>

            <div
              className={`mt-4 rounded-2xl p-4 text-center ${
                result.myPayout > 0
                  ? "bg-gradient-to-br from-emerald-500/30 to-teal-600/20 ring-1 ring-emerald-400/30"
                  : "bg-white/[0.04] ring-1 ring-white/10"
              }`}
            >
              {result.myPayout > 0 ? (
                <>
                  <p className="text-3xl">🎉</p>
                  <p className="mt-1 text-sm font-semibold text-emerald-200">{t("youWon")}</p>
                  <p className="mt-0.5 flex items-center justify-center gap-1.5 text-3xl font-black text-emerald-300">
                    <IconCoin width={26} height={26} />
                    {formatCoins(result.myPayout)}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-2xl">🍀</p>
                  <p className="mt-1 text-sm font-semibold text-white/70">{t("betterLuck")}</p>
                </>
              )}
            </div>

            <div className="mt-4 space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-white/45">{t("winners")}</p>
              {result.winners.length === 0 && <p className="text-sm text-white/50">{t("noWinner")}</p>}
              {result.winners.map((w) => (
                <div
                  key={`${w.key}:${w.claimType}`}
                  className={`flex items-center justify-between rounded-2xl px-3.5 py-2.5 ${
                    w.key === user.id ? "bg-indigo-500/20 ring-1 ring-indigo-400/30" : "bg-white/[0.04]"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-lg">{w.claimType === "line_win" ? "🎯" : "🏆"}</span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold">
                        {w.name}
                        {w.key === user.id && <span className="ml-1.5 text-[10px] font-bold text-indigo-300">({t("you")})</span>}
                      </p>
                      <p className="text-[11px] text-white/50">{w.claimType === "line_win" ? t("line") : t("fullHouse")}</p>
                    </div>
                  </div>
                  <span className="flex shrink-0 items-center gap-1 text-sm font-extrabold tabular-nums text-amber-300">
                    <IconCoin width={14} height={14} />
                    {formatCoins(w.payout)}
                  </span>
                </div>
              ))}
              <div className="flex items-center justify-between px-1 pt-1 text-[11px] text-white/40">
                <span>
                  {t("pot")}: {formatCoins(result.pot)}
                </span>
                <span>
                  {t("rake")}: {formatCoins(result.rake)}
                </span>
              </div>
            </div>

            <div className="mt-4 rounded-2xl border border-white/10 bg-black/25 p-3.5">
              <p className="text-xs font-bold uppercase tracking-wider text-indigo-300/80">🔒 {t("provablyFair")}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-white/50">{t("verifyHint")}</p>
              <dl className="mt-2.5 space-y-2 text-[11px]">
                <div>
                  <dt className="text-white/40">{t("seed")}</dt>
                  <dd className="break-all font-mono text-[11px] leading-snug text-amber-200/90">{result.seed}</dd>
                </div>
                <div>
                  <dt className="text-white/40">{t("seedHash")}</dt>
                  <dd className="break-all font-mono text-[11px] leading-snug text-white/70">{result.seedHash}</dd>
                </div>
              </dl>
              <p className="mt-2.5 flex items-center justify-between text-[10px] text-white/35">
                <span>
                  {t("seedHash")}: {shortSeed(result.seedHash)}…
                </span>
                <span>
                  {result.called.length} / 75
                </span>
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {result.called.map((n) => (
                  <span
                    key={n}
                    className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white/[0.07] px-1 text-[10px] font-bold tabular-nums text-white/65"
                  >
                    {n}
                  </span>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={handleContinue}
              className="mt-4 w-full rounded-2xl bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500 py-3.5 text-base font-extrabold text-white shadow-lg shadow-indigo-950/50 transition active:scale-[0.98]"
            >
              {t("continue")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
