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
  botUsername: "JAHBingoo_bot",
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
      username: "JAHBingoo_bot",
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

  function playerSendCalls(): ApiCall[] {
    return apiCalls.filter((call) => call.method === "sendMessage" && call.payload.chat_id === PLAYER_ID);
  }

  async function tapTelebirr(): Promise<void> {
    await tap("deposit:telebirr");
    const sent = messagesToPlayer();
    // Step 1: right after choosing Telebirr, ask for the deposit amount first.
    expect(sent).toHaveLength(1);
    expect(sent[0]).toBe("ማስገባት የሚፈልጉትን መጠን ከ 10 ብር ጀምሮ ያስገቡ።");
    // No Menu button under the amount prompt; players type the amount directly.
    expect(playerSendCalls()[0].payload.reply_markup).toBeUndefined();
  }

  /** Taps Telebirr, sends an amount, and returns the account instructions sent after it. */
  async function openDeposit(amount = "50"): Promise<string> {
    await tap("menu:deposit");
    expect(lastTextToPlayer()).toContain("Deposit via Telebirr");
    apiCalls.length = 0;
    await tapTelebirr();
    apiCalls.length = 0;
    await sendText(amount);
    const sent = messagesToPlayer();
    // Step 2: the account details arrive only after the deposit amount is sent.
    expect(sent).toHaveLength(1);
    // No inline keyboard under the 👇 arrows; players paste the payment message next.
    for (const replyCall of playerSendCalls()) {
      expect(replyCall.payload.reply_markup).toBeUndefined();
    }
    return sent[0];
  }

  it("asks for the deposit amount right after Telebirr and shows account details after the amount", async () => {
    await tap("menu:deposit");
    expect(lastTextToPlayer()).toContain("Deposit via Telebirr");
    apiCalls.length = 0;
    await tapTelebirr();
    expect(paymentRequests).toHaveLength(0);

    // Invalid amount keeps the pending amount step and does not reveal account details yet.
    apiCalls.length = 0;
    await sendText("hello");
    expect(lastTextToPlayer()).toContain("Enter a valid whole Birr amount");
    expect(messagesToPlayer().join("\n")).not.toContain("Phone:");
    expect(paymentRequests).toHaveLength(0);

    apiCalls.length = 0;
    await sendText("75");
    const instructions = messagesToPlayer();
    expect(instructions).toHaveLength(1);
    expect(instructions[0]).toContain("ያስገቡትን 75 ብር ከታች ባለው ቁጥር ይላኩ");
    expect(instructions[0]).toContain("Phone: <code>0922334455</code>");
    expect(instructions[0]).toContain("Name: Mariam Store");
    expect(paymentRequests).toHaveLength(0);
  });

  it("shows the admin-configured Telebirr account details in the Amharic instruction message", async () => {
    const instructions = await openDeposit();
    expect(instructions).toContain("የሚያጋጥማቹ የክፍያ ችግር:");
    // Support comes immediately after the payment-problem heading.
    expect(instructions).toContain(
      'የሚያጋጥማቹ የክፍያ ችግር:\nSupport: <a href="https://t.me/MARIAM_6921">@MARIAM_6921</a>',
    );
    expect(instructions).toContain("ያስገቡትን 50 ብር ከታች ባለው ቁጥር ይላኩ");
    expect(instructions).not.toContain("ከ 10 ብር ጀምሮ");
    // The phone is wrapped in <code> so tapping it copies on mobile Telegram.
    expect(instructions).toContain("Phone: <code>0922334455</code>");
    expect(instructions).toContain("Name: Mariam Store");
    expect(instructions).toContain("Name: Mariam Store\n\nየከፈሉበትን አጭር");
    expect(instructions).toContain(
      "የከፈሉበትን አጭር የጹሁፍ መልዕክት(message) copy በማድረግ እዚ ላይ Past አድርገው ያስገቡና ይላኩት👇👇👇",
    );
    // The env fallback phone must not leak once the admin values are available.
    expect(instructions).not.toContain("0912345678");
  });

  it("creates the deposit request only after proof of payment is sent", async () => {
    await openDeposit("75");
    expect(paymentRequests).toHaveLength(0);

    // A plain number or unrelated text is not accepted as proof of payment.
    apiCalls.length = 0;
    await sendText("75");
    expect(lastTextToPlayer()).toContain("Paste your Telebirr payment message, transaction ID, or transaction link");
    expect(paymentRequests).toHaveLength(0);

    apiCalls.length = 0;
    await sendText("hello");
    expect(lastTextToPlayer()).toContain("Paste your Telebirr payment message, transaction ID, or transaction link");
    expect(paymentRequests).toHaveLength(0);

    apiCalls.length = 0;
    await sendText(TELEBIRR_CONFIRMATION);
    expect(paymentRequests).toHaveLength(1);
    expect(paymentRequests[0]).toMatchObject({
      telegramId: PLAYER_ID,
      kind: "deposit",
      method: "telebirr",
      // The amount entered after choosing Telebirr is the requested deposit.
      amount: 75,
      paymentMessage: TELEBIRR_CONFIRMATION.trim(),
    });
    expect(lastTextToPlayer()).toContain("Deposit request of 75 ETB via Telebirr received");
    const admin = messagesToAdmin();
    expect(admin).toHaveLength(1);
    expect(admin[0]).toContain("Deposit: 75 via Telebirr");
    expect(admin[0]).toContain("Proof of payment");
    expect(admin[0]).toContain("DLP759RM4Z");
    // Admin sees the amount first, then the proof, then the approve/reject commands.
    expect(admin[0].indexOf("Deposit: 75 via Telebirr")).toBeLessThan(admin[0].indexOf("Proof of payment"));
    expect(admin[0].indexOf("Proof of payment")).toBeLessThan(admin[0].indexOf("/approve req-1234"));
  });

  it("extracts the amount from a pasted Telebirr payment message", async () => {
    await openDeposit("1250");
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

  it("sends the exact pasted Telebirr confirmation to admins as proof of payment", async () => {
    await openDeposit("10");
    apiCalls.length = 0;
    await sendText(TELEBIRR_CONFIRMATION);

    expect(paymentRequests).toHaveLength(1);
    expect(paymentRequests[0]).toMatchObject({
      telegramId: PLAYER_ID,
      kind: "deposit",
      method: "telebirr",
      amount: 10,
      paymentMessage: TELEBIRR_CONFIRMATION.trim(),
    });
    expect(lastTextToPlayer()).toContain("Deposit request of 10 ETB via Telebirr received");

    const admin = messagesToAdmin();
    expect(admin).toHaveLength(1);
    expect(admin[0]).toContain("New request");
    expect(admin[0]).toContain("Deposit: 10 via Telebirr");
    expect(admin[0]).toContain("Proof of payment");
    expect(admin[0]).toContain("transferred ETB 1.00 to ABINET mekerya");
    expect(admin[0]).toContain("DLP759RM4Z");
    expect(admin[0]).toContain("https://transactioninfo.ethiotelecom.et/receipt/DLP759RM4Z");
    expect(admin[0]).toContain("/approve req-1234");
  });

  it("accepts a transaction ID as proof of payment", async () => {
    await openDeposit("50");
    apiCalls.length = 0;
    await sendText("DLP759RM4Z");

    expect(paymentRequests).toHaveLength(1);
    expect(paymentRequests[0]).toMatchObject({
      telegramId: PLAYER_ID,
      kind: "deposit",
      method: "telebirr",
      amount: 50,
      paymentMessage: "DLP759RM4Z",
    });
    expect(lastTextToPlayer()).toContain("Deposit request of 50 ETB via Telebirr received");
    const admin = messagesToAdmin();
    expect(admin).toHaveLength(1);
    expect(admin[0]).toContain("Deposit: 50 via Telebirr");
    expect(admin[0]).toContain("Proof of payment");
    expect(admin[0]).toContain("DLP759RM4Z");
  });

  it("accepts a labelled transaction number and a numeric transaction ID as proof", async () => {
    await openDeposit("40");
    apiCalls.length = 0;
    await sendText("Transaction number is DLP759RM4Z");
    expect(paymentRequests).toHaveLength(1);
    expect(paymentRequests[0]).toMatchObject({
      amount: 40,
      paymentMessage: "Transaction number is DLP759RM4Z",
    });

    await openDeposit("20");
    apiCalls.length = 0;
    await sendText("1234567890");
    expect(paymentRequests).toHaveLength(2);
    expect(paymentRequests[1]).toMatchObject({
      amount: 20,
      paymentMessage: "1234567890",
    });
  });

  it("accepts a Telebirr transaction link as proof of payment", async () => {
    const link = "https://transactioninfo.ethiotelecom.et/receipt/DLP759RM4Z";
    await openDeposit("30");
    apiCalls.length = 0;
    await sendText(link);

    expect(paymentRequests).toHaveLength(1);
    expect(paymentRequests[0]).toMatchObject({
      telegramId: PLAYER_ID,
      kind: "deposit",
      method: "telebirr",
      amount: 30,
      paymentMessage: link,
    });
    expect(lastTextToPlayer()).toContain("Deposit request of 30 ETB via Telebirr received");
    const admin = messagesToAdmin();
    expect(admin).toHaveLength(1);
    expect(admin[0]).toContain("Deposit: 30 via Telebirr");
    expect(admin[0]).toContain("Proof of payment");
    expect(admin[0]).toContain(link);
  });

  it("rejects links and codes that are not Telebirr proof", async () => {
    await openDeposit("20");
    apiCalls.length = 0;
    await sendText("https://example.com/receipt/DLP759RM4Z");
    expect(lastTextToPlayer()).toContain("transaction link");
    expect(paymentRequests).toHaveLength(0);

    apiCalls.length = 0;
    await sendText("not a payment proof");
    expect(lastTextToPlayer()).toContain("transaction link");
    expect(paymentRequests).toHaveLength(0);
    expect(messagesToAdmin()).toHaveLength(0);

    apiCalls.length = 0;
    await sendText("DLP759RM4Z");
    expect(paymentRequests).toHaveLength(1);
    expect(paymentRequests[0]).toMatchObject({ amount: 20, paymentMessage: "DLP759RM4Z" });
  });

  it("falls back to bot env values if the deposit-info endpoint is unavailable", async () => {
    depositInfoResponse = { status: 500, body: { error: { code: "INTERNAL", message: "boom" } } };
    const instructions = await openDeposit("25");
    expect(instructions).toContain("Phone: <code>0912345678</code>");
    expect(instructions).toContain("Name: JAH BINGO");
    expect(instructions).toContain('Support: <a href="https://t.me/FallbackAdmin">@FallbackAdmin</a>');

    apiCalls.length = 0;
    await sendText(TELEBIRR_CONFIRMATION);
    expect(paymentRequests).toHaveLength(1);
    expect(paymentRequests[0]).toMatchObject({ kind: "deposit", method: "telebirr", amount: 25 });
  });
});
