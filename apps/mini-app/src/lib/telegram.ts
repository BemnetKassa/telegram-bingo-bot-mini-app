export interface TelegramWebAppUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_premium?: boolean;
  photo_url?: string;
}

export interface TelegramWebApp {
  initData: string;
  initDataUnsafe: {
    user?: TelegramWebAppUser;
    start_param?: string;
  };
  colorScheme: "light" | "dark";
  themeParams: Record<string, string>;
  viewportHeight: number;
  viewportStableHeight: number;
  platform: string;
  ready(): void;
  expand(): void;
  close(): void;
  setHeaderColor?(color: string): void;
  setBackgroundColor?(color: string): void;
  setBottomBarColor?(color: string): void;
  disableVerticalSwipes?(): void;
  enableClosingConfirmation?(): void;
  BackButton: {
    show(): void;
    hide(): void;
    onClick(cb: () => void): void;
    offClick(cb: () => void): void;
  };
  HapticFeedback?: {
    impactOccurred(style: "light" | "medium" | "heavy" | "rigid" | "soft"): void;
    notificationOccurred(type: "error" | "success" | "warning"): void;
    selectionChanged(): void;
  };
  openTelegramLink(url: string): void;
  openLink?(url: string): void;
}

export function getWebApp(): TelegramWebApp | null {
  if (typeof window === "undefined") return null;
  const tg = (window as unknown as { Telegram?: { WebApp?: TelegramWebApp } }).Telegram;
  return tg?.WebApp ?? null;
}

/** True when running inside a real Telegram client with launch data. */
export function hasTelegramInitData(): boolean {
  const wa = getWebApp();
  return Boolean(wa && wa.initData);
}

export function initTelegramUi(): void {
  const wa = getWebApp();
  if (!wa) return;
  try {
    wa.ready();
    wa.expand();
    wa.setHeaderColor?.("#070b16");
    wa.setBackgroundColor?.("#070b16");
    wa.setBottomBarColor?.("#070b16");
    wa.disableVerticalSwipes?.();
    // Only real Telegram clients support these safely.
    if (wa.initData) wa.enableClosingConfirmation?.();
  } catch {
    // Older Telegram clients may miss some methods — safe to ignore.
  }
}

export function haptic(kind: "light" | "medium" | "heavy" | "success" | "error" | "warning" | "select"): void {
  const fb = getWebApp()?.HapticFeedback;
  if (!fb) return;
  try {
    if (kind === "light" || kind === "medium" || kind === "heavy") fb.impactOccurred(kind);
    else if (kind === "select") fb.selectionChanged();
    else fb.notificationOccurred(kind);
  } catch {
    // ignore
  }
}

export function telegramUser(): TelegramWebAppUser | null {
  return getWebApp()?.initDataUnsafe?.user ?? null;
}

export function setTelegramBackButton(visible: boolean, onClick?: () => void): () => void {
  const wa = getWebApp();
  if (!wa?.BackButton) return () => undefined;
  try {
    if (visible) {
      wa.BackButton.show();
      if (onClick) wa.BackButton.onClick(onClick);
    } else {
      wa.BackButton.hide();
    }
  } catch {
    // ignore
  }
  return () => {
    try {
      if (onClick) wa.BackButton.offClick(onClick);
      wa.BackButton.hide();
    } catch {
      // ignore
    }
  };
}
