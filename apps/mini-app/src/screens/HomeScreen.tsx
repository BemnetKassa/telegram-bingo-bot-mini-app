import type { ReactNode } from "react";
import { useGame } from "../store/gameStore";
import { formatNumber } from "../utils/format";
import { IconHelp, IconPlay, IconSparkles, IconTrophy, IconUsers } from "../components/Icons";

function Stat(props: { icon: ReactNode; value: string; label: string; accent: string }) {
  const { icon, value, label, accent } = props;
  return (
    <div className="flex flex-col items-center gap-0.5 px-1">
      <span className={`flex h-6 w-6 items-center justify-center ${accent}`}>{icon}</span>
      <p className={`mt-0.5 text-base font-black leading-none tabular-nums ${accent}`}>{value}</p>
      <p className="text-[9px] font-semibold uppercase tracking-wide text-white/45">{label}</p>
    </div>
  );
}

export function HomeScreen() {
  const { state, store } = useGame();
  const roundLive = state.round.phase !== "registration";

  return (
    <div className="animate-rise px-4 pb-28 pt-4">
      {/* Header */}
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white shadow-[0_0_22px_rgba(255,255,255,0.28)] ring-2 ring-amber-200/60">
            <span className="bg-gradient-to-br from-[#7c3aed] to-[#4c1d95] bg-clip-text text-2xl font-black leading-none text-transparent">
              B
            </span>
          </div>
          <h1 className="gold-text text-xl font-black tracking-tight">433Bingo</h1>
        </div>
        <button
          type="button"
          onClick={store.openRules}
          className="flex items-center gap-1.5 rounded-full glass border-amber-300/25 px-3.5 py-2 text-xs font-extrabold text-amber-200 transition active:scale-95"
        >
          <IconHelp width={14} height={14} />
          Rules
        </button>
      </header>

      {/* Hero */}
      <section className="mt-8 text-center">
        <p className="text-2xl font-bold tracking-tight text-white">Welcome to</p>
        <h2 className="gold-text mt-1 text-5xl font-black tracking-tight drop-shadow-[0_4px_24px_rgba(251,191,36,0.35)]">
          433Bingo
        </h2>
        <p className="mx-auto mt-2.5 max-w-[260px] text-xs font-medium leading-relaxed text-white/50">
          Pick your stake, grab a cartela and call Bingo to win the Derash.
        </p>
      </section>

      {/* Stake selection */}
      <section className="mt-7 rounded-3xl glass-gold p-4" aria-labelledby="stake-title">
        <div className="mb-4 flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-400/15 text-amber-300 ring-1 ring-amber-300/25">
            <IconPlay width={11} height={11} />
          </span>
          <h3 id="stake-title" className="text-base font-extrabold tracking-tight text-white">
            Choose Your Stake
          </h3>
        </div>

        <div className="space-y-3">
          <button
            type="button"
            onClick={() => store.play(10)}
            className="flex w-full items-center justify-center gap-2.5 rounded-full bg-gradient-to-r from-[#059669] via-[#10b981] to-[#14b8a6] py-3.5 text-base font-black text-white shadow-[0_12px_28px_-10px_rgba(16,185,129,0.8)] ring-1 ring-white/25 transition active:scale-[0.98]"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/20">
              <IconPlay width={12} height={12} />
            </span>
            Play 10
          </button>

          <button
            type="button"
            onClick={() => store.play(20)}
            className="flex w-full items-center justify-center gap-2.5 rounded-full bg-gradient-to-r from-[#0284c7] via-[#06b6d4] to-[#3b82f6] py-3.5 text-base font-black text-white shadow-[0_12px_28px_-10px_rgba(6,182,212,0.8)] ring-1 ring-white/25 transition active:scale-[0.98]"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/20">
              <IconPlay width={12} height={12} />
            </span>
            Play 20
          </button>
        </div>

        <div className="mt-3.5 flex items-center justify-between gap-2 px-1 text-[10px] font-semibold text-white/40">
          <span>
            Play Wallet: <span className="font-black text-emerald-300">{formatNumber(state.playWallet)}</span> coins
          </span>
          {roundLive && <span className="text-amber-300/80">Round in progress — Play to watch</span>}
        </div>
      </section>

      {/* Stats */}
      <section className="mt-5 rounded-3xl glass p-4" aria-label="433Bingo stats">
        <div className="grid grid-cols-3 divide-x divide-white/10">
          <Stat
            icon={<IconUsers width={17} height={17} />}
            value="45,000+"
            label="Active Players"
            accent="text-amber-300"
          />
          <Stat
            icon={<IconSparkles width={17} height={17} />}
            value="12,400+"
            label="Games Today"
            accent="text-cyan-300"
          />
          <Stat
            icon={<IconTrophy width={17} height={17} />}
            value="2.4M"
            label="Coins Won"
            accent="text-emerald-300"
          />
        </div>
      </section>

      <p className="mt-6 text-center text-[10px] font-medium tracking-wide text-white/30">
        Demo play only • No real money involved
      </p>
    </div>
  );
}
