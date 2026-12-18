import type {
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

export const api = {
  config: () => request<PublicConfig>("/api/config"),
  loginWithTelegram: (initData: string, startParam?: string) =>
    request<LoginResponse>("/api/auth/telegram", { method: "POST", body: { initData, ...(startParam ? { startParam } : {}) } }),
  loginDev: (id: number, firstName: string) =>
    request<LoginResponse>("/api/auth/dev", { method: "POST", body: { id, firstName } }),
  me: (token: string) => request<MeResponse>("/api/me", { token }),
  ledger: (token: string) => request<{ entries: LedgerEntryView[] }>("/api/wallet/ledger?limit=50", { token }),
  dailyBonus: (token: string) => request<{ balance: number; amount: number }>("/api/wallet/daily-bonus", { method: "POST", token }),
  rooms: () => request<{ rooms: RoomSummary[] }>("/api/rooms"),
  leaderboard: () => request<{ rows: LeaderboardRow[] }>("/api/leaderboard?limit=20"),
  history: (token: string) => request<{ rows: HistoryRow[] }>("/api/me/history?limit=30", { token }),
};
