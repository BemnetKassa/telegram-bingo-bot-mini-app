import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MeResponse } from "@bingo/shared";
import { api, ApiError, createAdminApi, createHttpAccount, type AdminApi, type LoginResponse } from "./lib/api";
import { getWebApp, hasTelegramInitData, initTelegramUi } from "./lib/telegram";
import { primeAudio } from "./utils/announcer";
import { SocketGameService } from "./services/socketGameService";
import { GameProvider, useGame, type ProfileInfo, type ToastTone } from "./store/gameStore";
import { HomeScreen } from "./screens/HomeScreen";
import { CartelaScreen } from "./screens/CartelaScreen";
import { LiveGameScreen } from "./screens/LiveGameScreen";
import { HistoryScreen } from "./screens/HistoryScreen";
import { WalletScreen } from "./screens/WalletScreen";
import { ProfileScreen } from "./screens/ProfileScreen";
import { AdminScreen } from "./screens/AdminScreen";
import { PhoneRegistrationScreen } from "./screens/PhoneRegistrationScreen";
import { BottomNav } from "./components/BottomNav";
import { RulesModal } from "./components/RulesModal";
import { IconHelp } from "./components/Icons";

interface Session {
  token: string;
  profile: ProfileInfo;
  balance: number;
  playBalance: number;
  mainBalance: number;
}

function profileFromUser(user: MeResponse["user"], demo = false): ProfileInfo {
  return {
    id: user.id,
    telegramId: user.telegramId,
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    photoUrl: getWebApp()?.initDataUnsafe?.user?.photo_url ?? null,
    phone: user.phone ?? null,
    demo,
    isAdmin: user.role === "admin",
  };
}

const TOAST_STYLES: Record<ToastTone, string> = {
  info: "border-cyan-300/30 bg-[#10203c]/92 text-cyan-50",
  success: "border-emerald-300/35 bg-[#072b22]/92 text-emerald-100",
  error: "border-rose-300/35 bg-[#3b0d1b]/92 text-rose-100",
};

function ToastView() {
  const { state, store } = useGame();
  const toast = state.toast;
  if (!toast) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4">
      <button
        key={toast.id}
        type="button"
        onClick={store.dismissToast}
        role="status"
        className={`animate-rise pointer-events-auto w-full max-w-sm rounded-2xl border px-4 py-2.5 text-center text-xs font-bold shadow-2xl backdrop-blur-xl ${TOAST_STYLES[toast.tone]}`}
      >
        {toast.text}
      </button>
    </div>
  );
}

function Shell({ adminApi }: { adminApi: AdminApi }) {
  const { state } = useGame();
  const live = state.tab === "game" && state.view === "live";

  return (
    <div
      className="app-bg relative mx-auto flex min-h-dvh w-full max-w-md flex-col"
      style={{ minHeight: "var(--tg-viewport-stable-height, 100dvh)" }}
    >
      <main className="flex-1">
        {state.tab === "game" && state.view === "lobby" && <HomeScreen />}
        {state.tab === "game" && state.view === "cartela" && <CartelaScreen />}
        {state.tab === "game" && state.view === "live" && <LiveGameScreen />}
        {state.tab === "history" && <HistoryScreen />}
        {state.tab === "wallet" && <WalletScreen />}
        {state.tab === "profile" && <ProfileScreen />}
        {state.tab === "admin" && state.profile.isAdmin && <AdminScreen api={adminApi} />}
      </main>
      {!live && <BottomNav />}
      <RulesModal />
      <ToastView />
    </div>
  );
}

function Splash() {
  const letters = ["B", "I", "N", "G", "O"];
  const colors = ["#3b82f6", "#6366f1", "#a855f7", "#22c55e", "#f97316"];

  return (
    <div className="app-bg flex min-h-dvh flex-col items-center justify-center gap-5 px-6 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white shadow-[0_0_35px_rgba(255,255,255,0.3)] ring-4 ring-amber-300/50">
        <span className="bg-gradient-to-br from-[#7c3aed] to-[#4c1d95] bg-clip-text text-4xl font-black text-transparent">
          B
        </span>
      </div>
      <div>
        <h1 className="gold-text text-3xl font-black tracking-tight">JAH BINGO</h1>
        <div className="mt-3 flex justify-center gap-1.5">
          {letters.map((letter, index) => (
            <span
              key={letter}
              className="animate-pop flex h-8 w-8 items-center justify-center rounded-full text-sm font-black text-white shadow-lg ring-2 ring-white/20"
              style={{ background: colors[index], animationDelay: `${index * 80}ms` }}
            >
              {letter}
            </span>
          ))}
        </div>
      </div>
      <p className="text-xs font-semibold tracking-wide text-white/45">Loading your table…</p>
    </div>
  );
}

export default function App() {
  const [phase, setPhase] = useState<"loading" | "error" | "ready">("loading");
  const [bootError, setBootError] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const bootIdRef = useRef(0);

  // Unlock audio on the first tap/click/key so mobile WebViews and desktop
  // browsers can play English ball calls that arrive later over the socket.
  useEffect(() => {
    const unlock = () => primeAudio();
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("touchstart", unlock, true);
    window.addEventListener("keydown", unlock, true);
    window.addEventListener("click", unlock, true);
    return () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("touchstart", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      window.removeEventListener("click", unlock, true);
    };
  }, []);

  // Telegram WebApp: expand, safe-area/viewport height and header colors.
  useEffect(() => {
    initTelegramUi();
    const wa = getWebApp();
    const applyViewport = () => {
      const height = wa?.viewportStableHeight || wa?.viewportHeight || window.innerHeight;
      if (height > 0) {
        document.documentElement.style.setProperty("--tg-viewport-stable-height", `${height}px`);
      }
    };
    applyViewport();
    const timer = window.setTimeout(applyViewport, 300);
    window.addEventListener("resize", applyViewport);
    wa?.onEvent?.("viewportChanged", applyViewport);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", applyViewport);
      wa?.offEvent?.("viewportChanged", applyViewport);
    };
  }, []);

  const boot = useCallback(async () => {
    const bootId = ++bootIdRef.current;
    setPhase("loading");
    setBootError("");
    initTelegramUi();
    try {
      let res: LoginResponse;
      if (hasTelegramInitData()) {
        const wa = getWebApp()!;
        const url = new URL(window.location.href);
        const startParam =
          wa.initDataUnsafe?.start_param ||
          url.searchParams.get("startapp") ||
          url.searchParams.get("tgWebAppStartParam") ||
          undefined;
        res = await api.loginWithTelegram(wa.initData, startParam);
      } else {
        // Browser dev mode: pick a stable guest identity (or ?dev=123&name=...).
        const params = new URLSearchParams(window.location.search);
        const qId = Number(params.get("dev"));
        const stored = Number(localStorage.getItem("bingo_dev_id") ?? "0");
        let devId: number;
        if (Number.isFinite(qId) && qId > 0) {
          devId = Math.floor(qId);
          localStorage.setItem("bingo_dev_id", String(devId));
        } else if (stored > 0) {
          devId = stored;
        } else {
          devId = Math.floor(Math.random() * 89999) + 10000;
          localStorage.setItem("bingo_dev_id", String(devId));
        }
        const nameParam = params.get("name") || localStorage.getItem("bingo_dev_name") || `Guest${devId}`;
        if (params.get("name")) localStorage.setItem("bingo_dev_name", params.get("name")!);
        res = await api.loginDev(devId, nameParam);
      }
      if (bootId !== bootIdRef.current) return;
      setSession({
        token: res.token,
        profile: profileFromUser(res.user),
        balance: res.balance,
        playBalance: res.playBalance ?? 0,
        mainBalance: res.mainBalance ?? res.balance,
      });
      setPhase("ready");
    } catch (err) {
      if (bootId !== bootIdRef.current) return;
      setBootError(err instanceof ApiError ? err.message : "Could not connect to the game server.");
      setPhase("error");
    }
  }, []);

  useEffect(() => {
    void boot();
    return () => {
      bootIdRef.current += 1;
    };
  }, [boot]);

  // One real-time service + account client per authenticated session. The
  // provider disposes the socket when the session's UI unmounts.
  const live = useMemo(() => {
    if (!session || !session.profile.phone) return null;
    return {
      service: new SocketGameService({ token: session.token }),
      account: createHttpAccount(session.token),
      admin: createAdminApi(session.token),
    };
  }, [session]);

  return (
    <>
      {phase === "loading" && <Splash />}

      {phase === "error" && (
        <div className="app-bg flex min-h-dvh items-center justify-center px-5">
          <div className="w-full max-w-sm rounded-3xl glass-gold p-6 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-300/10 text-amber-300 ring-1 ring-amber-300/25">
              <IconHelp width={24} height={24} />
            </div>
            <h1 className="mt-3 text-lg font-black text-white">Connection problem</h1>
            <p className="mt-1 break-words text-xs leading-relaxed text-white/55">{bootError}</p>
            <button
              type="button"
              onClick={() => void boot()}
              className="mt-4 w-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 py-3 text-sm font-extrabold text-white shadow-lg shadow-emerald-900/40 transition active:scale-[0.98]"
            >
              Try again
            </button>
          </div>
        </div>
      )}

      {phase === "ready" && session && !session.profile.phone && (
        <PhoneRegistrationScreen
          token={session.token}
          firstName={session.profile.firstName}
          onRegistered={(phone) =>
            setSession((prev) =>
              prev ? { ...prev, profile: { ...prev.profile, phone } } : prev,
            )
          }
        />
      )}

      {phase === "ready" && session && session.profile.phone && live && (
        <GameProvider
          profile={session.profile}
          balance={session.balance}
          playBalance={session.playBalance}
          mainBalance={session.mainBalance}
          service={live.service}
          account={live.account}
        >
          <Shell adminApi={live.admin} />
        </GameProvider>
      )}
    </>
  );
}
