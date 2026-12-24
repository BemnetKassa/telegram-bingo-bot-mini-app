import { useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import { IconPhone, IconShield } from "../components/Icons";

/**
 * Blocking first-time onboarding: new players must add an Ethiopian phone
 * number before they can enter the lobby, deposit or withdraw.
 */
export function PhoneRegistrationScreen(props: {
  token: string;
  firstName: string;
  onRegistered: (phone: string) => void;
}) {
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const trimmed = phone.trim();
    if (!trimmed) {
      setError("Enter your phone number to continue.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await api.registerPhone(props.token, trimmed);
      props.onRegistered(res.phone);
    } catch (err) {
      if (err instanceof ApiError && err.code === "ALREADY_REGISTERED") {
        // Account was already registered elsewhere (e.g. in the Telegram bot).
        try {
          const me = await api.me(props.token);
          if (me.user.phone) {
            props.onRegistered(me.user.phone);
            return;
          }
        } catch {
          // Fall through to the original error below.
        }
      }
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not register your phone number. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="app-bg relative mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-4 py-8"
      style={{ minHeight: "var(--tg-viewport-stable-height, 100dvh)" }}
    >
      <div className="pointer-events-none absolute inset-x-10 top-10 h-40 rounded-full bg-amber-300/10 blur-3xl" />
      <div className="animate-rise w-full max-w-sm">
        <div className="text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-white shadow-[0_0_35px_rgba(255,255,255,0.3)] ring-4 ring-amber-300/50">
            <span className="bg-gradient-to-br from-[#7c3aed] to-[#4c1d95] bg-clip-text text-4xl font-black text-transparent">
              B
            </span>
          </div>
          <h1 className="gold-text mt-3 text-2xl font-black tracking-tight">JAH BINGO</h1>
          <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.2em] text-white/40">
            First-time registration
          </p>
        </div>

        <form onSubmit={submit} className="mt-5 rounded-3xl glass-gold p-4">
          <div className="flex items-start gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-300/10 text-amber-300 ring-1 ring-amber-300/20">
              <IconPhone width={18} height={18} />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-black leading-tight text-white">
                Register your phone number
              </h2>
              <p className="mt-1 text-[11px] leading-relaxed text-white/55">
                Welcome{props.firstName ? `, ${props.firstName}` : ""}! Enter your Ethiopian
                phone number to activate your JAH BINGO account. You&apos;ll use it for Telebirr
                deposits and withdrawals.
              </p>
            </div>
          </div>

          <label
            htmlFor="registration-phone"
            className="mt-4 block text-[10px] font-extrabold uppercase tracking-widest text-amber-200/75"
          >
            Phone number
          </label>
          <div className="mt-1.5 flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.06] px-3 focus-within:border-amber-300/60 focus-within:ring-2 focus-within:ring-amber-300/20">
            <IconPhone width={16} height={16} className="shrink-0 text-white/40" />
            <input
              id="registration-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="0912345678"
              value={phone}
              onChange={(event) => {
                setPhone(event.target.value);
                if (error) setError("");
              }}
              disabled={busy}
              autoFocus
              className="h-12 min-w-0 flex-1 bg-transparent text-sm font-extrabold tracking-wide text-white outline-none placeholder:text-white/25"
            />
          </div>
          <p className="mt-1.5 text-[10px] font-medium text-white/40">
            For example 0912345678 or +251912345678.
          </p>

          {error && (
            <p
              role="alert"
              className="mt-2 rounded-xl border border-rose-300/30 bg-rose-500/10 px-3 py-2 text-[11px] font-bold text-rose-200"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500 text-sm font-black text-white shadow-lg shadow-emerald-900/40 ring-1 ring-white/20 transition active:scale-[0.98] disabled:opacity-60"
          >
            {busy ? "Registering..." : "Register & Continue"}
          </button>

          <div className="mt-3 flex items-start justify-center gap-1.5 text-center">
            <IconShield width={12} height={12} className="mt-0.5 shrink-0 text-emerald-300/70" />
            <p className="text-[10px] leading-relaxed text-white/35">
              Already registered in the bot? Enter the same phone number to continue.
            </p>
          </div>
        </form>
      </div>
    </div>
  );
}
