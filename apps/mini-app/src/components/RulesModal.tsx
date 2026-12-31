import { useEffect } from "react";
import { useGame } from "../store/gameStore";
import { IconClose, IconPlay } from "./Icons";
import { GameRulesSection } from "./GameRulesSection";

const RULES: ReadonlyArray<{ title: string; text: string }> = [
  {
    title: "One 10 ETB table",
    text: "Every round costs 10 ETB per cartela. The app keeps a 2 ETB (20%) service fee, and the remaining 8 ETB goes into the Derash prize pool.",
  },
  {
    title: "Pick up to 3 cartelas",
    text: "Before the countdown hits 0 s, tap one, two or three available numbers from the grid. Orange cartelas are already taken by other players; bright green is yours. Each cartela costs 10 ETB (30 ETB for three).",
  },
  {
    title: "Mark your numbers",
    text: "When a ball is called, daub it on your 5x5 card. Keep Automatic on to daub called numbers for you, or switch it off to mark them by hand.",
  },
  {
    title: "Complete a winning pattern",
    text: "Complete any single row, column or diagonal, or mark all four corners (the FREE centre counts), then tap BINGO! to win the Derash (80% of all stakes). The first completed pattern wins the round.",
  },
  {
    title: "Watching is allowed",
    text: "If a round is already in progress you can watch the board, wait for the next round, and join it with up to three cartelas.",
  },
];

export function RulesModal() {
  const { state, store } = useGame();

  useEffect(() => {
    if (!state.rulesOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") store.closeRules();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.rulesOpen, store]);

  if (!state.rulesOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 px-4 pb-6 pt-10 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rules-title"
      onClick={store.closeRules}
    >
      <div
        className="animate-rise relative max-h-[82vh] w-full max-w-md overflow-y-auto rounded-3xl glass-gold p-5 no-scrollbar"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-amber-300/80">JAH BINGO</p>
            <h2 id="rules-title" className="mt-0.5 text-xl font-black text-white">
              Game Rules
            </h2>
          </div>
          <button
            type="button"
            onClick={store.closeRules}
            aria-label="Close rules"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.07] text-white/75 ring-1 ring-white/10 transition active:scale-90"
          >
            <IconClose width={17} height={17} />
          </button>
        </div>

        <GameRulesSection />

        <section className="mt-5 border-t border-white/10 pt-4" aria-labelledby="how-to-play-title">
          <h3 id="how-to-play-title" className="text-sm font-black tracking-tight text-white">
            How to Play
          </h3>
          <ol className="mt-2.5 space-y-2.5">
            {RULES.map((rule, index) => (
              <li key={rule.title} className="flex gap-3 rounded-2xl bg-white/[0.045] p-3 ring-1 ring-white/[0.06]">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-amber-300 to-orange-400 text-xs font-black text-[#2a1600]">
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-white">{rule.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-white/60">{rule.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <button
          type="button"
          onClick={store.closeRules}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 py-3 text-sm font-extrabold text-white shadow-lg shadow-emerald-900/40 transition active:scale-[0.98]"
        >
          <IconPlay width={13} height={13} />
          Got it — let&apos;s play
        </button>
      </div>
    </div>
  );
}
