import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Telegraf } from "telegraf";
import { createBot } from "../src/bot";
import type { BotConfig } from "../src/config";

const TEST_BOT_TOKEN = "123456:TEST_TOKEN";
const PLAYER_ID = 900001;
const ADMIN_CHAT_ID = "999999";

interface ApiCall {
  method: string;
  payload: Record<string, unknown>;
}

interface TestProfile {
  found: boolean;
  telegramId: number;
  firstName: string;
  balance: number;
  playBalance: number;
  mainBalance: number;
  language: "en" | "am";
  phone: string;
  registered: boolean;
  gamesPlayed: number;
  minGamesForWithdraw: number;
  entries: unknown[];
}

const baseConfig: BotConfig = {
  botToken: TEST_BOT_TOKEN,
  botUsername: "PlayBingoWithUsbot",
  miniAppUrl: "https://example.com/app",
  apiBaseUrl: "https://api.example.test",
  supportChatId: ADMIN_CHAT_ID,
  telebirrNumber: "0912345678",
  nodeEnv: "test",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "").replace(/^251/, "").replace(/^0/, "");
  return `+251${digits}`;
}

function makeProfile(overrides: Partial<TestProfile> = {}): TestProfile {
  return {
    found: true,
    telegramId: PLAYER_ID,
    firstName: "Player",
    balance: 510,
    playBalance: 10,
    mainBalance: 500,
    language: "en",
    phone: "+251911111111",
    registered: true,
    gamesPlayed: 10,
    minGamesForWithdraw: 10,
    entries: [],
    ...overrides,
  };
}

describe("bot withdrawal amount input", () => {
  let profile: TestProfile;
  let apiCalls: ApiCall[];
  let paymentRequests: Record<string, unknown>[];
  let bot: Telegraf;
  let updateId: number;
  let messageId: number;

  beforeEach(() => {
    profile = makeProfile();
    apiCalls = [];
    paymentRequests = [];
    updateId = 0;
    messageId = 100;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const url = new URL(rawUrl);
        if (url.pathname === "/api/bot/profile") {
          return jsonResponse(profile);
        }
        if (url.pathname === "/api/bot/payment-request" && (init?.method ?? "GET").toUpperCase() === "POST") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          paymentRequests.push(body);
          const amount = Number(body.amount);
          if (amount > profile.mainBalance) {
            return jsonResponse(
              { error: { code: "INSUFFICIENT_FUNDS", message: "Insufficient withdrawable Main Wallet balance" } },
              400,
            );
          }
          return jsonResponse({
            request: {
              id: "req-12345678",
              kind: body.kind,
              method: body.method,
              phone: body.phone ? normalizePhone(String(body.phone)) : profile.phone,
              amount,
              reference: null,
              status: "pending",
              note: null,
              createdAt: new Date().toISOString(),
            },
          });
        }
        throw new Error(`Unexpected fetch: ${rawUrl}`);
      }),
    );

    bot = createBot(baseConfig);
    bot.botInfo = {
      id: 123456,
      is_bot: true,
      first_name: "JAH BINGO",
      username: "PlayBingoWithUsbot",
      can_join_groups: false,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
    };
    // Telegraf creates a fresh Telegram client for every handled update, so stub
    // the shared prototype method instead of the bot's own client instance.
    vi.spyOn(Object.getPrototypeOf(bot.telegram), "callApi").mockImplementation(
      async (method: string, payload: Record<string, unknown> = {}) => {
        apiCalls.push({ method, payload });
        if (method === "getMe") {
          return bot.botInfo;
        }
        if (method === "answerCallbackQuery") return true;
        if (method === "sendMessage") {
          return {
            message_id: ++messageId,
            date: Math.floor(Date.now() / 1000),
            chat: { id: payload.chat_id, type: "private" },
            text: payload.text,
          };
        }
        if (method === "editMessageText" || method === "editMessageReplyMarkup") {
          return {
            message_id: payload.message_id ?? 1,
            date: Math.floor(Date.now() / 1000),
            chat: { id: payload.chat_id ?? PLAYER_ID, type: "private" },
            text: payload.text,
          };
        }
        return true;
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function sendText(text: string): Promise<void> {
    updateId += 1;
    await bot.handleUpdate({
      update_id: updateId,
      message: {
        message_id: ++messageId,
        date: Math.floor(Date.now() / 1000),
        chat: { id: PLAYER_ID, type: "private" },
        from: { id: PLAYER_ID, is_bot: false, first_name: "Player", language_code: "en" },
        text,
      },
    } as never);
  }

  async function tap(data: string): Promise<void> {
    updateId += 1;
    await bot.handleUpdate({
      update_id: updateId,
      callback_query: {
        id: `cb-${updateId}`,
        from: { id: PLAYER_ID, is_bot: false, first_name: "Player", language_code: "en" },
        chat_instance: "test",
        data,
        message: {
          message_id: 50,
          date: Math.floor(Date.now() / 1000),
          chat: { id: PLAYER_ID, type: "private" },
          from: { id: 123456, is_bot: true, first_name: "JAH BINGO" },
          text: "previous message",
        },
      },
    } as never);
  }

  function lastTextToPlayer(): string {
    const calls = apiCalls.filter(
      (call) =>
        (call.method === "sendMessage" || call.method === "editMessageText") && call.payload.chat_id === PLAYER_ID,
    );
    return String(calls[calls.length - 1]?.payload.text ?? "");
  }

  async function startWithdrawal(): Promise<void> {
    apiCalls.length = 0;
    await tap("menu:withdraw");
    expect(lastTextToPlayer()).toContain("Choose a withdrawal method");
    apiCalls.length = 0;
    await tap("withdraw:telebirr");
  }

  it("collects a partial amount, validates it, and submits only that amount", async () => {
    await startWithdrawal();
    expect(lastTextToPlayer()).toContain("Withdrawal amount");
    expect(lastTextToPlayer()).toContain("Available Main Wallet balance: <b>500</b> ETB");
    expect(paymentRequests).toHaveLength(0);

    // Malformed input keeps the player at the amount step.
    apiCalls.length = 0;
    await sendText("12.5");
    expect(lastTextToPlayer()).toContain("Enter a valid whole ETB amount");
    expect(paymentRequests).toHaveLength(0);

    // Above the Main Wallet balance is rejected before asking for a phone number.
    apiCalls.length = 0;
    await sendText("501");
    expect(lastTextToPlayer()).toContain("You can withdraw at most <b>500</b> ETB");
    expect(lastTextToPlayer()).not.toContain("Telebirr phone number");
    expect(paymentRequests).toHaveLength(0);

    apiCalls.length = 0;
    await sendText("200");
    expect(lastTextToPlayer()).toContain("200 ETB withdrawal");
    expect(lastTextToPlayer()).toContain("Telebirr phone number");
    expect(paymentRequests).toHaveLength(0);

    apiCalls.length = 0;
    await sendText("0988 888 888");
    expect(lastTextToPlayer()).toContain("Withdrawal amount: <b>200</b> ETB");
    expect(lastTextToPlayer()).toContain("Telebirr number: <code>0988 888 888</code>");
    expect(paymentRequests).toHaveLength(0);

    apiCalls.length = 0;
    await tap("withdraw:confirm");

    expect(paymentRequests).toHaveLength(1);
    expect(paymentRequests[0]).toMatchObject({
      telegramId: PLAYER_ID,
      kind: "withdrawal",
      method: "telebirr",
      amount: 200,
      phone: "+251988888888",
    });
    expect(lastTextToPlayer()).toContain("Withdrawal request of 200 ETB to +251988888888 received");

    // A second confirm tap cannot create a duplicate request.
    apiCalls.length = 0;
    await tap("withdraw:confirm");
    expect(paymentRequests).toHaveLength(1);
    const alerts = apiCalls.filter((call) => call.method === "answerCallbackQuery");
    expect(alerts[alerts.length - 1]?.payload).toMatchObject({ show_alert: true });
  });

  it("does not allow withdrawing Play Wallet credit or more than the Main Wallet holds", async () => {
    profile = makeProfile({ balance: 550, playBalance: 500, mainBalance: 50 });
    await startWithdrawal();
    expect(lastTextToPlayer()).toContain("Available Main Wallet balance: <b>50</b> ETB");

    // 100 ETB is below the total balance (550) but above the withdrawable Main Wallet (50).
    apiCalls.length = 0;
    await sendText("100");
    expect(lastTextToPlayer()).toContain("You can withdraw at most <b>50</b> ETB");
    expect(lastTextToPlayer()).not.toContain("Telebirr phone number");
    expect(paymentRequests).toHaveLength(0);

    apiCalls.length = 0;
    await sendText("50");
    expect(lastTextToPlayer()).toContain("50 ETB withdrawal");
    expect(paymentRequests).toHaveLength(0);
  });

  it("re-checks the Main Wallet balance before showing the confirmation", async () => {
    await startWithdrawal();

    apiCalls.length = 0;
    await sendText("200");
    expect(lastTextToPlayer()).toContain("200 ETB withdrawal");

    // Simulate the Main Wallet dropping while the player is entering their phone number.
    profile = makeProfile({ balance: 110, playBalance: 10, mainBalance: 100 });

    apiCalls.length = 0;
    await sendText("0988888888");
    expect(lastTextToPlayer()).toContain("You can withdraw at most <b>100</b> ETB");
    expect(lastTextToPlayer()).not.toContain("Confirm withdrawal");
    expect(paymentRequests).toHaveLength(0);

    // The pending confirmation was cleared, so the old confirm button cannot submit 200.
    apiCalls.length = 0;
    await tap("withdraw:confirm");
    expect(paymentRequests).toHaveLength(0);
  });

  it("still shows the full amount in the confirmation when withdrawing the whole Main Wallet", async () => {
    profile = makeProfile({ balance: 510, playBalance: 10, mainBalance: 500 });
    await startWithdrawal();

    apiCalls.length = 0;
    await sendText("500");
    expect(lastTextToPlayer()).toContain("500 ETB withdrawal");

    apiCalls.length = 0;
    await sendText("0912345678");
    expect(lastTextToPlayer()).toContain("Withdrawal amount: <b>500</b> ETB");

    apiCalls.length = 0;
    await tap("withdraw:confirm");
    expect(paymentRequests).toHaveLength(1);
    expect(paymentRequests[0]).toMatchObject({ amount: 500, phone: "+251912345678" });
  });
});
