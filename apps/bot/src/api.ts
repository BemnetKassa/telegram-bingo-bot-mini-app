import type { BotConfig } from "./config";

export interface BotLedgerEntry {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  gameId: string | null;
  createdAt: string;
}

export interface BotRegisterResult {
  created: boolean;
  balance: number;
  language: "en" | "am";
  referralCode: string;
}

export interface BotProfile {
  found: boolean;
  telegramId: number;
  balance?: number;
  language?: "en" | "am";
  referralCode?: string;
  isBanned?: boolean;
  entries?: BotLedgerEntry[];
}

async function call<T>(config: BotConfig, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${config.apiBaseUrl}${path}`, {
    method: init.method ?? "GET",
    headers: {
      "x-bot-token": config.botToken,
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`bot api ${init.method ?? "GET"} ${path} failed: ${res.status} ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

export interface BotRegisterParams {
  telegramId: number;
  firstName?: string;
  lastName?: string | null;
  username?: string | null;
  language?: string;
  startParam?: string;
}

export function registerUser(config: BotConfig, params: BotRegisterParams): Promise<BotRegisterResult> {
  return call<BotRegisterResult>(config, "/api/bot/register", { method: "POST", body: params });
}

export function fetchProfile(config: BotConfig, telegramId: number): Promise<BotProfile> {
  return call<BotProfile>(config, `/api/bot/profile?telegramId=${encodeURIComponent(String(telegramId))}`);
}

export function saveLanguage(config: BotConfig, telegramId: number, language: "en" | "am"): Promise<{ ok: boolean }> {
  return call<{ ok: boolean }>(config, "/api/bot/language", { method: "POST", body: { telegramId, language } });
}
