import { useGame } from "../store/gameStore";
import { formatDateTime, formatNumber } from "../utils/format";
import { IconHistory, IconRefresh, IconTicket } from "../components/Icons";

function SummaryStat(props: { label: string; value: string; accent: string }) {
  const { label, value, accent } = props;
  return (
    <div className="rounded-2xl glass px-2 py-2.5 text-center">
      <p className={`text-base font-black leading-none tabular-nums ${accent}`}>{value}</p>
      <p className="mt-1 text-[9px] font-bold uppercase tracking-wider text-white/45">{label}</p>
    </div>
  );
}

function timestamp(iso: string | null): number {
  if (!iso) return 0;
  const value = Date.parse(iso);
  return Number.isFinite(value) ? value : 0;
}

export function HistoryScreen() {
  const { state, store } = useGame();
  const finished = state.history.filter((entry) => entry.status !== "playing");
  const wins = finished.filter((entry) => entry.status === "won");
  const totalWon = wins.reduce((sum, entry) => sum + entry.prize, 0);

  return (
    <div className="animate-rise px-4 pb-28 pt-4">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-black tracking-tight text-white">Game History</h1>
          <p className="mt-0.5 text-xs text-white/45">Your recent 433Bingo rounds</p>
        </div>
        <button
          type="button"
          onClick={() => void store.loadHistory()}
          aria-label="Refresh history"
          className="flex items-center gap-1 rounded-full glass px-3 py-2 text-[11px] font-extrabold text-amber-200 transition active:scale-95"
        >
          <IconRefresh width={13} height={13} className={state.historyLoading ? "animate-spin" : ""} />
          Refresh
        </button>
      </header>

      <div className="mt-4 grid grid-cols-3 gap-2">
        <SummaryStat label="Played" value={String(finished.length)} accent="text-cyan-300" />
        <SummaryStat label="Wins" value={String(wins.length)} accent="text-emerald-300" />
        <SummaryStat label="Total Won" value={formatNumber(totalWon)} accent="text-amber-300" />
      </div>

      {finished.length === 0 ? (
        <div className="mt-4 flex flex-col items-center rounded-3xl glass px-5 py-10 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-300/10 text-amber-300 ring-1 ring-amber-300/25">
            <IconHistory width={26} height={26} />
          </span>
          {state.historyLoading ? (
            <>
              <p className="mt-3 text-base font-extrabold text-white">Loading history…</p>
              <p className="mt-1 text-xs leading-relaxed text-white/50">Fetching your rounds from the server.</p>
            </>
          ) : (
            <>
              <p className="mt-3 text-base font-extrabold text-white">No games yet</p>
              <p className="mt-1 text-xs leading-relaxed text-white/50">
                Play your first round to see your results here.
              </p>
              <button
                type="button"
                onClick={() => store.setTab("game")}
                className="mt-4 rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 px-6 py-2.5 text-sm font-extrabold text-white shadow-lg shadow-emerald-900/40 transition active:scale-95"
              >
                Go to Lobby
              </button>
            </>
          )}
        </div>
      ) : (
        <ul className="mt-4 space-y-2">
          {finished.map((entry) => (
            <li
              key={`${entry.gameId}-${entry.startedAt}`}
              className="flex items-center justify-between gap-3 rounded-2xl glass px-3 py-3"
            >
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-sm font-extrabold text-white">
                  <IconTicket width={14} height={14} className="text-amber-300" />
                  Cartela #{entry.cartela}
                </p>
                <p className="mt-0.5 truncate text-[10px] font-semibold text-white/45">
                  {entry.gameId} • Stake {entry.stake} •{" "}
                  {formatDateTime(timestamp(entry.finishedAt ?? entry.startedAt))}
                </p>
                {entry.status === "won" ? (
                  <p className="mt-1 text-[10px] font-bold text-amber-200/85">
                    {entry.pattern ?? "Bingo"}
                  </p>
                ) : entry.winnerName === "Left the round" ? (
                  <p className="mt-1 text-[10px] font-semibold text-white/40">Left early</p>
                ) : entry.winnerName ? (
                  <p className="mt-1 truncate text-[10px] font-semibold text-white/40">
                    Won by {entry.winnerName}
                  </p>
                ) : null}
              </div>
              <div className="shrink-0 text-right">
                {entry.status === "won" ? (
                  <span className="rounded-full bg-emerald-400/15 px-2.5 py-1 text-[11px] font-black text-emerald-300 ring-1 ring-emerald-300/25">
                    +{formatNumber(entry.prize)}
                  </span>
                ) : (
                  <span className="rounded-full bg-rose-400/10 px-2.5 py-1 text-[11px] font-black text-rose-300/90 ring-1 ring-rose-300/20">
                    -{formatNumber(entry.stake)}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-4 text-center text-[10px] text-white/30">History is synced with your account.</p>
    </div>
  );
}
