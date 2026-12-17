import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MeResponse, PublicConfig } from "@bingo/shared";
import { api, ApiError, type LoginResponse } from "./lib/api";
import { getTranslator, I18nContext, type Language } from "./lib/i18n";
import { disposeSocket, getSocket, type BingoClientSocket } from "./lib/socket";
import { getWebApp, hasTelegramInitData, haptic, initTelegramUi, setTelegramBackButton } from "./lib/telegram";
import { formatCoins } from "./lib/format";
import { IconCoin, IconHome, IconTrophy, IconWallet } from "./components/Icons";
import { Lobby } from "./screens/Lobby";
import { Ranking } from "./screens/Ranking";
import { Wallet } from "./screens/Wallet";
import { RoomScreen } from "./screens/Room";

type View = { name: "lobby" } | { name: "ranking" } | { name: "wallet" } | { name: "room"; roomId: string };

interface Session {
  token: string;
  user: MeResponse["user"];
  balance: number;
}

function readStoredLanguage(): Language | null {
  const v = localStorage.getItem("bingo_lang");
  return v === "en" || v === "am" ? v : null;
}

export default function App() {
  const [phase, setPhase] = useState<"loading" | "error" | "ready">("loading");
  const [bootError, setBootError] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [socket, setSocket] = useState<BingoClientSocket | null>(null);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [view, setView] = useState<View>({ name: "lobby" });
  const [lang, setLang] = useState<Language>(() => readStoredLanguage() ?? "en");
  const bootIdRef = useRef(0);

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

      const savedLang = readStoredLanguage();
      if (savedLang) setLang(savedLang);
      else if (res.user.language === "am") setLang("am");

      disposeSocket();
      const s = getSocket(res.token);
      setSession({ token: res.token, user: res.user, balance: res.balance });
      setSocket(s);
      setView({ name: "lobby" });
      setPhase("ready");
      void api
        .config()
        .then(setConfig)
        .catch(() => undefined);
    } catch (err) {
      if (bootId !== bootIdRef.current) return;
      setBootError(err instanceof ApiError ? err.message : "Something went wrong");
      setPhase("error");
    }
  }, []);

  useEffect(() => {
    void boot();
    return () => {
      bootIdRef.current++;
      disposeSocket();
    };
  }, [boot]);

  // Live balance updates pushed by the game engine.
  useEffect(() => {
    if (!socket) return;
    const onWallet = (p: { balance: number }) => {
      setSession((prev) => (prev ? { ...prev, balance: p.balance } : prev));
    };
    socket.on("wallet:update", onWallet);
    return () => {
      socket.off("wallet:update", onWallet);
    };
  }, [socket]);

  // Telegram native back button inside a room.
  useEffect(() => {
    if (view.name !== "room") return;
    return setTelegramBackButton(true, () => setView({ name: "lobby" }));
  }, [view.name]);

  const t = useMemo(() => getTranslator(lang), [lang]);
  const i18nValue = useMemo(() => ({ lang, t }), [lang, t]);

  const setBalance = useCallback((balance: number) => {
    setSession((prev) => (prev ? { ...prev, balance } : prev));
  }, []);

  const setLanguage = useCallback((next: Language) => {
    setLang(next);
    localStorage.setItem("bingo_lang", next);
  }, []);

  const openRoom = useCallback((roomId: string) => setView({ name: "room", roomId }), []);
  const backToLobby = useCallback(() => setView({ name: "lobby" }), []);

  return (
    <I18nContext.Provider value={i18nValue}>
      {phase === "loading" && (
        <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
          <div className="flex gap-1.5">
            {["B", "I", "N", "G", "O"].map((letter, i) => (
              <span
                key={letter}
                className="animate-pop flex h-11 w-11 items-center justify-center rounded-full text-lg font-black text-white shadow-lg ring-2 ring-white/20"
                style={{
                  animationDelay: `${i * 70}ms`,
                  background:
                    ["#f43f5e", "#f97316", "#10b981", "#3b82f6", "#8b5cf6"][i],
                }}
              >
                {letter}
              </span>
            ))}
          </div>
          <p className="text-sm font-medium text-white/50">{t("loading")}</p>
        </div>
      )}

      {phase === "error" && (
        <div className="flex min-h-screen items-center justify-center px-6">
          <div className="glass w-full max-w-sm rounded-3xl p-6 text-center">
            <p className="text-4xl">🎱</p>
            <h1 className="mt-2 text-lg font-extrabold">{t("connectFailed")}</h1>
            <p className="mt-1 break-words text-sm text-white/55">{bootError}</p>
            <button
              type="button"
              onClick={() => void boot()}
              className="mt-4 w-full rounded-2xl bg-gradient-to-r from-indigo-500 to-fuchsia-500 py-3 text-sm font-extrabold text-white active:scale-[0.98]"
            >
              {t("retry")}
            </button>
          </div>
        </div>
      )}

      {phase === "ready" && session && socket && (
        <div className="mx-auto flex min-h-screen w-full max-w-md flex-col">
          {view.name !== "room" && (
            <header className="sticky top-0 z-30 flex items-center justify-between gap-0 border-b border-white/[0.06] bg-night-950/80 px-4 py-3 backdrop-blur-xl">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-fuchsia-500 text-sm font-black text-white shadow-lg shadow-indigo-950/40">
                  B
                </div>
                <span className="bg-gradient-to-r from-amber-200 via-amber-300 to-orange-400 bg-clip-text text-lg font-black tracking-tight text-transparent">
                  BINGO
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setLanguage(lang === "en" ? "am" : "en");
                    haptic("select");
                  }}
                  className="rounded-full bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-bold text-white/70 ring-1 ring-white/10 transition active:scale-95"
                  aria-label={t("language")}
                >
                  {lang === "en" ? "EN" : "አማ"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    haptic("select");
                    setView({ name: "wallet" });
                  }}
                  className="flex items-center gap-1.5 rounded-full bg-amber-400/10 px-3 py-1.5 text-sm font-extrabold tabular-nums text-amber-300 ring-1 ring-amber-300/25 transition active:scale-95"
                >
                  <IconCoin width={15} height={15} />
                  {formatCoins(session.balance)}
                </button>
              </div>
            </header>
          )}

          <main className={`flex-1 ${view.name === "room" ? "" : "pb-24"}`}>
            {view.name === "lobby" && (
              <Lobby
                token={session.token}
                user={session.user}
                socket={socket}
                onOpenRoom={openRoom}
                onBalance={setBalance}
              />
            )}
            {view.name === "ranking" && <Ranking user={session.user} />}
            {view.name === "wallet" && (
              <Wallet
                token={session.token}
                balance={session.balance}
                user={session.user}
                config={config}
                lang={lang}
                onLanguage={setLanguage}
                onBalance={setBalance}
              />
            )}
            {view.name === "room" && (
              <RoomScreen
                token={session.token}
                user={session.user}
                balance={session.balance}
                socket={socket}
                roomId={view.roomId}
                onBack={backToLobby}
                onBalance={setBalance}
              />
            )}
          </main>

          {view.name !== "room" && (
            <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.07] bg-night-950/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl">
              <div className="mx-auto grid max-w-md grid-cols-3">
                {(
                  [
                    { key: "lobby", target: { name: "lobby" } as View, label: t("lobby"), Icon: IconHome },
                    { key: "ranking", target: { name: "ranking" } as View, label: t("ranking"), Icon: IconTrophy },
                    { key: "wallet", target: { name: "wallet" } as View, label: t("wallet"), Icon: IconWallet },
                  ] as const
                ).map(({ key, target, label, Icon }) => {
                  const active = view.name === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        haptic("select");
                        setView(target);
                      }}
                      className={`flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-bold transition ${
                        active ? "text-amber-300" : "text-white/40"
                      }`}
                    >
                      <span className={`rounded-xl px-4 py-1 transition ${active ? "bg-amber-400/10" : ""}`}>
                        <Icon width={21} height={21} />
                      </span>
                      {label}
                    </button>
                  );
                })}
              </div>
            </nav>
          )}
        </div>
      )}
    </I18nContext.Provider>
  );
}
