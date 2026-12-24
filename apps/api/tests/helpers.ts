import type { AddressInfo } from "node:net";
import request from "supertest";
import { io, type Socket } from "socket.io-client";
import { createApp, type AppInstance } from "../src/app";
import { loadConfig } from "../src/config";
import { signInitData, type TelegramInitUser } from "../src/auth/initData";

export const TEST_BOT_TOKEN = "123456:TEST-token-for-unit-tests";
export const ADMIN_TELEGRAM_ID = 900000099;

export function testConfig(env: Record<string, string> = {}) {
  return loadConfig({
    NODE_ENV: "test",
    BOT_TOKEN: TEST_BOT_TOKEN,
    JWT_SECRET: "test-secret-please-change",
    STARTING_GRANT: "10",
    REFERRAL_BONUS: "100",
    ADMIN_TELEGRAM_IDS: String(ADMIN_TELEGRAM_ID),
    INTERMISSION_MS: "120",
    CALL_INTERVAL_MS: "10",
    ...env,
  } as NodeJS.ProcessEnv);
}

export async function createTestApp(env: Record<string, string> = {}): Promise<AppInstance> {
  return createApp(testConfig(env), { memoryDb: true });
}

export function userInitData(
  id: number,
  extra: { firstName?: string; startParam?: string; authDate?: number } = {},
): string {
  const user: TelegramInitUser = {
    id,
    first_name: extra.firstName ?? `User${id}`,
    username: `user${id}`,
    language_code: "en",
  };
  return signInitData(user, TEST_BOT_TOKEN, { authDate: extra.authDate, startParam: extra.startParam });
}

export interface LoginBody {
  token: string;
  user: {
    id: string;
    telegramId: number;
    firstName: string;
    lastName: string | null;
    username: string | null;
    language: string;
    role: string;
    referralCode: string;
    phone: string | null;
  };
  balance: number;
  playBalance: number;
  mainBalance: number;
}

export async function login(
  app: AppInstance,
  telegramId: number,
  opts: { firstName?: string; startParam?: string } = {},
): Promise<LoginBody> {
  const res = await request(app.app)
    .post("/api/auth/telegram")
    .send({ initData: userInitData(telegramId, opts) });
  if (res.status !== 200) {
    throw new Error(`login failed for ${telegramId}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body as LoginBody;
}

export async function listen(app: AppInstance): Promise<number> {
  await new Promise<void>((resolve) => app.server.listen(0, resolve));
  return (app.server.address() as AddressInfo).port;
}

export async function connectSocket(port: number, token: string): Promise<Socket> {
  const socket = io(`http://127.0.0.1:${port}`, {
    auth: { token },
    transports: ["websocket"],
    reconnection: false,
    forceNew: true,
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("socket connect timeout")), 5000);
    socket.on("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.on("connect_error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  return socket;
}

export function waitFor<T = unknown>(socket: Socket, event: string, predicate: (payload: T) => boolean = () => true, timeoutMs = 15000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout waiting for ${event}`));
    }, timeoutMs);
    const handler = (payload: T) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}
