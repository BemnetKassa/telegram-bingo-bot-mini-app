import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HistoryRow, LedgerEntryView, MeResponse, PublicConfig } from "@bingo/shared";
import { api, ApiError } from "../lib/api";
import { formatCoins, timeAgo } from "../lib/format";
import { ledgerTypeKey, roomDisplayName, useI18n, type Language } from "../lib/i18n";
import { getWebApp, haptic } from "../lib/telegram";
import { IconCheck, IconCoin, IconCopy, IconGift, IconHistory, IconShare, IconWallet } from "../components/Icons";

interface WalletProps {
  token: string;
  balance: number;
  user: MeResponse["user"];
  config: PublicConfig | null;
  lang: Language;
  onLanguage: (lang: Language) => void;
  onBalance: (balance: number) => void;
}

function ledgerEmoji(type: string): string {
  switch (type) {
    case "signup_grant":
      return "🎁";
    case "daily_bonus":
      return "📅";
    case "buy_in":
      return "🎟️";
    case "line_win":
      return "🎯";
    case "full_house_win":
      return "🏆";
    case "referral_bonus":
      return "🤝";
    case "admin_credit":
    case "admin_debit":
      return "🛠️";
    case "refund":
      return "↩️";
    default:
      return "•";
  }
}

export function Wallet({ token, balance, user, config, lang, onLanguage, onBalance }: WalletProps) {
  const { t } = useI18n();
  const [entries, setEntries] = useState<LedgerEntryView[] | null>(null);
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const [claimedToday, setClaimedToday] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(null);
  const toastTimer = useRef<number | null>(null);
  const copyTimer = useRef<number | null>(null);

  const showToast = useCallback((text: string, tone: "ok" | "err" = "ok") => {
    setToast({ text, tone });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const loadLedger = useCallback(async () => {
    try {
      const res = await api.ledger(token);
      setEntries(res.entries);
      const today = new Date().toISOString().slice(0, 10);
      setClaimedToday(res.entries.some((e) => e.type === "daily_bonus" && e.createdAt.slice(0, 10) === today));
    } catch {
      setEntries([]);
    }
  }, [token]);

  const loadHistory = useCallback(async () => {
    try {
      const res = await api.history(token);
      setHistory(res.rows);
    } catch {
      setHistory([]);
    }
  }, [token]);

  useEffect(() => {
    void loadLedger();
    void loadHistory();
  }, [loadLedger, loadHistory]);

  const claimBonus = async () => {
    if (claiming || claimedToday) return;
    setClaiming(true);
    try {
      const res = await api.dailyBonus(token);
      onBalance(res.balance);
      setClaimedToday(true);
      haptic("success");
      showToast(`+${formatCoins(res.amount)} ${t("coins")}`);
      void loadLedger();
    } catch (err) {
      if (err instanceof ApiError && err.code === "ALREADY_CLAIMED") {
        setClaimedToday(true);
        showToast(t("claimedToday"), "err");
      } else {
        haptic("error");
        showToast(t("claimFailed"), "err");
      }
    } finally {
      setClaiming(false);
    }
  };

  const inviteLink = useMemo(() => {
    if (!config?.botUsername) return null;
    return `https://t.me/${config.botUsername}?startapp=ref_${user.referralCode}`;
  }, [config?.botUsername, user.referralCode]);

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch {
        // ignore
      }
      document.body.removeChild(ta);
    }
    setCopied(true);
    haptic("success");
    showToast(t("copied"));
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
  };

  const share = () => {
    const text = `${t("invite")}: ${t("appName")} — ${t("tagline")} 🎱`;
    haptic("select");
    const wa = getWebApp();
    if (inviteLink && wa && wa.initData) {
      const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(inviteLink)}&text=${encodeURIComponent(text)}`;
      wa.openTelegramLink(shareUrl);
      return;
    }
    const payload = inviteLink ? `${text}\n${inviteLink}` : `${text}\n${t("referralCode")}: ${user.referralCode}`;
    if (typeof navigator !== "undefined" && navigator.share) {
      void navigator.share({ title: t("appName"), text: payload }).catch(() => undefined);
    } else {
      void copyText(payload);
    }
  };

  const displayName = [user.firstName, user.lastName].filter(Boolean).join(" ");

  return (
    <div className="space-y-4 px-4 pb-6 pt-3">
      {toast && (
        <div
          className={`fixed left-1/2 top-16 z-50 -translate-x-1/2 rounded-full px-4 py-2 text-sm font-semibold shadow-xl ${
            toast.tone === "ok" ? "bg-emerald-500 text-emerald-950" : "bg-rose-500 text-white"
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Balance hero */}
      <section className="animate-rise relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-amber-500/25 via-indigo-600/30 to-violet-700/30 p-5 shadow-xl shadow-black/30">
        <div className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-amber-400/20 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-fuchsia-500 text-base font-black text-white ring-2 ring-white/20">
            {user.firstName.slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="truncate text-base font-bold">{displayName}</p>
            <p className="truncate text-xs text-white/55">{user.username ? `@${user.username}` : t("joinedAs") + " " + user.firstName}</p>
          </div>
        </div>
        <div className="relative mt-5">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-white/55">
            <IconWallet width={14} height={14} /> {t("balance")}
          </p>
          <p className="mt-1 flex items-baseline gap-2">
            <span className="text-5xl font-black tabular-nums tracking-tight text-amber-200">{formatCoins(balance)}</span>
            <span className="text-sm font-semibold text-white/60">{t("coins")}</span>
          </p>
        </div>
      </section>

      {/* Daily bonus */}
      <button
        type="button"
        onClick={() => void claimBonus()}
        disabled={claiming || claimedToday}
        className={`flex w-full items-center gap-3 rounded-3xl border p-4 text-left transition active:scale-[0.99] ${
          claimedToday
            ? "border-white/10 bg-white/[0.03]"
            : "border-amber-300/25 bg-gradient-to-r from-amber-500/20 to-orange-500/10 shadow-lg shadow-amber-950/20"
        }`}
      >
        <div
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
            claimedToday ? "bg-white/[0.06] text-white/40" : "bg-amber-400/20 text-amber-300"
          }`}
        >
          {claimedToday ? <IconCheck width={22} height={22} /> : <IconGift width={22} height={22} />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">{t("dailyBonus")}</p>
          <p className="text-xs text-white/55">{claimedToday ? t("claimedToday") : `${t("dailyBonusReady")} · +${config?.dailyBonus ?? 100}`}</p>
        </div>
        {!claimedToday && <IconCoin width={20} height={20} className="text-amber-300" />}
      </button>

      {/* Invite */}
      <section className="glass space-y-3 rounded-3xl p-4">
        <div className="flex items-center justify-between">
          <p className="text-sm font-bold">{t("invite")}</p>
          {config && config.referralBonus > 0 && (
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
              +{formatCoins(config.referralBonus)} {t("coins")}
            </span>
          )}
        </div>
        <p className="text-xs leading-relaxed text-white/50">{t("inviteHint")}</p>
        <div className="flex items-center justify-between rounded-2xl bg-black/25 px-4 py-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-widest text-white/40">{t("referralCode")}</p>
            <p className="font-mono text-lg font-black tracking-[0.2em] text-amber-200">{user.referralCode}</p>
          </div>
          <button
            type="button"
            onClick={() => void copyText(inviteLink ?? user.referralCode)}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.07] text-white/75 transition active:scale-90"
            aria-label={t("copy")}
          >
            {copied ? <IconCheck width={18} height={18} className="text-emerald-400" /> : <IconCopy width={18} height={18} />}
          </button>
        </div>
        <button
          type="button"
          onClick={share}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-500 to-fuchsia-500 py-3 text-sm font-extrabold text-white shadow-lg shadow-indigo-950/40 transition active:scale-[0.98]"
        >
          <IconShare width={17} height={17} /> {t("share")}
        </button>
      </section>

      {/* History */}
      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 px-1 text-sm font-bold uppercase tracking-wider text-white/60">
          <IconHistory width={15} height={15} /> {t("history")}
        </h2>
        <div className="glass overflow-hidden rounded-3xl">
          {history === null && <div className="h-20 animate-pulse" />}
          {history !== null && history.length === 0 && <p className="px-4 py-6 text-center text-sm text-white/45">{t("noHistory")}</p>}
          {history?.map((h) => (
            <div key={h.gameId} className="flex items-center gap-3 border-b border-white/[0.05] px-4 py-3 last:border-0">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base ${
                  h.won ? "bg-emerald-500/15 text-emerald-300" : "bg-white/[0.05] text-white/50"
                }`}
              >
                {h.won ? "🏆" : "🎱"}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">
                  {roomDisplayName(h.roomName, lang)}{" "}
                  <span className="text-xs font-normal text-white/40">
                    · {h.cardCount} {h.cardCount === 1 ? t("card") : t("cards")}
                  </span>
                </p>
                <p className="text-[11px] text-white/40">
                  {timeAgo(h.playedAt)} · −{formatCoins(h.paidAmount)} {t("coins")}
                </p>
              </div>
              <span
                className={`shrink-0 text-sm font-extrabold tabular-nums ${
                  h.payout > 0 ? "text-emerald-300" : "text-white/35"
                }`}
              >
                {h.payout > 0 ? `+${formatCoins(h.payout)}` : "—"}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Ledger */}
      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 px-1 text-sm font-bold uppercase tracking-wider text-white/60">
          <IconCoin width={15} height={15} /> {t("ledger")}
        </h2>
        <div className="glass overflow-hidden rounded-3xl">
          {entries === null && <div className="h-20 animate-pulse" />}
          {entries !== null && entries.length === 0 && <p className="px-4 py-6 text-center text-sm text-white/45">{t("noLedger")}</p>}
          {entries?.map((e) => (
            <div key={e.id} className="flex items-center gap-3 border-b border-white/[0.05] px-4 py-2.5 last:border-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.05] text-sm">
                {ledgerEmoji(e.type)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{t(ledgerTypeKey(e.type))}</p>
                <p className="text-[11px] text-white/40">{timeAgo(e.createdAt)}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className={`text-sm font-extrabold tabular-nums ${e.amount >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                  {e.amount >= 0 ? "+" : "−"}
                  {formatCoins(Math.abs(e.amount))}
                </p>
                <p className="text-[10px] tabular-nums text-white/35">
                  {t("balance")}: {formatCoins(e.balanceAfter)}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Language */}
      <section className="glass flex items-center justify-between rounded-3xl p-4">
        <p className="text-sm font-bold">{t("language")}</p>
        <div className="flex gap-1.5 rounded-full bg-black/25 p-1">
          {(["en", "am"] as const).map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => {
                onLanguage(code);
                haptic("select");
              }}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                lang === code ? "bg-gradient-to-r from-indigo-500 to-fuchsia-500 text-white" : "text-white/55"
              }`}
            >
              {code === "en" ? "English" : "አማርኛ"}
            </button>
          ))}
        </div>
      </section>

      {user.role === "admin" && (
        <p className="text-center text-[11px] text-white/30">
          Admin · Telegram ID {user.telegramId}
        </p>
      )}
    </div>
  );
}
