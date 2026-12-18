import { useMemo } from "react";
import { useGame } from "../store/gameStore";
import { useNow } from "../lib/hooks";
import { CARTELA_COUNT, generateCartela } from "../utils/bingo";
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
  const selected = state.selectedCartela;
  const takenCount = Object.keys(taken).length + (selected !== null ? 1 : 0);
  const card = useMemo(() => (selected !== null ? generateCartela(selected) : null), [selected]);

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
        <InfoCard label="Main Wallet" value={formatNumber(state.mainWallet)} valueClassName="text-[12px]" />
        <InfoCard label="Play Wallet" value={formatNumber(state.playWallet)} tone="emerald" valueClassName="text-[12px]" />
        <InfoCard label="Stake" value={round.stake} tone="cyan" valueClassName="text-[12px]" />
        <InfoCard label="Starts In" value={`${seconds} s`} tone="gold" valueClassName="text-[13px]" />
      </div>

      {/* Number grid */}
      <section className="mt-3 rounded-3xl glass p-2.5" aria-label="Cartela numbers">
        <div className="mb-2 flex items-center justify-between px-1">
          <p className="flex items-center gap-1.5 text-[11px] font-bold text-white/60">
            <IconTicket width={13} height={13} className="text-amber-300" />
            Pick your cartela
          </p>
          <p className="text-[10px] font-semibold text-white/40">
            <span className="font-black text-[#ff8a4c]">{takenCount}</span> taken
          </p>
        </div>

        <div
          className="no-scrollbar grid max-h-[34vh] grid-cols-8 gap-1.5 overflow-y-auto pr-0.5"
          role="group"
          aria-label={`Available cartelas 1 to ${CARTELA_COUNT}`}
        >
          {Array.from({ length: CARTELA_COUNT }, (_, i) => i + 1).map((n) => {
            const isTaken = Boolean(taken[n]);
            const isSelected = selected === n;
            const style = isTaken
              ? { backgroundColor: "#d94e14", borderColor: "rgba(255,255,255,0.12)" }
              : isSelected
                ? {
                    backgroundColor: "#00e676",
                    borderColor: "rgba(255,255,255,0.7)",
                    color: "#04221a",
                    boxShadow: "0 0 16px rgba(0, 230, 118, 0.55)",
                  }
                : undefined;
            const look = isTaken
              ? "cursor-not-allowed border-white/10 text-white/55"
              : isSelected
                ? "scale-[1.04] border-white/60 font-black text-[#04221a]"
                : "border-white/10 bg-[#241a4d]/75 text-white/90 hover:bg-[#31226a]";

            return (
              <button
                key={n}
                type="button"
                disabled={isTaken}
                onClick={() => store.selectCartela(n)}
                aria-pressed={isSelected}
                aria-label={`Cartela ${n}${isTaken ? " (taken)" : isSelected ? " (selected)" : ""}`}
                style={style}
                className={`flex h-9 items-center justify-center rounded-xl border text-xs font-extrabold tabular-nums transition active:scale-90 ${look}`}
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
        <div className="mb-3 flex items-center justify-between gap-2 rounded-2xl border border-amber-300/25 bg-white/[0.05] px-3 py-2.5">
          <p className="text-sm font-extrabold text-white">
            Cartela No :{" "}
            <span className={selected !== null ? "text-[#00e676]" : "text-white/35"}>{selected ?? "—"}</span>
          </p>
          {selected !== null ? (
            <span className="flex items-center gap-1 rounded-full bg-emerald-400/15 px-2.5 py-1 text-[10px] font-black text-emerald-300 ring-1 ring-emerald-300/25">
              <span className="h-1.5 w-1.5 rounded-full bg-[#00e676]" />
              Selected
            </span>
          ) : (
            <span className="text-[10px] font-semibold text-white/40">Tap a number to preview</span>
          )}
        </div>

        {card && selected !== null ? (
          <div key={selected} className="animate-pop mx-auto w-full max-w-[280px]">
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
          {selected !== null
            ? "You will join the round with this cartela when the countdown ends."
            : "Pick any available cartela to join. If you don't pick one, you'll watch the round only."}
        </p>
      </section>
    </div>
  );
}
