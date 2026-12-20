import type { ComponentType } from "react";
import { useGame, type TabKey } from "../store/gameStore";
import { IconGame, IconHistory, IconShield, IconUser, IconWallet, type IconProps } from "./Icons";

const TABS: ReadonlyArray<{ key: TabKey; label: string; Icon: ComponentType<IconProps> }> = [
  { key: "game", label: "Game", Icon: IconGame },
  { key: "history", label: "History", Icon: IconHistory },
  { key: "wallet", label: "Wallet", Icon: IconWallet },
  { key: "profile", label: "Profile", Icon: IconUser },
];

const ADMIN_TAB: { key: TabKey; label: string; Icon: ComponentType<IconProps> } = {
  key: "admin",
  label: "Admin",
  Icon: IconShield,
};

export function BottomNav() {
  const { state, store } = useGame();
  const tabs = state.profile.isAdmin ? [...TABS, ADMIN_TAB] : TABS;

  return (
    <nav
      aria-label="Main navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-amber-300/10 bg-[#0c1226]/92 backdrop-blur-xl"
    >
      <div
        className="mx-auto grid w-full max-w-md px-3 pb-[max(0.4rem,env(safe-area-inset-bottom))] pt-1.5"
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      >
        {tabs.map(({ key, label, Icon }) => {
          const active = state.tab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => store.setTab(key)}
              aria-current={active ? "page" : undefined}
              className={`relative flex flex-col items-center gap-0.5 rounded-2xl py-1.5 text-[10px] font-bold tracking-wide transition active:scale-95 ${
                active ? "text-amber-300" : "text-white/45"
              }`}
            >
              {active && (
                <span className="absolute -top-1.5 h-1 w-6 rounded-full bg-gradient-to-r from-amber-300 to-orange-400 shadow-[0_0_10px_rgba(251,191,36,0.7)]" />
              )}
              <span
                className={`flex h-8 w-12 items-center justify-center rounded-2xl transition ${
                  active ? "bg-amber-400/15 ring-1 ring-amber-300/30" : ""
                }`}
              >
                <Icon width={19} height={19} />
              </span>
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
