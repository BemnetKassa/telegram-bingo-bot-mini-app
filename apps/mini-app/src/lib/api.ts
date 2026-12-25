import type {
  BingoHistoryEntry,
  BingoHistoryResponse,
  HistoryRow,
  LedgerEntryView,
  LeaderboardRow,
  MeResponse,
  PublicConfig,
  RoomSummary,
} from "@bingo/shared";

export const API_URL: string = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, "") || "http://localhost:4000";

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, opts: { method?: string; body?: unknown; token?: string | null } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: opts.method ?? "GET",
      headers: {
        "Content-Type": "application/json",
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        // ngrok's free tunnel answers without its browser warning when this header is set.
        ...(API_URL.includes(".ngrok") ? { "ngrok-skip-browser-warning": "true" } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError("NETWORK", "Cannot reach the server. Check your connection.", 0);
  }

  let data: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(err?.code ?? "ERROR", err?.message ?? `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export interface LoginResponse extends MeResponse {
  token: string;
}

export interface PaymentRequestView {
  id: string;
  kind: "deposit" | "withdrawal";
  method: "telebirr" | "cbebirr" | "manual";
  phone: string;
  amount: number;
  reference: string | null;
  /** Pasted Telebirr confirmation message attached to a deposit request. */
  paymentMessage?: string | null;
  status: "pending" | "approved" | "rejected";
  note: string | null;
  createdAt: string;
}

/** Account endpoints used by the Mini App for wallet, ledger and history. */
export interface AccountApi {
  me(): Promise<MeResponse>;
  ledger(): Promise<LedgerEntryView[]>;
  history(): Promise<BingoHistoryEntry[]>;
  payments(): Promise<PaymentRequestView[]>;
  config(): Promise<PublicConfig>;
}

export function createHttpAccount(token: string): AccountApi {
  return {
    me: () => request<MeResponse>("/api/me", { token }),
    ledger: async () => (await request<{ entries: LedgerEntryView[] }>("/api/wallet/ledger?limit=50", { token })).entries,
    history: async () => (await request<BingoHistoryResponse>("/api/bingo/history?limit=30", { token })).rows,
    payments: async () =>
      (await request<{ requests: PaymentRequestView[] }>("/api/wallet/payments?limit=10", { token })).requests,
    config: () => request<PublicConfig>("/api/config"),
  };
}

export interface AdminPaymentRequestView extends PaymentRequestView {
  telegramId?: number;
  firstName?: string;
  username?: string | null;
}

export interface AdminAuditRow {
  id: string;
  adminUserId: string;
  action: string;
  targetUserId: string | null;
  payload: unknown;
  createdAt: string;
}

export interface AdminAdjustInput {
  targetUserId?: string;
  targetTelegramId?: number;
  amount: number;
  reason: string;
  idempotencyKey: string;
  /** Wallet bucket to adjust. Defaults to the withdrawable Main Wallet. */
  walletKind?: "main" | "play";
}

export interface AdminAdjustResult {
  userId: string;
  /** Total of Play + Main wallets. */
  balance: number;
  playBalance: number;
  mainBalance: number;
  walletKind: "main" | "play";
  duplicate: boolean;
}

export interface DepositInfoView {
  accountPhone: string;
  accountName: string;
  supportUsername: string;
  updatedAt: string | null;
}

export interface DepositInfoInput {
  accountPhone: string;
  accountName: string;
  /** Optional legacy field; the bot no longer shows a support username. */
  supportUsername?: string;
}

export interface AdminApproveResult {
  request: PaymentRequestView;
  balance: number;
  playBalance: number;
  mainBalance: number;
}

/** Admin-only endpoints (the API enforces the admin role). */
export interface AdminApi {
  payments(status?: PaymentRequestView["status"]): Promise<AdminPaymentRequestView[]>;
  approvePayment(id: string): Promise<AdminApproveResult>;
  rejectPayment(id: string, reason?: string): Promise<{ request: PaymentRequestView }>;
  adjust(input: AdminAdjustInput): Promise<AdminAdjustResult>;
  audit(limit?: number): Promise<AdminAuditRow[]>;
  depositInfo(): Promise<DepositInfoView>;
  updateDepositInfo(input: DepositInfoInput): Promise<DepositInfoView>;
}

export function createAdminApi(token: string): AdminApi {
  return {
    payments: async (status = "pending") =>
      (await request<{ requests: AdminPaymentRequestView[] }>(`/api/admin/payments?status=${encodeURIComponent(status)}`, { token })).requests,
    approvePayment: (id) =>
      request<AdminApproveResult>(`/api/admin/payments/${encodeURIComponent(id)}/approve`, {
        method: "POST",
        token,
      }),
    rejectPayment: (id, reason) =>
      request<{ request: PaymentRequestView }>(`/api/admin/payments/${encodeURIComponent(id)}/reject`, {
        method: "POST",
        body: reason ? { reason } : {},
        token,
      }),
    adjust: (input) => request<AdminAdjustResult>("/api/admin/adjust", { method: "POST", body: input, token }),
    audit: async (limit = 15) =>
      (await request<{ rows: AdminAuditRow[] }>(`/api/admin/audit?limit=${limit}`, { token })).rows,
    depositInfo: () => request<DepositInfoView>("/api/admin/deposit-info", { token }),
    updateDepositInfo: (input) =>
      request<DepositInfoView>("/api/admin/deposit-info", { method: "PUT", body: input, token }),
  };
}

export const api = {
  config: () => request<PublicConfig>("/api/config"),
  loginWithTelegram: (initData: string, startParam?: string) =>
    request<LoginResponse>("/api/auth/telegram", { method: "POST", body: { initData, ...(startParam ? { startParam } : {}) } }),
  loginDev: (id: number, firstName: string) =>
    request<LoginResponse>("/api/auth/dev", { method: "POST", body: { id, firstName } }),
  me: (token: string) => request<MeResponse>("/api/me", { token }),
  registerPhone: (token: string, phone: string) =>
    request<{ ok: boolean; phone: string }>("/api/me/phone", { method: "POST", token, body: { phone } }),
  ledger: (token: string) => request<{ entries: LedgerEntryView[] }>("/api/wallet/ledger?limit=50", { token }),
  payments: (token: string) => request<{ requests: PaymentRequestView[] }>("/api/wallet/payments?limit=10", { token }),
  bingoHistory: (token: string) => request<BingoHistoryResponse>("/api/bingo/history?limit=30", { token }),
  rooms: () => request<{ rooms: RoomSummary[] }>("/api/rooms"),
  leaderboard: () => request<{ rows: LeaderboardRow[] }>("/api/leaderboard?limit=20"),
  history: (token: string) => request<{ rows: HistoryRow[] }>("/api/me/history?limit=30", { token }),
};
