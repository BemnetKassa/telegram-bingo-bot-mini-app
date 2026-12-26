import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Telegraf } from "telegraf";
import { createBot } from "../src/bot";
import type { BotConfig } from "../src/config";

const TEST_BOT_TOKEN = "123456:TEST_TOKEN";
const PLAYER_ID = 900002;
const ADMIN_CHAT_ID = "999999";

/** Real-shaped Telebirr transfer confirmation pasted by players. */
const TELEBIRR_CONFIRMATION = [
  "Dear Adinech",
  "You have transferred ETB 1.00 to ABINET mekerya (2519****8695) on 25/12/2026 16:52:45. Your transaction number is DLP759RM4Z. The service fee is  ETB 0.87 and  15% VAT on the service fee is ETB 0.13. Your current E-Money Account  balance is ETB 37.53. To download your payment information please click this link: https://transactioninfo.ethiotelecom.et/receipt/DLP759RM4Z.",
  "",
  "Thank you for using telebirr",
  "Ethio telecom ",
].join("\n");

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
  adminUsername: "FallbackAdmin",
  nodeEnv: "test",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeProfile(overrides: Partial<TestProfile> = {}): TestProfile {
  return {
    found: true,
    telegramId: PLAYER_ID,
    firstName: "Player",
    balance: 10,
    playBalance: 10,
    mainBalance: 0,
    language: "en",
    phone: "+251911111111",
    registered: true,
    gamesPlayed: 0,
    minGamesForWithdraw: 10,
    entries: [],
    ...overrides,
  };
}

describe("bot Telebirr deposit instructions", () => {
  let profile: TestProfile;
  let depositInfoResponse: { status: number; body: unknown };
  let apiCalls: ApiCall[];
  let paymentRequests: Record<string, unknown>[];
  let bot: Telegraf;
  let updateId: number;
  let messageId: number;

  beforeEach(() => {
    profile = makeProfile();
    depositInfoResponse = {
      status: 200,
      body: {
        accountPhone: "0922334455",
        accountName: "Mariam Store",
        supportUsername: "MARIAM_6921",
        updatedAt: new Date().toISOString(),
      },
    };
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
        if (url.pathname === "/api/bot/deposit-info") {
          return jsonResponse(depositInfoResponse.body, depositInfoResponse.status);
        }
        if (url.pathname === "/api/bot/payment-request" && (init?.method ?? "GET").toUpperCase() === "POST") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          paymentRequests.push(body);
          return jsonResponse({
            request: {
              id: "req-12345678",
              kind: body.kind,
              method: body.method,
              phone: profile.phone,
              amount: Number(body.amount),
              reference: null,
              paymentMessage: typeof body.paymentMessage === "string" ? body.paymentMessage : null,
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
    vi.spyOn(Object.getPrototypeOf(bot.telegram), "callApi").mockImplementation(
      async (method: string, payload: Record<string, unknown> = {}) => {
        apiCalls.push({ method, payload });
        if (method === "getMe") return bot.botInfo;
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

  function messagesToPlayer(): string[] {
    return apiCalls
      .filter((call) => call.method === "sendMessage" && call.payload.chat_id === PLAYER_ID)
      .map((call) => String(call.payload.text ?? ""));
  }

  function messagesToAdmin(): string[] {
    return apiCalls
      .filter((call) => call.method === "sendMessage" && String(call.payload.chat_id) === ADMIN_CHAT_ID)
      .map((call) => String(call.payload.text ?? ""));
  }

  function lastTextToPlayer(): string {
    const calls = apiCalls.filter(
      (call) => (call.method === "sendMessage" || call.method === "editMessageText") && call.payload.chat_id === PLAYER_ID,
    );
    return String(calls[calls.length - 1]?.payload.text ?? "");
  }

  async function openDeposit(): Promise<string> {
    await tap("menu:deposit");
    expect(lastTextToPlayer()).toContain("Deposit via Telebirr");
    apiCalls.length = 0;
    await tap("deposit:telebirr");
    const sent = messagesToPlayer();
    // Step 1: Amharic account instructions. Step 2: ask for the deposit amount.
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe("ማስገባት የሚፈልጉትን መጠን ከ 10 ብር ጀምሮ ያስገቡ።");
    // No Menu button under the 👇 arrows; players send the pasted message or amount directly.
    for (const replyCall of apiCalls.filter(
      (call) => call.method === "sendMessage" && call.payload.chat_id === PLAYER_ID,
    )) {
      expect(replyCall.payload.reply_markup).toBeUndefined();
    }
    return sent[0];
  }

  it("shows the admin-configured Telebirr account details in the Amharic instruction message", async () => {
    const instructions = await openDeposit();
    expect(instructions).toContain("የሚያጋጥማቹ የክፍያ ችግር:");
    expect(instructions).not.toContain("t.me/");
    expect(instructions).not.toContain("@MARIAM_6921");
    expect(instructions).toContain("ከታች ባለው የቴሌብር አካውንት ከ 10 ብር ጀምሮ ያስገቡ");
    expect(instructions).toContain("Phone: 0922334455");
    expect(instructions).toContain("Name: Mariam Store");
    expect(instructions).toContain("Name: Mariam Store\n\nየከፈሉበትን አጭር");
    expect(instructions).toContain(
      "የከፈሉበትን አጭር የጹሁፍ መልዕክት(message) copy በማድረግ እዚ ላይ Past አድርገው ያስገቡና ይላኩት👇👇👇",
    );
    // The env fallback phone must not leak once the admin values are available.
    expect(instructions).not.toContain("0912345678");
  });

  it("continues to the existing amount-entry deposit request flow after the instructions", async () => {
    await openDeposit();
    expect(paymentRequests).toHaveLength(0);

    apiCalls.length = 0;
    await sendText("hello");
    expect(lastTextToPlayer()).toContain("Paste your Telebirr payment message");
    expect(paymentRequests).toHaveLength(0);

    apiCalls.length = 0;
    await sendText("75");
    expect(paymentRequests).toHaveLength(1);
    expect(paymentRequests[0]).toMatchObject({
      telegramId: PLAYER_ID,
      kind: "deposit",
      method: "telebirr",
      amount: 75,
    });
    // A plain typed amount has no pasted confirmation message to forward.
    expect(paymentRequests[0]).not.toHaveProperty("paymentMessage");
    expect(lastTextToPlayer()).toContain("Deposit request of 75 ETB via Telebirr received");
    expect(messagesToAdmin()).toHaveLength(1);
    expect(messagesToAdmin()[0]).toContain("Deposit: 75 via Telebirr");
    expect(messagesToAdmin()[0]).not.toContain("Payment confirmation");
  });

  it("extracts the amount from a pasted Telebirr payment message", async () => {
    await openDeposit();
    apiCalls.length = 0;
    const message =
      "Dear Customer, you have successfully transferred 1,250.00 ETB to JAH BINGO (0910608343). " +
      "Service fee 0.00 ETB. Transaction ID 1234567890.";
    await sendText(message);
    expect(paymentRequests).toHaveLength(1);
    expect(paymentRequests[0]).toMatchObject({
      telegramId: PLAYER_ID,
      kind: "deposit",
      method: "telebirr",
      amount: 1250,
      paymentMessage: message,
    });
    expect(lastTextToPlayer()).toContain("Deposit request of 1,250 ETB via Telebirr received");
    expect(messagesToAdmin()[0]).toContain("1234567890");
  });

  it("sends the exact pasted Telebirr confirmation to admins and ignores fee/VAT/balance amounts", async () => {
    await openDeposit();
    apiCalls.length = 0;
    await sendText(TELEBIRR_CONFIRMATION);

    expect(paymentRequests).toHaveLength(1);
    expect(paymentRequests[0]).toMatchObject({
      telegramId: PLAYER_ID,
      kind: "deposit",
      method: "telebirr",
      // ETB 1.00 transferred — not the 0.87 service fee or the 37.53 balance.
      amount: 1,
      paymentMessage: TELEBIRR_CONFIRMATION.trim(),
    });
    expect(lastTextToPlayer()).toContain("Deposit request of 1 ETB via Telebirr received");

    const admin = messagesToAdmin();
    expect(admin).toHaveLength(1);
    expect(admin[0]).toContain("New request");
    expect(admin[0]).toContain("Deposit: 1 via Telebirr");
    expect(admin[0]).toContain("Payment confirmation");
    expect(admin[0]).toContain("transferred ETB 1.00 to ABINET mekerya");
    expect(admin[0]).toContain("DLP759RM4Z");
    expect(admin[0]).toContain("https://transactioninfo.ethiotelecom.et/receipt/DLP759RM4Z");
    expect(admin[0]).toContain("/approve req-1234");
  });

  it("falls back to bot env values if the deposit-info endpoint is unavailable", async () => {
    depositInfoResponse = { status: 500, body: { error: { code: "INTERNAL", message: "boom" } } };
    const instructions = await openDeposit();
    expect(instructions).toContain("Phone: 0912345678");
    expect(instructions).toContain("Name: JAH BINGO");
    expect(instructions).not.toContain("FallbackAdmin");
    expect(instructions).not.toContain("t.me/");

    apiCalls.length = 0;
    await sendText("25");
    expect(paymentRequests).toHaveLength(1);
    expect(paymentRequests[0]).toMatchObject({ kind: "deposit", method: "telebirr", amount: 25 });
  });
});
