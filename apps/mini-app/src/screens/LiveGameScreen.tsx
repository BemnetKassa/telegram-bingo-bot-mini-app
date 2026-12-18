import { useGame } from "../store/gameStore";
import { ballLabel, colorForBall, findWinningPatterns, patternCellKeys } from "../utils/bingo";
import { formatNumber } from "../utils/format";
import { InfoCard } from "../components/InfoCard";
import { MasterBoard } from "../components/MasterBoard";
import { CartelaGrid } from "../components/CartelaGrid";
import { ToggleSwitch } from "../components/ToggleSwitch";
import {
  IconEye,
  IconLogout,
  IconRefresh,
  IconTrophy,
  IconVolume,
  IconVolumeOff,
} from "../components/Icons";

const AM_WATCHING_MESSAGE =
  "የዚህ ዙር ጨዋታ ተጀምሯል። አዲስ ዙር እስኪጀምር እዚህ ይጠብቁ።";

export function LiveGameScreen() {
  const { state, store } = useGame();
  const { round, card, marked, automatic, muted, refreshing } = state;

  const called = round.called;
  const calledSet = new Set(called);
  const latest = called.length > 0 ? called[called.length - 1] : null;
  const recent = called.slice(-4).reverse();
  const playersCount =
    round.players.length > 0
      ? round.players.length
      : Object.keys(round.botCartelas).length + (round.playerCartela !== null ? 1 : 0);
  const derash = round.derash > 0 ? round.derash : round.stake * Math.max(1, playersCount);

  const isPlayer = round.playerCartela !== null && card !== null;
  const live = round.phase === "live";
  const finished = round.phase === "finished";

  const markedPatterns = isPlayer && card ? findWinningPatterns(marked) : [];
  const livePatterns = live ? markedPatterns : [];
  const winningCells = new Set<string>();
  for (const pattern of markedPatterns) {
    for (const key of patternCellKeys(pattern)) winningCells.add(key);
  }
  const hasWin = livePatterns.length > 0;

  return (
    <div className="animate-rise flex min-h-dvh flex-col px-3 pt-3">
      {/* Top info strip */}
      <div className="grid grid-cols-5 gap-1">
        <InfoCard
          label="Game ID"
          value={round.gameId}
          className="px-0.5 py-1.5"
          valueClassName="font-mono text-[10px] tracking-tight"
        />
        <InfoCard
          label="Players"
          value={playersCount}
          tone="cyan"
          className="px-0.5 py-1.5"
          valueClassName="text-[12px]"
        />
        <InfoCard
          label="Bet"
          value={round.stake}
          tone="orange"
          className="px-0.5 py-1.5"
          valueClassName="text-[12px]"
        />
        <InfoCard
          label="Derash"
          value={formatNumber(derash)}
          tone="gold"
          className="px-0.5 py-1.5"
          valueClassName="text-[12px]"
        />
        <InfoCard
          label="Called"
          value={called.length}
          tone="emerald"
          className="px-0.5 py-1.5"
          valueClassName="text-[12px]"
        />
      </div>

      {/* Two-column main area */}
      <div className="mb-3 mt-2 grid grid-cols-2 gap-2">
        {/* Left: master calling board */}
        <section aria-label="Master calling board" className="min-w-0">
          <div className="rounded-2xl glass p-1.5">
            <MasterBoard called={called} latest={latest} />
          </div>
        </section>

        {/* Right: recent calls, active ball, automatic toggle, player card */}
        <section aria-label="Live calls and player card" className="flex min-w-0 flex-col gap-2">
          {/* Recent calls + speaker toggle */}
          <div className="flex items-center justify-between gap-1 rounded-2xl glass px-1.5 py-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-1">
              {recent.length === 0 ? (
                <span className="truncate px-1 text-[10px] font-semibold text-white/40">No calls yet</span>
              ) : (
                recent.map((n, index) => (
                  <span
                    key={`${n}-${index}`}
                    title={ballLabel(n)}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[7px] font-black tracking-tight text-white shadow-[0_3px_8px_rgba(0,0,0,0.35)] ring-1 ring-white/30 sm:h-7 sm:w-7 sm:text-[8px]"
                    style={{
                      backgroundColor: colorForBall(n),
                      opacity: index === 0 ? 1 : Math.max(0.55, 1 - index * 0.13),
                    }}
                  >
                    {ballLabel(n)}
                  </span>
                ))
              )}
            </div>
            <button
              type="button"
              onClick={store.toggleMute}
              aria-label={muted ? "Unmute ball announcements" : "Mute ball announcements"}
              aria-pressed={muted}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-white/75 ring-1 ring-white/10 transition active:scale-90"
            >
              {muted ? <IconVolumeOff width={14} height={14} /> : <IconVolume width={14} height={14} />}
            </button>
          </div>

          {/* Active call ball */}
          <div className="relative flex flex-col items-center justify-center overflow-hidden rounded-2xl glass-gold px-2 pb-2 pt-2.5">
            <div className="pointer-events-none absolute inset-x-5 top-2 h-20 rounded-full bg-amber-300/20 blur-2xl" />
            <div
              key={latest ?? "none"}
              className="animate-ball-pop relative flex h-[88px] w-[88px] items-center justify-center rounded-full bg-white shadow-[0_0_28px_rgba(255,255,255,0.45),inset_0_-6px_14px_rgba(15,23,42,0.12)] ring-[6px] ring-[#fbbf24] sm:h-24 sm:w-24"
            >
              <span className="absolute inset-[6px] rounded-full border-2 border-dashed border-amber-300/70" />
              {latest !== null ? (
                <div className="flex flex-col items-center leading-none">
                  <span
                    className="text-[10px] font-black tracking-[0.28em]"
                    style={{ color: colorForBall(latest) }}
                  >
                    {ballLabel(latest).split("-")[0]}
                  </span>
                  <span className="mt-0.5 text-[34px] font-black tracking-tight text-slate-900 sm:text-[38px]">
                    {latest}
                  </span>
                </div>
              ) : (
                <span className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">Ready</span>
              )}
            </div>
            <p className="relative mt-1.5 text-[9px] font-bold uppercase tracking-[0.18em] text-amber-200/75">
              {latest !== null ? `Ball ${ballLabel(latest)}` : finished ? "Round over" : "Waiting for call"}
            </p>
          </div>

          {/* Auto-daub toggle */}
          <div className="flex items-center justify-between rounded-2xl glass px-3 py-2">
            <span className="text-xs font-bold text-white/85">Automatic</span>
            <ToggleSwitch checked={automatic} onChange={store.toggleAutomatic} label="Automatic daub" />
          </div>

          {/* Player card or spectator panel */}
          {isPlayer && card ? (
            <div className="flex flex-col rounded-2xl glass p-2">
              <div className="mb-1.5 flex items-center justify-between gap-1">
                <p className="truncate text-[10px] font-extrabold uppercase tracking-wider text-white/65">
                  Your Cartela
                </p>
                <span className="rounded-full bg-emerald-400/15 px-1.5 py-0.5 text-[10px] font-black text-emerald-300 ring-1 ring-emerald-300/25">
                  #{round.playerCartela}
                </span>
              </div>

              <CartelaGrid
                card={card}
                marks={marked}
                calledSet={calledSet}
                interactive={live}
                onCellClick={store.tapCell}
                winningCells={winningCells.size > 0 ? winningCells : undefined}
                size="player"
              />

              {finished ? (
                <div
                  className={`mt-2 rounded-xl border px-2 py-2 text-center text-[10px] font-extrabold leading-snug ${
                    round.winner?.kind === "you"
                      ? "border-emerald-300/40 bg-emerald-400/15 text-emerald-200"
                      : "border-white/10 bg-white/[0.05] text-white/70"
                  }`}
                >
                  {round.winner?.kind === "you"
                    ? `Bingo! You won ${formatNumber(round.winner.prize)} with ${round.winner.pattern}. Next round is starting...`
                    : round.winner
                      ? `${round.winner.name} won this round. Next round is starting...`
                      : "Round ended. Next round is starting..."}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={store.claimBingo}
                  className={`mt-2 flex h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-black uppercase tracking-wide transition active:scale-[0.97] ${
                    hasWin
                      ? "animate-win-pulse bg-gradient-to-r from-emerald-400 via-[#00e676] to-amber-300 text-[#04221a] shadow-[0_0_22px_rgba(0,230,118,0.55)] ring-2 ring-amber-200/80"
                      : "bg-gradient-to-r from-emerald-600 to-teal-500 text-white/95 shadow-lg ring-1 ring-white/15"
                  }`}
                >
                  {hasWin && <IconTrophy width={14} height={14} />}
                  <span>{hasWin ? `BINGO! ${livePatterns[0]?.label ?? ""}` : "BINGO!"}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center rounded-2xl glass px-2.5 py-4 text-center">
              {finished && (
                <div className="mb-2 rounded-xl border border-amber-300/25 bg-amber-300/10 px-2 py-1.5 text-[10px] font-bold text-amber-200">
                  {round.winner ? `${round.winner.name} won • ${round.winner.pattern}` : "Round finished"}
                </div>
              )}
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-300/10 text-amber-300 ring-1 ring-amber-300/25">
                <IconEye width={19} height={19} />
              </span>
              <p className="mt-2 text-sm font-black text-amber-200">Watching Only</p>
              <p className="mt-1.5 text-[11px] leading-relaxed text-white/70" lang="am">
                {AM_WATCHING_MESSAGE}
              </p>
              <p className="mt-2 text-[9px] font-semibold uppercase tracking-wider text-white/35">
                Waiting for the next round
              </p>
            </div>
          )}
        </section>
      </div>

      {/* Bottom action row */}
      <div className="sticky bottom-0 z-20 -mx-3 mt-auto grid grid-cols-3 gap-2 border-t border-white/10 bg-[#0f172a]/90 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur-xl">
        <button
          type="button"
          onClick={store.leaveGame}
          className="flex h-11 items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#e11d48] via-[#ef4444] to-[#f97316] text-xs font-extrabold text-white shadow-[0_10px_22px_-10px_rgba(239,68,68,0.85)] ring-1 ring-white/15 transition active:scale-95 sm:text-sm"
        >
          <IconLogout width={15} height={15} />
          Leave
        </button>

        <button
          type="button"
          onClick={store.refreshRound}
          className="flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-rose-300/15 bg-gradient-to-r from-[#5b1f33] to-[#3d1426] text-xs font-extrabold text-white/80 transition active:scale-95 sm:text-sm"
        >
          <IconRefresh width={15} height={15} className={refreshing ? "animate-spin" : ""} />
          Refresh
        </button>

        <button
          type="button"
          onClick={store.toggleAutomatic}
          aria-pressed={automatic}
          className={`flex h-11 items-center justify-center gap-1.5 rounded-2xl border text-xs font-extrabold text-white transition active:scale-95 sm:text-sm ${
            automatic
              ? "border-amber-200/30 bg-gradient-to-r from-[#6b7a1f] to-[#b58b16] shadow-[0_0_18px_rgba(202,138,4,0.35)]"
              : "border-amber-200/10 bg-gradient-to-r from-[#3f3a18] to-[#5c4a17] text-white/70"
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              automatic ? "bg-emerald-300 shadow-[0_0_8px_#6ee7b7]" : "bg-white/40"
            }`}
          />
          Automatic
        </button>
      </div>
    </div>
  );
}
