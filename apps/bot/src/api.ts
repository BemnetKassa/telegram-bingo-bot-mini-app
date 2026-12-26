import type { BotConfig } from "./config";

export interface BotLedgerEntry {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  walletKind?: "main" | "play";
  gameId: string | null;
  createdAt: string;
}

export interface BotRegisterResult {
  created: boolean;
  /** Total of Play + Main wallets. */
  balance: number;
  playBalance: number;
  mainBalance: number;
  language: "en" | "am";
  referralCode: string;
}

export interface BotProfile {
  found: boolean;
  telegramId: number;
  firstName?: string;
  username?: string | null;
  /** Total of Play + Main wallets. */
  balance?: number;
  /** Deposits, welcome bonus and referral bonuses — used for entries, not withdrawable. */
  playBalance?: number;
  /** Winnings + pre-split balances — withdrawable after the 10-game rule. */
  mainBalance?: number;
  language?: "en" | "am";
  referralCode?: string;
  isBanned?: boolean;
  phone?: string | null;
  registered?: boolean;
  role?: string;
  isAdmin?: boolean;
  gamesPlayed?: number;
  minGamesForWithdraw?: number;
  entries?: BotLedgerEntry[];
}

export interface BotDepositInfo {
  accountPhone: string;
  accountName: string;
  supportUsername: string;
}

export function fetchDepositInfo(config: BotConfig): Promise<BotDepositInfo> {
  return call<BotDepositInfo>(config, "/api/bot/deposit-info");
}

export interface BotPaymentRequest {
  id: string;
  kind: "deposit" | "withdrawal";
  method: "telebirr" | "cbebirr" | "manual";
  phone: string;
  amount: number;
  reference: string | null;
  /** Proof of payment attached to a deposit request: Telebirr confirmation message, transaction ID, or transaction link. */
  paymentMessage?: string | null;
  status: "pending" | "approved" | "rejected";
  note: string | null;
  createdAt: string;
  telegramId?: number;
  firstName?: string;
  username?: string | null;
  gamesPlayed?: number;
}

export class BotApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "BotApiError";
  }
}

async function call<T>(config: BotConfig, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${config.apiBaseUrl}${path}`, {
      method: init.method ?? "GET",
      headers: {
        "x-bot-token": config.botToken,
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    throw new BotApiError("NETWORK", "Cannot reach the game server right now. Please try again in a moment.", 0);
  }
  const text = await res.text().catch(() => "");
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const error = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new BotApiError(error?.code ?? "ERROR", error?.message ?? `Request failed (${res.status})`, res.status);
  }
  return data as T;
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

export function registerPhone(config: BotConfig, telegramId: number, phone: string): Promise<{ ok: boolean; phone: string }> {
  return call<{ ok: boolean; phone: string }>(config, "/api/bot/register-phone", {
    method: "POST",
    body: { telegramId, phone },
  });
}

export interface PaymentRequestParams {
  telegramId: number;
  kind: "deposit" | "withdrawal";
  method: "telebirr" | "cbebirr" | "manual";
  amount: number;
  phone?: string;
  reference?: string;
  /** Full pasted Telebirr transfer-confirmation message for admin verification. */
  paymentMessage?: string;
}

export function createPaymentRequest(config: BotConfig, params: PaymentRequestParams): Promise<{ request: BotPaymentRequest }> {
  return call<{ request: BotPaymentRequest }>(config, "/api/bot/payment-request", { method: "POST", body: params });
}

export function listMyPayments(config: BotConfig, telegramId: number): Promise<{ requests: BotPaymentRequest[] }> {
  return call<{ requests: BotPaymentRequest[] }>(config, `/api/bot/payments?telegramId=${telegramId}`);
}

export function adminListPending(config: BotConfig, telegramId: number): Promise<{ requests: BotPaymentRequest[] }> {
  return call<{ requests: BotPaymentRequest[] }>(config, `/api/bot/admin/payments?telegramId=${telegramId}&status=pending`);
}

export function adminApprove(
  config: BotConfig,
  telegramId: number,
  requestId: string,
): Promise<{
  request: BotPaymentRequest;
  balance: number;
  playBalance: number;
  mainBalance: number;
  telegramId: number;
  firstName: string;
  language: "en" | "am";
}> {
  return call(config, "/api/bot/admin/payments/approve", { method: "POST", body: { telegramId, requestId } });
}

export function adminReject(
  config: BotConfig,
  telegramId: number,
  requestId: string,
  reason?: string,
): Promise<{ request: BotPaymentRequest; telegramId: number; firstName: string; language: "en" | "am" }> {
  return call(config, "/api/bot/admin/payments/reject", { method: "POST", body: { telegramId, requestId, reason } });
}
