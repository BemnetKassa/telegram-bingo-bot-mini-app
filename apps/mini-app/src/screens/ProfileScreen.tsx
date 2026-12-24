import type { ReactNode } from "react";
import { useGame } from "../store/gameStore";
import { formatEtb } from "../utils/format";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { IconLanguage, IconSparkles, IconVolume, IconVolumeOff } from "../components/Icons";

function MiniStat(props: { label: string; value: string; accent: string }) {
  const { label, value, accent } = props;
  return (
    <div className="rounded-2xl glass px-2 py-2.5 text-center">
      <p className={`text-base font-black leading-none tabular-nums ${accent}`}>{value}</p>
      <p className="mt-1 text-[9px] font-bold uppercase tracking-wider text-white/45">{label}</p>
    </div>
  );
}

function SettingRow(props: { icon: ReactNode; title: string; subtitle: string; control: ReactNode }) {
  const { icon, title, subtitle, control } = props;
  return (
    <div className="flex items-center justify-between gap-3 px-2.5 py-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-300/10 text-amber-300 ring-1 ring-amber-300/20">
          {icon}
        </span>
        <div className="min-w-0">
          <p className="truncate text-xs font-extrabold text-white">{title}</p>
          <p className="truncate text-[10px] font-medium text-white/45">{subtitle}</p>
        </div>
      </div>
      {control}
    </div>
  );
}

export function ProfileScreen() {
  const { state, store } = useGame();
  const profile = state.profile;
  const finished = state.history.filter((entry) => entry.status !== "playing");
  const wins = finished.filter((entry) => entry.status === "won").length;
  const totalWon = finished.reduce((sum, entry) => sum + entry.prize, 0);
  const initial = (profile.firstName || "4").charAt(0).toUpperCase();
  const fullName = [profile.firstName, profile.lastName].filter(Boolean).join(" ");

  return (
    <div className="animate-rise px-4 pb-28 pt-4">
      <header>
        <h1 className="text-xl font-black tracking-tight text-white">Profile</h1>
        <p className="mt-0.5 text-xs text-white/45">Your JAH BINGO player card</p>
      </header>

      <section className="mt-4 flex items-center gap-4 rounded-3xl glass-gold p-4">
        {profile.photoUrl ? (
          <img
            src={profile.photoUrl}
            alt=""
            className="h-16 w-16 shrink-0 rounded-full object-cover ring-2 ring-amber-300/60"
          />
        ) : (
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#7c3aed] via-[#a855f7] to-[#f59e0b] text-2xl font-black text-white shadow-[0_0_20px_rgba(168,85,247,0.45)] ring-2 ring-white/25">
            {initial}
          </span>
        )}
        <div className="min-w-0">
          <p className="truncate text-lg font-black text-white">{fullName || "Bingo Player"}</p>
          <p className="truncate text-xs font-semibold text-white/50">
            {profile.username ? `@${profile.username}` : "Telegram player"}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {profile.telegramId > 0 && (
              <span className="rounded-full bg-white/[0.07] px-2 py-0.5 text-[9px] font-bold text-white/55 ring-1 ring-white/10">
                ID {profile.telegramId}
              </span>
            )}
            {profile.phone && (
              <span className="rounded-full bg-emerald-400/10 px-2 py-0.5 text-[9px] font-bold text-emerald-200 ring-1 ring-emerald-300/25">
                {profile.phone}
              </span>
            )}
            {profile.demo && (
              <span className="rounded-full bg-amber-300/10 px-2 py-0.5 text-[9px] font-bold text-amber-200 ring-1 ring-amber-300/25">
                Dev login
              </span>
            )}
          </div>
        </div>
      </section>

      <section className="mt-3 grid grid-cols-3 gap-2">
        <MiniStat label="Played" value={String(finished.length)} accent="text-cyan-300" />
        <MiniStat label="Wins" value={String(wins)} accent="text-emerald-300" />
        <MiniStat label="Total Won" value={formatEtb(totalWon)} accent="text-amber-300" />
      </section>

      <section className="mt-3 rounded-3xl glass p-2">
        <SettingRow
          icon={<IconSparkles width={16} height={16} />}
          title="Automatic daub"
          subtitle="Mark called numbers for me"
          control={
            <ToggleSwitch checked={state.automatic} onChange={store.toggleAutomatic} label="Automatic daub" />
          }
        />
        <div className="mx-3 h-px bg-white/[0.06]" />
        <SettingRow
          icon={state.muted ? <IconVolumeOff width={16} height={16} /> : <IconVolume width={16} height={16} />}
          title="Sound & announcements"
          subtitle="Chime and spoken ball calls"
          control={
            <ToggleSwitch checked={!state.muted} onChange={store.toggleMute} label="Sound and announcements" />
          }
        />
        <div className="mx-3 h-px bg-white/[0.06]" />
        <SettingRow
          icon={<IconLanguage width={16} height={16} />}
          title="Ball call language"
          subtitle={state.announcementLanguage === "am" ? "Amharic voice (አማርኛ)" : "English voice"}
          control={
            <div
              role="group"
              aria-label="Ball call language"
              className="flex shrink-0 items-center gap-0.5 rounded-full bg-white/[0.06] p-0.5 ring-1 ring-white/10"
            >
              {(["am", "en"] as const).map((lang) => {
                const active = state.announcementLanguage === lang;
                return (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => store.setAnnouncementLanguage(lang)}
                    aria-pressed={active}
                    className={`rounded-full px-2 py-1 text-[9px] font-black transition active:scale-95 ${
                      active ? "bg-amber-300 text-[#2a1600] shadow" : "text-white/55"
                    }`}
                  >
                    {lang === "am" ? "አማርኛ" : "EN"}
                  </button>
                );
              })}
            </div>
          }
        />
      </section>

      <section className="mt-3 rounded-3xl glass p-4 text-center">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-white shadow-[0_0_18px_rgba(255,255,255,0.25)]">
          <span className="bg-gradient-to-br from-[#7c3aed] to-[#4c1d95] bg-clip-text text-xl font-black text-transparent">
            B
          </span>
        </div>
        <p className="gold-text mt-2 text-sm font-black">JAH BINGO</p>
        <p className="mt-1 text-[10px] text-white/40">Mini App v1.0.0 • Live server</p>
        <p className="mt-2 text-[10px] leading-relaxed text-white/35">
          Playable inside Telegram. ETB balances, deposits and withdrawals are for demo play only.
        </p>
      </section>
    </div>
  );
}
