import { useMemo, useState } from "react";
import { useGame } from "../store/gameStore";
import { useNow } from "../lib/hooks";
import { CARTELA_COUNT, generateCartela, MAX_CARTELAS_PER_PLAYER } from "../utils/bingo";
import { formatNumber } from "../utils/format";
import { InfoCard } from "../components/InfoCard";
import { CartelaGrid } from "../components/CartelaGrid";
import { IconArrowLeft, IconRefresh, IconTicket } from "../components/Icons";

const PLACEHOLDER_CARD = generateCartela(38);

export function CartelaScreen() {
  const { state, store } = useGame();
  const now = useNow(200);
  const round = state.round;
  const seconds = Math.max(0, Math.ceil((round.registrationEndsAt - now) / 1000));
  const taken = round.botCartelas;
  const selected = state.selectedCartelas;
  const [previewChoice, setPreviewChoice] = useState<number | null>(null);
  const preview =
    previewChoice !== null && selected.includes(previewChoice)
      ? previewChoice
      : (selected[selected.length - 1] ?? null);
  const takenCount = Object.keys(taken).length + selected.length;
  const card = useMemo(() => (preview !== null ? generateCartela(preview) : null), [preview]);
  const atLimit = selected.length >= MAX_CARTELAS_PER_PLAYER;
  const nextCartelas = selected.length + 1;
  const nextCost = nextCartelas * round.stake;
  const lowBalance = !atLimit && state.balance < nextCost;

  const toggle = (n: number) => {
    if (!selected.includes(n)) setPreviewChoice(n);
    store.selectCartela(n);
  };

  return (
    <div className="animate-rise px-4 pb-28 pt-3">
      {/* Top bar */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={store.backToLobby}
          className="flex items-center gap-1 rounded-full glass px-3 py-2 text-xs font-extrabold text-white/85 transition active:scale-95"
        >
          <IconArrowLeft width={14} height={14} />
          Back
        </button>
        <h2 className="text-sm font-black tracking-wide text-white">Select Cartela</h2>
        <button
          type="button"
          onClick={store.refreshCartelas}
          className="flex items-center gap-1 rounded-full glass border-amber-300/25 px-3 py-2 text-xs font-extrabold text-amber-200 transition active:scale-95"
        >
          <IconRefresh width={13} height={13} />
          Refresh
        </button>
      </div>

      {/* Info strip */}
      <div className="mt-3 grid grid-cols-4 gap-1.5">
        <InfoCard label="Total (Play + Main)" value={formatNumber(state.balance)} valueClassName="text-[12px]" />
        <InfoCard
          label="Selected"
          value={`${selected.length}/${MAX_CARTELAS_PER_PLAYER}`}
          tone="emerald"
          valueClassName="text-[12px]"
        />
        <InfoCard label="Stake" value={`${round.stake} ETB`} tone="cyan" valueClassName="text-[11px]" />
        <InfoCard label="Starts In" value={`${seconds} s`} tone="gold" valueClassName="text-[13px]" />
      </div>

      {lowBalance && (
        <div
          role="alert"
          className="mt-3 rounded-2xl border border-rose-300/30 bg-rose-500/10 px-3 py-2 text-center text-[10px] font-bold leading-relaxed text-rose-100"
        >
          Low balance: {nextCartelas} cartela{nextCartelas === 1 ? "" : "s"} cost{nextCartelas === 1 ? "s" : ""}{" "}
          {nextCost} ETB, but your wallet has {formatNumber(state.balance)} ETB. Top up in the Wallet tab.
        </div>
      )}

      {/* Number grid */}
      <section className="mt-3 rounded-3xl glass p-2.5" aria-label="Cartela numbers">
        <div className="mb-2 flex items-center justify-between px-1">
          <p className="flex items-center gap-1.5 text-[11px] font-bold text-white/60">
            <IconTicket width={13} height={13} className="text-amber-300" />
            Pick up to {MAX_CARTELAS_PER_PLAYER} cartelas
          </p>
          <p className="text-[10px] font-semibold text-white/40">
            <span className="font-black text-[#ff8a4c]">{takenCount}</span> taken
          </p>
        </div>

        <div
          className="no-scrollbar grid max-h-[34vh] grid-cols-10 gap-1 overflow-y-auto pr-0.5"
          role="group"
          aria-label={`Available cartelas 1 to ${CARTELA_COUNT}`}
        >
          {Array.from({ length: CARTELA_COUNT }, (_, i) => i + 1).map((n) => {
            const isTaken = Boolean(taken[n]);
            const isSelected = selected.includes(n);
            const isPreview = isSelected && preview === n;
            const style = isTaken
              ? { backgroundColor: "#d94e14", borderColor: "rgba(255,255,255,0.12)" }
              : isSelected
                ? {
                    backgroundColor: "#00e676",
                    borderColor: isPreview ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.35)",
                    color: "#04221a",
                    boxShadow: isPreview ? "0 0 16px rgba(0, 230, 118, 0.55)" : undefined,
                  }
                : undefined;
            const look = isTaken
              ? "cursor-not-allowed border-white/10 text-white/55"
              : isSelected
                ? "scale-[1.04] border-white/60 font-black text-[#04221a]"
                : atLimit
                  ? "border-white/10 bg-[#241a4d]/50 text-white/45"
                  : "border-white/10 bg-[#241a4d]/75 text-white/90 hover:bg-[#31226a]";

            return (
              <button
                key={n}
                type="button"
                disabled={isTaken}
                onClick={() => toggle(n)}
                aria-pressed={isSelected}
                aria-label={`Cartela ${n}${isTaken ? " (taken)" : isSelected ? " (selected)" : ""}`}
                style={style}
                className={`flex h-8 items-center justify-center rounded-lg border text-[11px] font-extrabold tabular-nums transition active:scale-90 ${look}`}
              >
                {n}
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 flex items-center justify-center gap-4 px-1 text-[9px] font-semibold text-white/40">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-white/25" /> Available
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: "#d94e14" }} /> Taken
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: "#00e676" }} /> Yours
          </span>
        </div>
      </section>

      {/* Selected preview */}
      <section className="mt-3 rounded-3xl glass p-3" aria-live="polite">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300/25 bg-white/[0.05] px-3 py-2.5">
          <div className="flex items-center gap-1.5">
            <p className="text-sm font-extrabold text-white">
              Cartela No :{" "}
              <span className={preview !== null ? "text-[#00e676]" : "text-white/35"}>{preview ?? "—"}</span>
            </p>
            {selected.length > 1 && (
              <div className="ml-1 flex items-center gap-1">
                {selected.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setPreviewChoice(n)}
                    aria-label={`Preview cartela ${n}`}
                    aria-pressed={preview === n}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-black tabular-nums ring-1 transition active:scale-95 ${
                      preview === n
                        ? "bg-emerald-400/20 text-emerald-200 ring-emerald-300/40"
                        : "bg-white/[0.06] text-white/60 ring-white/10"
                    }`}
                  >
                    #{n}
                  </button>
                ))}
              </div>
            )}
          </div>
          {preview !== null ? (
            <span className="flex items-center gap-1 rounded-full bg-emerald-400/15 px-2.5 py-1 text-[10px] font-black text-emerald-300 ring-1 ring-emerald-300/25">
              <span className="h-1.5 w-1.5 rounded-full bg-[#00e676]" />
              Selected {selected.length}/{MAX_CARTELAS_PER_PLAYER}
            </span>
          ) : (
            <span className="text-[10px] font-semibold text-white/40">Tap a number to pick</span>
          )}
        </div>

        {card && preview !== null ? (
          <div key={preview} className="animate-pop mx-auto w-full max-w-[280px]">
            <CartelaGrid card={card} size="preview" />
          </div>
        ) : (
          <div className="relative mx-auto w-full max-w-[280px]">
            <div className="opacity-20 grayscale">
              <CartelaGrid card={PLACEHOLDER_CARD} size="preview" />
            </div>
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-center">
              <IconTicket width={22} height={22} className="text-amber-300/80" />
              <p className="text-[11px] font-bold text-white/60">Cartela preview appears here</p>
            </div>
          </div>
        )}

        <p className="mt-3 text-center text-[10px] font-medium leading-relaxed text-white/40">
          {selected.length > 0
            ? `${selected.length} cartela${selected.length > 1 ? "s" : ""} selected • ${selected.length * round.stake} ETB will be deducted when the countdown ends.${atLimit ? " Deselect one to swap." : ""}`
            : `Pick up to ${MAX_CARTELAS_PER_PLAYER} available cartelas (10 ETB each). If you don't pick one, you'll watch the round only.`}
        </p>
      </section>
    </div>
  );
}
