import { useGame } from "../store/gameStore";
import { formatDateTime, formatNumber } from "../utils/format";
import { IconCoin, IconGame, IconGift, IconTicket, IconWallet } from "../components/Icons";

export function WalletScreen() {
  const { state, store } = useGame();
  const transactions = state.walletTx;

  return (
    <div className="animate-rise px-4 pb-28 pt-4">
      <header>
        <h1 className="text-xl font-black tracking-tight text-white">Wallet</h1>
        <p className="mt-0.5 text-xs text-white/45">Demo balances for 433Bingo</p>
      </header>

      {/* Main wallet */}
      <section className="mt-4 rounded-3xl glass-gold p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-amber-200/75">
              <IconCoin width={13} height={13} />
              Main Wallet
            </p>
            <p className="mt-1 text-3xl font-black tabular-nums text-white">
              {formatNumber(state.mainWallet)}{" "}
              <span className="text-sm font-bold text-white/45">coins</span>
            </p>
          </div>
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-300 to-orange-400 text-[#2a1600] shadow-lg shadow-orange-900/30">
            <IconWallet width={24} height={24} />
          </span>
        </div>
        <p className="mt-2 text-[10px] leading-relaxed text-white/45">
          Your demo balance from the bot account. Use the bot menu for demo deposits and withdrawals.
        </p>
      </section>

      {/* Play wallet */}
      <section className="mt-3 rounded-3xl glass p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-emerald-300/80">
              <IconGame width={13} height={13} />
              Play Wallet
            </p>
            <p className="mt-1 text-3xl font-black tabular-nums text-emerald-300">
              {formatNumber(state.playWallet)}{" "}
              <span className="text-sm font-bold text-white/45">coins</span>
            </p>
          </div>
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-500 text-white shadow-lg shadow-emerald-900/30">
            <IconTicket width={24} height={24} />
          </span>
        </div>
        <p className="mt-2 text-[10px] leading-relaxed text-white/45">
          Stakes come from your Play Wallet and Bingo winnings are credited back to it instantly.
        </p>
        <button
          type="button"
          onClick={store.addDemoBonus}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500 py-3 text-sm font-extrabold text-white shadow-lg shadow-emerald-900/40 ring-1 ring-white/20 transition active:scale-[0.98]"
        >
          <IconGift width={16} height={16} />
          Add 500 demo credits
        </button>
      </section>

      {/* Play activity */}
      <section className="mt-4">
        <h2 className="px-1 text-xs font-extrabold uppercase tracking-wider text-white/55">Play activity</h2>
        {transactions.length === 0 ? (
          <div className="mt-2 rounded-2xl glass px-4 py-6 text-center text-xs font-medium text-white/40">
            No play activity yet. Join a round to get started.
          </div>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {transactions.map((tx) => (
              <li key={tx.id} className="flex items-center justify-between gap-3 rounded-2xl glass px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-white/90">{tx.label}</p>
                  <p className="mt-0.5 text-[10px] font-medium text-white/40">{formatDateTime(tx.at)}</p>
                </div>
                <span
                  className={`shrink-0 text-xs font-black tabular-nums ${
                    tx.amount >= 0 ? "text-emerald-300" : "text-rose-300"
                  }`}
                >
                  {tx.amount >= 0 ? "+" : "−"}
                  {formatNumber(Math.abs(tx.amount))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="mt-4 text-center text-[10px] text-white/30">Demo only — no real money is involved.</p>
    </div>
  );
}
