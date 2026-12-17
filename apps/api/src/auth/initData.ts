import { createHmac, timingSafeEqual } from "node:crypto";

export interface TelegramInitUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_premium?: boolean;
  photo_url?: string;
}

export interface ValidatedInitData {
  user: TelegramInitUser;
  authDate: number;
  startParam?: string;
  queryId?: string;
}

function hmacHex(key: string | Buffer, data: string): string {
  return createHmac("sha256", key).update(data).digest("hex");
}

function dataCheckString(params: URLSearchParams): string {
  return Array.from(params.entries())
    .filter(([key]) => key !== "hash")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}

/**
 * Validate Telegram WebApp initData.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export function validateInitData(
  initData: string,
  botToken: string,
  opts: { maxAgeSeconds: number; nowSeconds?: number },
): ValidatedInitData | null {
  if (!initData || !botToken) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(initData);
  } catch {
    return null;
  }
  const hash = params.get("hash");
  if (!hash) return null;

  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const computed = hmacHex(secretKey, dataCheckString(params));
  if (!safeEqualHex(computed, hash)) return null;

  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || authDate <= 0) return null;
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (now - authDate > opts.maxAgeSeconds) return null;
  if (authDate - now > 60) return null; // far future timestamps are rejected

  const rawUser = params.get("user");
  if (!rawUser) return null;
  let user: TelegramInitUser;
  try {
    user = JSON.parse(rawUser) as TelegramInitUser;
  } catch {
    return null;
  }
  if (!user || typeof user.id !== "number" || typeof user.first_name !== "string") return null;

  return {
    user,
    authDate,
    startParam: params.get("start_param") ?? undefined,
    queryId: params.get("query_id") ?? undefined,
  };
}

/**
 * Build a correctly signed initData string. Used by tests and local tooling;
 * never expose a signing endpoint in production.
 */
export function signInitData(
  user: TelegramInitUser,
  botToken: string,
  opts: { authDate?: number; startParam?: string; queryId?: string } = {},
): string {
  const params = new URLSearchParams();
  params.set("auth_date", String(opts.authDate ?? Math.floor(Date.now() / 1000)));
  params.set("query_id", opts.queryId ?? "AAHdF6IQAAAAAN0XohDhrOrc");
  params.set("user", JSON.stringify(user));
  if (opts.startParam) params.set("start_param", opts.startParam);
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = hmacHex(secretKey, dataCheckString(params));
  params.set("hash", hash);
  return params.toString();
}
