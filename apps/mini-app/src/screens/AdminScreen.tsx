import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ApiError,
  type AdminApi,
  type AdminAuditRow,
  type AdminPaymentRequestView,
  type PaymentRequestView,
} from "../lib/api";
import { useGame } from "../store/gameStore";
import { haptic } from "../lib/telegram";
import { formatDateTime, formatNumber } from "../utils/format";
import { IconCheck, IconClose, IconCoin, IconRefresh } from "../components/Icons";

const FILTERS: ReadonlyArray<{ key: PaymentRequestView["status"]; label: string }> = [
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
];

const METHOD_LABELS: Record<PaymentRequestView["method"], string> = {
  telebirr: "Telebirr",
  cbebirr: "CBE Birr",
  manual: "Manual",
};

const AUDIT_LABELS: Record<string, string> = {
  balance_adjust: "Balance adjusted",
  payment_approve: "Payment approved",
  payment_reject: "Payment rejected",
  deposit_info_update: "Deposit info updated",
};

const INPUT_CLASS =
  "w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-xs font-semibold text-white placeholder-white/30 outline-none transition focus:border-amber-300/40";

function errorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message || fallback;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

function timeLabel(iso: string): string {
  const ts = Date.parse(iso);
  return formatDateTime(Number.isFinite(ts) ? ts : 0);
}

function playerName(req: AdminPaymentRequestView): string {
  const full = [req.firstName, req.username ? `@${req.username}` : null].filter(Boolean).join(" ");
  return full || (req.telegramId ? `ID ${req.telegramId}` : "Player");
}

function auditSummary(row: AdminAuditRow): string {
  const label = AUDIT_LABELS[row.action] ?? row.action;
  const payload = (row.payload && typeof row.payload === "object" ? row.payload : {}) as Record<string, unknown>;
  if (row.action === "balance_adjust") {
    const amount = Number(payload.amount);
    if (Number.isFinite(amount)) {
      return `${label} ${payload.walletKind === "play" ? "Play" : "Main"} Wallet ${amount > 0 ? "+" : ""}${formatNumber(amount)}${payload.reason ? ` • ${String(payload.reason)}` : ""}`;
    }
  }
  if (row.action === "payment_approve" || row.action === "payment_reject") {
    const amount = Number(payload.amount);
    const kind = typeof payload.kind === "string" ? payload.kind : "payment";
    const reason = payload.reason ? ` • ${String(payload.reason)}` : "";
    if (Number.isFinite(amount)) return `${label} ${kind} ${formatNumber(amount)}${reason}`;
  }
  return label;
}

function newIdempotencyKey(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch {
    // Older webviews may not expose crypto.randomUUID.
  }
  return `admin-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function AdminScreen({ api }: { api: AdminApi }) {
  const { store } = useGame();
  const [status, setStatus] = useState<PaymentRequestView["status"]>("pending");
  const [requests, setRequests] = useState<AdminPaymentRequestView[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const [adjustTarget, setAdjustTarget] = useState("");
  const [adjustAmount, setAdjustAmount] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [adjustWallet, setAdjustWallet] = useState<"main" | "play">("main");
  const [adjusting, setAdjusting] = useState(false);

  const [audit, setAudit] = useState<AdminAuditRow[]>([]);
  const [auditLoading, setAuditLoading] = useState(true);

  const [tab, setTab] = useState<"payments" | "deposit">("payments");
  const [depositPhone, setDepositPhone] = useState("");
  const [depositName, setDepositName] = useState("");
  const [depositSupport, setDepositSupport] = useState("");
  const [depositUpdatedAt, setDepositUpdatedAt] = useState<string | null>(null);
  const [depositLoading, setDepositLoading] = useState(true);
  const [depositError, setDepositError] = useState("");
  const [depositSaving, setDepositSaving] = useState(false);

  const loadPayments = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setLoadError("");
      try {
        const rows = await api.payments(status);
        setRequests(rows);
      } catch (err) {
        const message = errorText(err, "Could not load payment requests.");
        setLoadError(message);
        if (silent) store.showToast(message, "error");
      } finally {
        setLoading(false);
      }
    },
    [api, status, store],
  );

  const loadAudit = useCallback(async () => {
    setAuditLoading(true);
    try {
      setAudit(await api.audit(15));
    } catch {
      // Activity feed is non-critical; keep the previous list.
    } finally {
      setAuditLoading(false);
    }
  }, [api]);

  const loadDepositInfo = useCallback(
    async (silent = false) => {
      if (!silent) setDepositLoading(true);
      setDepositError("");
      try {
        const info = await api.depositInfo();
        setDepositPhone(info.accountPhone);
        setDepositName(info.accountName);
        setDepositSupport(info.supportUsername);
        setDepositUpdatedAt(info.updatedAt ?? null);
      } catch (err) {
        const message = errorText(err, "Could not load deposit info.");
        setDepositError(message);
        if (silent) store.showToast(message, "error");
      } finally {
        setDepositLoading(false);
      }
    },
    [api, store],
  );

  useEffect(() => {
    void loadPayments();
  }, [loadPayments]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  useEffect(() => {
    void loadDepositInfo();
  }, [loadDepositInfo]);

  const refreshAll = (): void => {
    haptic("light");
    void loadPayments(true);
    void loadAudit();
    void loadDepositInfo(true);
  };

  const submitDepositInfo = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (depositSaving) return;
    const accountPhone = depositPhone.trim();
    const accountName = depositName.trim();
    const supportUsername = depositSupport
      .trim()
      .replace(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\//i, "")
      .replace(/^@+/, "")
      .replace(/\/+$/, "");
    if (!/^[+\d][\d\s-]*$/.test(accountPhone) || accountPhone.replace(/\D/g, "").length < 7) {
      store.showToast("Enter a valid deposit phone number like 09xxxxxxxx.", "error");
      return;
    }
    if (!accountName) {
      store.showToast("Enter the deposit account name.", "error");
      return;
    }
    if (!/^[A-Za-z0-9_]{3,32}$/.test(supportUsername)) {
      store.showToast("Enter a valid Telegram support username (letters, numbers, underscores).", "error");
      return;
    }
    setDepositSaving(true);
    try {
      const saved = await api.updateDepositInfo({ accountPhone, accountName, supportUsername });
      setDepositPhone(saved.accountPhone);
      setDepositName(saved.accountName);
      setDepositSupport(saved.supportUsername);
      setDepositUpdatedAt(saved.updatedAt ?? null);
      setDepositError("");
      haptic("success");
      store.showToast("Deposit info updated. The bot will show these details to players.", "success");
      void loadAudit();
    } catch (err) {
      haptic("error");
      store.showToast(errorText(err, "Could not save deposit info."), "error");
    } finally {
      setDepositSaving(false);
    }
  };

  const approve = async (req: AdminPaymentRequestView): Promise<void> => {
    if (busyId) return;
    setBusyId(req.id);
    try {
      await api.approvePayment(req.id);
      haptic("success");
      store.showToast(
        `Approved ${req.kind} of ${formatNumber(req.amount)} for ${playerName(req)}.`,
        "success",
      );
      setRejectingId(null);
      setRejectReason("");
      void loadPayments(true);
      void loadAudit();
    } catch (err) {
      haptic("error");
      store.showToast(errorText(err, "Could not approve the request."), "error");
    } finally {
      setBusyId(null);
    }
  };

  const reject = async (req: AdminPaymentRequestView): Promise<void> => {
    if (busyId) return;
    setBusyId(req.id);
    try {
      await api.rejectPayment(req.id, rejectReason.trim() || undefined);
      haptic("success");
      store.showToast(`Rejected ${req.kind} of ${formatNumber(req.amount)} for ${playerName(req)}.`, "success");
      setRejectingId(null);
      setRejectReason("");
      void loadPayments(true);
      void loadAudit();
    } catch (err) {
      haptic("error");
      store.showToast(errorText(err, "Could not reject the request."), "error");
    } finally {
      setBusyId(null);
    }
  };

  const submitAdjust = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (adjusting) return;
    const targetTelegramId = Number(adjustTarget.trim());
    const amount = Number(adjustAmount.trim());
    const reason = adjustReason.trim();
    if (!Number.isInteger(targetTelegramId) || targetTelegramId <= 0) {
      store.showToast("Enter a valid numeric Telegram ID.", "error");
      return;
    }
    if (!Number.isInteger(amount) || amount === 0) {
      store.showToast("Amount must be a non-zero whole number (negative to debit).", "error");
      return;
    }
    if (!reason) {
      store.showToast("A reason is required for balance adjustments.", "error");
      return;
    }
    setAdjusting(true);
    try {
      const res = await api.adjust({
        targetTelegramId,
        amount,
        reason,
        idempotencyKey: newIdempotencyKey(),
        walletKind: adjustWallet,
      });
      haptic("success");
      store.showToast(
        `Balance updated for ID ${targetTelegramId}: ${formatNumber(res.balance)} ETB total (Play ${formatNumber(res.playBalance ?? 0)} · Main ${formatNumber(res.mainBalance ?? res.balance)}).`,
        "success",
      );
      setAdjustAmount("");
      setAdjustReason("");
      setAdjustWallet("main");
      void store.refreshWallet({ silent: true });
      void loadAudit();
    } catch (err) {
      haptic("error");
      store.showToast(errorText(err, "Could not adjust the balance."), "error");
    } finally {
      setAdjusting(false);
    }
  };

  return (
    <div className="animate-rise px-4 pb-28 pt-4">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-black tracking-tight text-white">Admin</h1>
          <p className="mt-0.5 text-xs text-white/45">Payments, balances &amp; audit log</p>
        </div>
        <button
          type="button"
          onClick={refreshAll}
          aria-label="Refresh admin data"
          className="flex items-center gap-1 rounded-full glass px-3 py-2 text-[11px] font-extrabold text-amber-200 transition active:scale-95"
        >
          <IconRefresh width={13} height={13} className={loading || auditLoading || depositLoading ? "animate-spin" : ""} />
          Refresh
        </button>
      </header>

      <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-2xl glass p-1" role="tablist" aria-label="Admin sections">
        {(
          [
            { key: "payments", label: "Payments" },
            { key: "deposit", label: "Edit Deposit Info" },
          ] as const
        ).map((item) => {
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                haptic("select");
                setTab(item.key);
              }}
              className={`rounded-xl py-2 text-[11px] font-extrabold transition active:scale-95 ${
                active ? "bg-gradient-to-r from-amber-300 to-orange-400 text-[#2a1600]" : "text-white/50"
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === "payments" ? (
        <>
      {/* Payment requests */}
      <section className="mt-4">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-white/55">Payment Requests</h2>
          {requests.length > 0 && (
            <span className="rounded-full bg-amber-300/10 px-2 py-0.5 text-[10px] font-black text-amber-200 ring-1 ring-amber-300/25">
              {requests.length}
            </span>
          )}
        </div>

        <div className="mt-2 grid grid-cols-3 gap-1.5 rounded-2xl glass p-1">
          {FILTERS.map((filter) => {
            const active = status === filter.key;
            return (
              <button
                key={filter.key}
                type="button"
                onClick={() => {
                  haptic("select");
                  setStatus(filter.key);
                  setRejectingId(null);
                  setRejectReason("");
                }}
                className={`rounded-xl py-2 text-[11px] font-extrabold transition active:scale-95 ${
                  active ? "bg-gradient-to-r from-amber-300 to-orange-400 text-[#2a1600]" : "text-white/50"
                }`}
              >
                {filter.label}
              </button>
            );
          })}
        </div>

        {loading && requests.length === 0 ? (
          <p className="mt-2 rounded-2xl glass px-4 py-6 text-center text-xs font-medium text-white/40">
            Loading payment requests…
          </p>
        ) : loadError && requests.length === 0 ? (
          <p className="mt-2 rounded-2xl border border-rose-300/25 bg-rose-500/10 px-4 py-4 text-center text-xs font-bold text-rose-200">
            {loadError}
          </p>
        ) : requests.length === 0 ? (
          <p className="mt-2 rounded-2xl glass px-4 py-6 text-center text-xs font-medium text-white/40">
            {status === "pending" ? "No pending requests." : `No ${status} requests.`}
          </p>
        ) : (
          <ul className="mt-2 space-y-2">
            {requests.map((req) => {
              const isPending = req.status === "pending";
              const busy = busyId === req.id;
              const rejecting = rejectingId === req.id;
              return (
                <li key={req.id} className="rounded-3xl glass p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-xs font-extrabold text-white">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wide ring-1 ${
                            req.kind === "deposit"
                              ? "bg-emerald-400/15 text-emerald-300 ring-emerald-300/25"
                              : "bg-cyan-400/10 text-cyan-200 ring-cyan-300/25"
                          }`}
                        >
                          {req.kind}
                        </span>
                        <span className="text-white/70">{METHOD_LABELS[req.method]}</span>
                      </p>
                      <p className="mt-1.5 truncate text-xs font-bold text-white/90">{playerName(req)}</p>
                      <p className="mt-0.5 truncate text-[10px] font-medium text-white/45">
                        {req.phone}
                        {req.telegramId ? ` • TG ${req.telegramId}` : ""}
                      </p>
                      <p className="mt-0.5 truncate text-[10px] font-medium text-white/35">
                        {timeLabel(req.createdAt)}
                        {req.reference ? ` • Ref ${req.reference}` : ""}
                      </p>
                      {req.note && <p className="mt-1 text-[10px] font-medium text-rose-200/80">Note: {req.note}</p>}
                    </div>
                    <p
                      className={`shrink-0 text-base font-black tabular-nums ${
                        req.kind === "deposit" ? "text-emerald-300" : "text-cyan-200"
                      }`}
                    >
                      {formatNumber(req.amount)}
                      <span className="block text-right text-[9px] font-bold uppercase tracking-wide text-white/35">
                        {req.kind === "deposit" ? "ETB in" : "ETB out"}
                      </span>
                    </p>
                  </div>

                  {isPending && !rejecting && (
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={Boolean(busyId)}
                        onClick={() => void approve(req)}
                        className="flex items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-400 py-2.5 text-xs font-extrabold text-white shadow-lg shadow-emerald-900/30 transition active:scale-[0.98] disabled:opacity-50"
                      >
                        <IconCheck width={14} height={14} />
                        {busy ? "Approving…" : "Approve"}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyId)}
                        onClick={() => {
                          haptic("light");
                          setRejectingId(req.id);
                          setRejectReason("");
                        }}
                        className="flex items-center justify-center gap-1.5 rounded-2xl border border-rose-300/25 bg-rose-500/10 py-2.5 text-xs font-extrabold text-rose-200 transition active:scale-[0.98] disabled:opacity-50"
                      >
                        <IconClose width={14} height={14} />
                        Reject
                      </button>
                    </div>
                  )}

                  {isPending && rejecting && (
                    <div className="mt-3 space-y-2">
                      <input
                        value={rejectReason}
                        onChange={(event) => setRejectReason(event.target.value)}
                        maxLength={300}
                        placeholder="Reason (optional)"
                        className={INPUT_CLASS}
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={Boolean(busyId)}
                          onClick={() => void reject(req)}
                          className="rounded-2xl bg-gradient-to-r from-rose-500 to-red-500 py-2.5 text-xs font-extrabold text-white transition active:scale-[0.98] disabled:opacity-50"
                        >
                          {busy ? "Rejecting…" : "Confirm reject"}
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busyId)}
                          onClick={() => {
                            setRejectingId(null);
                            setRejectReason("");
                          }}
                          className="rounded-2xl glass py-2.5 text-xs font-extrabold text-white/60 transition active:scale-[0.98] disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Balance adjustment */}
      <section className="mt-5">
        <h2 className="px-1 text-xs font-extrabold uppercase tracking-wider text-white/55">Adjust Balance</h2>
        <form onSubmit={(event) => void submitAdjust(event)} className="mt-2 space-y-2 rounded-3xl glass p-3.5">
          <div className="flex items-center gap-2 text-[10px] font-bold text-amber-200/75">
            <IconCoin width={14} height={14} />
            Manual credit / debit (audited)
          </div>
          <input
            value={adjustTarget}
            onChange={(event) => setAdjustTarget(event.target.value.replace(/[^\d]/g, ""))}
            inputMode="numeric"
            placeholder="Player Telegram ID (numbers)"
            className={INPUT_CLASS}
          />
          <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-white/[0.04] p-1">
            {(
              [
                { key: "main", label: "Main Wallet (withdrawable)" },
                { key: "play", label: "Play Wallet" },
              ] as const
            ).map((option) => {
              const active = adjustWallet === option.key;
              return (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => {
                    haptic("select");
                    setAdjustWallet(option.key);
                  }}
                  className={`rounded-xl py-2 text-[10px] font-extrabold transition active:scale-95 ${
                    active ? "bg-gradient-to-r from-amber-300 to-orange-400 text-[#2a1600]" : "text-white/50"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          <input
            value={adjustAmount}
            onChange={(event) => setAdjustAmount(event.target.value.replace(/[^\d-]/g, ""))}
            inputMode="text"
            placeholder="Amount (e.g. 500 credit, -200 debit)"
            className={INPUT_CLASS}
          />
          <input
            value={adjustReason}
            onChange={(event) => setAdjustReason(event.target.value)}
            maxLength={300}
            placeholder="Reason (required)"
            className={INPUT_CLASS}
          />
          <button
            type="submit"
            disabled={adjusting}
            className="w-full rounded-2xl bg-gradient-to-r from-amber-300 to-orange-400 py-3 text-xs font-extrabold text-[#2a1600] shadow-lg shadow-orange-900/30 transition active:scale-[0.98] disabled:opacity-50"
          >
            {adjusting ? "Applying…" : "Apply adjustment"}
          </button>
        </form>
      </section>

      {/* Audit log */}
      <section className="mt-5">
        <h2 className="px-1 text-xs font-extrabold uppercase tracking-wider text-white/55">Recent Activity</h2>
        {auditLoading && audit.length === 0 ? (
          <p className="mt-2 rounded-2xl glass px-4 py-5 text-center text-xs font-medium text-white/40">
            Loading activity…
          </p>
        ) : audit.length === 0 ? (
          <p className="mt-2 rounded-2xl glass px-4 py-5 text-center text-xs font-medium text-white/40">
            No admin activity yet.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {audit.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3 rounded-2xl glass px-3 py-2.5">
                <p className="min-w-0 truncate text-[11px] font-bold text-white/85">{auditSummary(row)}</p>
                <span className="shrink-0 text-[10px] font-medium text-white/40">{timeLabel(row.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="mt-4 text-center text-[10px] leading-relaxed text-white/30">
        Admin tools are visible only to accounts listed in ADMIN_TELEGRAM_IDS. All actions are logged.
      </p>
        </>
      ) : (
        <section className="mt-4">
          <h2 className="px-1 text-xs font-extrabold uppercase tracking-wider text-white/55">Edit Deposit Info</h2>
          {depositLoading ? (
            <p className="mt-2 rounded-2xl glass px-4 py-6 text-center text-xs font-medium text-white/40">
              Loading deposit info…
            </p>
          ) : depositError ? (
            <div className="mt-2 space-y-2">
              <p className="rounded-2xl border border-rose-300/25 bg-rose-500/10 px-4 py-4 text-center text-xs font-bold text-rose-200">
                {depositError}
              </p>
              <button
                type="button"
                onClick={() => void loadDepositInfo()}
                className="w-full rounded-2xl glass py-2.5 text-xs font-extrabold text-white/70 transition active:scale-[0.98]"
              >
                Try again
              </button>
            </div>
          ) : (
            <form onSubmit={(event) => void submitDepositInfo(event)} className="mt-2 space-y-2 rounded-3xl glass p-3.5">
              <p className="text-[10px] font-bold leading-relaxed text-amber-200/75">
                Shown by the bot after a player chooses Telebirr for a deposit.
              </p>
              <label className="block space-y-1">
                <span className="px-1 text-[10px] font-extrabold uppercase tracking-wide text-white/45">
                  Deposit account phone
                </span>
                <input
                  value={depositPhone}
                  onChange={(event) => setDepositPhone(event.target.value)}
                  maxLength={40}
                  inputMode="tel"
                  placeholder="09xxxxxxxx"
                  className={INPUT_CLASS}
                />
              </label>
              <label className="block space-y-1">
                <span className="px-1 text-[10px] font-extrabold uppercase tracking-wide text-white/45">
                  Deposit account name
                </span>
                <input
                  value={depositName}
                  onChange={(event) => setDepositName(event.target.value)}
                  maxLength={80}
                  placeholder="Account holder name"
                  className={INPUT_CLASS}
                />
              </label>
              <label className="block space-y-1">
                <span className="px-1 text-[10px] font-extrabold uppercase tracking-wide text-white/45">
                  Support username
                </span>
                <input
                  value={depositSupport}
                  onChange={(event) => setDepositSupport(event.target.value)}
                  maxLength={80}
                  autoCapitalize="none"
                  autoCorrect="off"
                  placeholder="MARIAM_6921"
                  className={INPUT_CLASS}
                />
              </label>
              <p className="px-1 text-[10px] leading-relaxed text-white/35">
                Telegram username only (without @ or link). Players will see it as the contact for payment problems.
              </p>
              {depositUpdatedAt && (
                <p className="px-1 text-[10px] font-medium text-white/35">
                  Last updated: {timeLabel(depositUpdatedAt)}
                </p>
              )}
              <button
                type="submit"
                disabled={depositSaving}
                className="w-full rounded-2xl bg-gradient-to-r from-amber-300 to-orange-400 py-3 text-xs font-extrabold text-[#2a1600] shadow-lg shadow-orange-900/30 transition active:scale-[0.98] disabled:opacity-50"
              >
                {depositSaving ? "Saving…" : "Save deposit info"}
              </button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
