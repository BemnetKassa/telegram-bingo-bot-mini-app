import { Markup, Telegraf } from "telegraf";
import type { BotConfig } from "./config";
import { detectLang, messages } from "./messages";

/**
 * Build the Mini App URL the bot opens. When a referral payload is present it
 * is forwarded as `startapp`, which Telegram mirrors into initData.start_param
 * and keeps in the launch URL as `tgWebAppStartParam`.
 */
export function buildMiniAppUrl(base: string, startapp?: string): string {
  const url = new URL(base);
  if (startapp) url.searchParams.set("startapp", startapp);
  return url.toString();
}

/** Extract and validate the deep-link payload from `/start <payload>`. */
export function parseStartPayload(text: string | undefined): string | undefined {
  const parts = (text ?? "").trim().split(/\s+/);
  const payload = parts[1]?.trim();
  if (!payload) return undefined;
  return /^[A-Za-z0-9_-]{1,64}$/.test(payload) ? payload : undefined;
}

async function fetchReferralCode(config: BotConfig, telegramId: number): Promise<string | null> {
  try {
    const res = await fetch(`${config.apiBaseUrl}/api/bot/referral-code?telegramId=${telegramId}`, {
      headers: { "x-bot-token": config.botToken },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { referralCode?: string };
    return data.referralCode ?? null;
  } catch {
    return null;
  }
}

function webAppKeyboard(label: string, url: string) {
  return Markup.inlineKeyboard([[Markup.button.webApp(label, url)]]);
}

export function createBot(config: BotConfig): Telegraf {
  const bot = new Telegraf(config.botToken);

  bot.start(async (ctx) => {
    const lang = detectLang(ctx.from?.language_code);
    const m = messages[lang];
    const payload = parseStartPayload(ctx.message?.text);
    const referral = payload?.toLowerCase().startsWith("ref_") ? payload : undefined;
    const url = buildMiniAppUrl(config.miniAppUrl, referral);
    await ctx.reply(m.start, {
      parse_mode: "HTML",
      ...webAppKeyboard(m.playButton, url),
      link_preview_options: { is_disabled: true },
    });
  });

  bot.help(async (ctx) => {
    const lang = detectLang(ctx.from?.language_code);
    const m = messages[lang];
    const url = buildMiniAppUrl(config.miniAppUrl);
    await ctx.reply(m.help, { parse_mode: "HTML", ...webAppKeyboard(m.playButton, url) });
  });

  bot.command("invite", async (ctx) => {
    const lang = detectLang(ctx.from?.language_code);
    const m = messages[lang];
    const chatType = ctx.chat?.type;
    if (chatType !== "private" || !ctx.from) {
      // Deep-link payloads only work for users who start the bot privately.
      await ctx.reply(m.fallback);
      return;
    }
    const code = await fetchReferralCode(config, ctx.from.id);
    const baseUrl = buildMiniAppUrl(config.miniAppUrl);
    if (!code) {
      await ctx.reply(m.inviteNotRegistered, {
        parse_mode: "HTML",
        ...webAppKeyboard(m.playButton, baseUrl),
      });
      return;
    }
    const username = config.botUsername ?? bot.botInfo?.username;
    const referralPayload = `ref_${code}`;
    const link = username ? `https://t.me/${username}?start=${referralPayload}` : referralPayload;
    await ctx.reply(m.invite(code, link), {
      parse_mode: "HTML",
      ...webAppKeyboard(m.playButton, buildMiniAppUrl(config.miniAppUrl, referralPayload)),
      link_preview_options: { is_disabled: true },
    });
  });

  // Any other private text gets a short hint.
  bot.on("text", async (ctx) => {
    const chatType = ctx.chat?.type;
    if (chatType !== "private") return;
    const lang = detectLang(ctx.from?.language_code);
    const m = messages[lang];
    await ctx.reply(m.fallback, {
      parse_mode: "HTML",
      ...webAppKeyboard(m.playButton, buildMiniAppUrl(config.miniAppUrl)),
    });
  });

  bot.catch((err, ctx) => {
    const update = ctx.update as { update_id?: number };
    console.error(`[bot] update ${update.update_id ?? "?"} failed`, err);
    const lang = detectLang(ctx.from?.language_code);
    if (ctx.chat && ctx.chat.type === "private") {
      void ctx.reply(messages[lang].inviteUnavailable).catch(() => undefined);
    }
  });

  return bot;
}
