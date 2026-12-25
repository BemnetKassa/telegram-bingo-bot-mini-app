import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Telegraf } from "telegraf";
import { createBot } from "../src/bot";
import type { BotConfig } from "../src/config";

const TEST_BOT_TOKEN = "123456:TEST_TOKEN";
const PLAYER_ID = 900003;

interface ApiCall {
  method: string;
  payload: Record<string, unknown>;
}

const baseConfig: BotConfig = {
  botToken: TEST_BOT_TOKEN,
  botUsername: "PlayBingoWithUsbot",
  miniAppUrl: "https://example.com/app",
  apiBaseUrl: "https://api.example.test",
  telebirrNumber: "0912345678",
  nodeEnv: "test",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("bot /start welcome", () => {
  let apiCalls: ApiCall[];
  let bot: Telegraf;
  let updateId: number;
  let failPhoto: boolean;

  beforeEach(() => {
    apiCalls = [];
    updateId = 0;
    failPhoto = false;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const url = new URL(rawUrl);
        if (url.pathname === "/api/bot/register") {
          return jsonResponse({
            created: false,
            balance: 10,
            playBalance: 10,
            mainBalance: 0,
            language: "en",
            referralCode: "ABC123",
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
        if (method === "sendPhoto") {
          if (failPhoto) throw new Error("photo upload failed");
          return {
            message_id: 1,
            date: Math.floor(Date.now() / 1000),
            chat: { id: payload.chat_id, type: "private" },
          };
        }
        if (method === "sendMessage") {
          return {
            message_id: 2,
            date: Math.floor(Date.now() / 1000),
            chat: { id: payload.chat_id, type: "private" },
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

  async function sendStart(): Promise<void> {
    updateId += 1;
    await bot.handleUpdate({
      update_id: updateId,
      message: {
        message_id: updateId,
        date: Math.floor(Date.now() / 1000),
        chat: { id: PLAYER_ID, type: "private" },
        from: { id: PLAYER_ID, is_bot: false, first_name: "Player", language_code: "en" },
        text: "/start",
        entities: [{ offset: 0, length: 6, type: "bot_command" }],
      },
    } as never);
  }

  it("sends the JAH BINGO logo as the /start welcome photo with the welcome caption and menu", async () => {
    await sendStart();

    expect(apiCalls.filter((call) => call.method === "sendMessage")).toHaveLength(0);
    const photos = apiCalls.filter((call) => call.method === "sendPhoto");
    expect(photos).toHaveLength(1);
    const payload = photos[0].payload;
    expect(payload.chat_id).toBe(PLAYER_ID);
    expect(String(payload.caption)).toContain("Welcome to JAH BINGO!");
    expect(payload.parse_mode).toBe("HTML");

    const markup = payload.reply_markup as { inline_keyboard: { text: string }[][] };
    const labels = markup.inline_keyboard.flat().map((button) => button.text);
    expect(labels).toContain("🎮 Play");
    expect(labels).toContain("💳 Deposit");

    const photo = payload.photo as { source?: Buffer; filename?: string };
    expect(photo.filename).toBe("bingoLogo.jpeg");
    expect(Buffer.isBuffer(photo.source)).toBe(true);
    // Real JPEG bytes from the logo the user added to the repo root.
    const expectedLogo = readFileSync(new URL("../assets/bingoLogo.jpeg", import.meta.url));
    expect(photo.source!.equals(expectedLogo)).toBe(true);
    expect([...photo.source!.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  });

  it("falls back to the text welcome menu if the photo upload fails", async () => {
    failPhoto = true;
    await sendStart();

    const texts = apiCalls.filter((call) => call.method === "sendMessage");
    expect(texts).toHaveLength(1);
    expect(String(texts[0].payload.text)).toContain("Welcome to JAH BINGO!");
    expect(texts[0].payload.reply_markup).toBeDefined();
  });
});
