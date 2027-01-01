import { useGame } from "../store/gameStore";
import { formatDateTime, formatEtb, formatNumber } from "../utils/format";
import type { PaymentRequestView } from "../lib/api";
import { IconCoin, IconGift, IconRefresh, IconWallet } from "../components/Icons";

const LEDGER_LABELS: Record<string, string> = {
  signup_grant: "Welcome bonus",
  daily_bonus: "Daily bonus",
  buy_in: "Round entry",
  line_win: "Bingo win",
  full_house_win: "Bingo win",
  referral_bonus: "Referral bonus",
  admin_credit: "Admin credit",
  admin_debit: "Admin adjustment",
  deposit: "Deposit",
  withdrawal: "Withdrawal",
  refund: "Refund",
};

const STATUS_STYLES: Record<PaymentRequestView["status"], string> = {
  pending: "bg-amber-300/10 text-amber-200 ring-amber-300/25",
  approved: "bg-emerald-400/15 text-emerald-300 ring-emerald-300/25",
  rejected: "bg-rose-400/10 text-rose-300 ring-rose-300/20",
};

function timestamp(iso: string): number {
  const value = Date.parse(iso);
  return Number.isFinite(value) ? value : 0;
}

function methodLabel(method: PaymentRequestView["method"]): string {
  if (method === "telebirr") return "Telebirr";
  if (method === "cbebirr") return "CBE Birr";
  return "Manual";
}

export function WalletScreen() {
  const { state, store } = useGame();
  const { ledger, payments, config, walletLoading } = state;
  const welcomeBonus = config?.startingGrant ?? 10;

  return (
    <div className="animate-rise px-4 pb-28 pt-4">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-black tracking-tight text-white">Wallet</h1>
          <p className="mt-0.5 text-xs text-white/45">Your JAH BINGO balance &amp; activity</p>
        </div>
        <button
          type="button"
          onClick={() => void store.refreshWallet()}
          aria-label="Refresh wallet"
          className="flex items-center gap-1 rounded-full glass px-3 py-2 text-[11px] font-extrabold text-amber-200 transition active:scale-95"
        >
          <IconRefresh width={13} height={13} className={walletLoading ? "animate-spin" : ""} />
          Refresh
        </button>
      </header>

      {/* Wallets */}
      <section className="mt-4 grid grid-cols-1 gap-2.5">
        <div className="rounded-3xl glass-gold p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-amber-200/75">
                <IconCoin width={13} height={13} />
                Play Wallet
              </p>
              <p className="mt-1 text-3xl font-black tabular-nums text-white">
                {formatNumber(state.playBalance)}{" "}
                <span className="text-sm font-bold text-white/45">ETB</span>
              </p>
            </div>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-300 to-orange-400 text-[#2a1600] shadow-lg shadow-orange-900/30">
              <IconWallet width={24} height={24} />
            </span>
          </div>
          <p className="mt-2 text-[10px] leading-relaxed text-white/45">
            Deposits, welcome bonus and referral bonuses. Used first for the 10 ETB table and not
            withdrawable.
          </p>
          <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-400/10 px-2.5 py-1 text-[10px] font-bold text-emerald-200 ring-1 ring-emerald-300/20">
            <IconGift width={12} height={12} />
            {formatNumber(welcomeBonus)} ETB welcome bonus credited to your Play Wallet
          </p>
        </div>

        <div className="rounded-3xl glass p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-emerald-200/75">
                <IconCoin width={13} height={13} />
                Main Wallet · Withdrawable
              </p>
              <p className="mt-1 text-3xl font-black tabular-nums text-white">
                {formatNumber(state.mainBalance)}{" "}
                <span className="text-sm font-bold text-white/45">ETB</span>
              </p>
            </div>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-300 to-teal-500 text-white shadow-lg shadow-emerald-900/30">
              <IconWallet width={24} height={24} />
            </span>
          </div>
          <p className="mt-2 text-[10px] leading-relaxed text-white/45">
            Bingo winnings are credited here instantly. Withdraw from the Telegram bot via Telebirr once
            you meet the withdrawal requirements.
          </p>
        </div>
      </section>

      {/* Actions */}
      <section className="mt-3">
        <button
          type="button"
          onClick={store.openDeposit}
          className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#0284c7] via-[#06b6d4] to-[#3b82f6] px-3 py-3 text-xs font-extrabold text-white shadow-lg shadow-cyan-900/40 ring-1 ring-white/20 transition active:scale-[0.98]"
        >
          <IconWallet width={16} height={16} />
          <span>Deposit via Bot</span>
        </button>
      </section>
      <p className="mt-2 px-1 text-[10px] leading-relaxed text-white/40">
        Deposits are Telebirr-only and credited to your Play Wallet from the Telegram bot menu once
        approved. Withdrawals are paid from your Main Wallet: the requested amount is deducted as soon as
        you submit the request and returned to your Main Wallet if it is rejected.
      </p>

      {/* Payment requests */}
      {payments.length > 0 && (
        <section className="mt-4">
          <h2 className="px-1 text-xs font-extrabold uppercase tracking-wider text-white/55">
            Payment Requests
          </h2>
          <ul className="mt-2 space-y-1.5">
            {payments.map((payment) => (
              <li key={payment.id} className="flex items-center justify-between gap-3 rounded-2xl glass px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-white/90">
                    {payment.kind === "deposit" ? "Deposit" : "Withdrawal"} • {methodLabel(payment.method)}
                  </p>
                  <p className="mt-0.5 text-[10px] font-medium text-white/40">
                    {formatDateTime(timestamp(payment.createdAt))}
                    {payment.reference ? ` • Ref ${payment.reference}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs font-black tabular-nums text-white/85">
                    {formatEtb(payment.amount)}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wide ring-1 ${STATUS_STYLES[payment.status]}`}
                  >
                    {payment.status}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Ledger activity */}
      <section className="mt-4">
        <h2 className="px-1 text-xs font-extrabold uppercase tracking-wider text-white/55">Wallet Activity</h2>
        {ledger.length === 0 ? (
          <div className="mt-2 rounded-2xl glass px-4 py-6 text-center text-xs font-medium text-white/40">
            {walletLoading ? "Loading your activity…" : "No wallet activity yet. Join a round to see your entries here."}
          </div>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {ledger.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-3 rounded-2xl glass px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-white/90">
                    {LEDGER_LABELS[entry.type] ?? entry.type}
                  </p>
                  <p className="mt-0.5 text-[10px] font-medium text-white/40">
                    {formatDateTime(timestamp(entry.createdAt))} • {entry.walletKind === "play" ? "Play Wallet" : "Main Wallet"}{" "}
                    {formatNumber(entry.balanceAfter)}
                  </p>
                </div>
                <span
                  className={`shrink-0 text-xs font-black tabular-nums ${
                    entry.amount >= 0 ? "text-emerald-300" : "text-rose-300"
                  }`}
                >
                  {entry.amount >= 0 ? "+" : "-"}
                  {formatNumber(Math.abs(entry.amount))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="mt-4 text-center text-[10px] text-white/30">
        Deposits and bonuses go to Play Wallet · Winnings go to Main Wallet (withdrawable).
      </p>
    </div>
  );
}
