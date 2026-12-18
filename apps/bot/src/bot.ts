import { Markup, Telegraf } from "telegraf";
import type { BotConfig } from "./config";
import { detectLang, messages, type BotLang, type BotMessages } from "./messages";
import { fetchProfile, registerUser, saveLanguage, type BotProfile } from "./api";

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

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function webAppKeyboard(label: string, url: string) {
  return Markup.inlineKeyboard([[Markup.button.webApp(label, url)]]);
}

function languageKeyboard(m: BotMessages, telegramId: number, language: "en" | "am") {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback(m.languageButtons.en, `lang:${telegramId}:en`),
      Markup.button.callback(m.languageButtons.am, `lang:${telegramId}:am`),
    ],
  ]);
}

function formatDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short" }).format(d);
  } catch {
    return d.toISOString().slice(5, 10);
  }
}

export function formatWallet(m: BotMessages, profile: BotProfile): string {
  const lines: string[] = [m.walletTitle, "", m.balanceLabel(profile.balance ?? 0), "", m.recentLabel];
  const entries = profile.entries ?? [];
  if (entries.length === 0) {
    lines.push(m.noActivity);
  } else {
    for (const e of entries) {
      const label = m.ledgerLabels[e.type] ?? m.unknownLedger;
      const sign = e.amount > 0 ? "+" : "";
      const day = formatDay(e.createdAt);
      lines.push(`• ${label}: ${sign}${e.amount.toLocaleString("en-US")}${day ? ` (${day})` : ""}`);
    }
  }
  return lines.join("\n");
}

const SUPPORT_PENDING_TTL_MS = 30 * 60 * 1000;

export function createBot(config: BotConfig): Telegraf {
  const bot = new Telegraf(config.botToken);
  // Telegram user id -> timestamp when they were asked for a support message.
  const pendingSupport = new Map<number, number>();

  const menuUrl = buildMiniAppUrl(config.miniAppUrl);

  bot.start(async (ctx) => {
    const from = ctx.from;
    const payload = parseStartPayload(ctx.message?.text);
    const referral = payload?.toLowerCase().startsWith("ref_") ? payload : undefined;
    let lang: BotLang = detectLang(from?.language_code);
    let created = false;

    if (from) {
      try {
        const reg = await registerUser(config, {
          telegramId: from.id,
          firstName: from.first_name,
          lastName: from.last_name ?? null,
          username: from.username ?? null,
          language: from.language_code,
          startParam: referral,
        });
        lang = reg.language;
        created = reg.created;
      } catch (err) {
        console.warn("[bot] /start registration failed", err);
      }
    }

    const m = messages[lang];
    const url = buildMiniAppUrl(config.miniAppUrl, referral);
    await ctx.reply(m.start, {
      parse_mode: "HTML",
      ...webAppKeyboard(m.playButton, url),
      link_preview_options: { is_disabled: true },
    });

    // First-time players can pick their bot language right away; the choice is
    // stored on the user row and reused by /wallet, /help and /language.
    if (created && from) {
      await ctx.reply(m.languageTitle, {
        parse_mode: "HTML",
        ...languageKeyboard(m, from.id, lang),
      });
    }
  });

  bot.action(/^lang:(\d+):(en|am)$/, async (ctx) => {
    const targetLang = ctx.match[2] as BotLang;
    const telegramId = Number(ctx.match[1]);
    const m = messages[targetLang];
    if (!ctx.from || ctx.from.id !== telegramId) {
      await ctx.answerCbQuery();
      return;
    }
    try {
      await saveLanguage(config, telegramId, targetLang);
      await ctx.answerCbQuery(m.languageSaved[targetLang]);
      await ctx.editMessageText(m.languageSaved[targetLang], { parse_mode: "HTML" });
    } catch (err) {
      console.warn("[bot] language switch failed", err);
      await ctx.answerCbQuery(m.inviteUnavailable);
    }
  });

  bot.help(async (ctx) => {
    const lang = detectLang(ctx.from?.language_code);
    const m = messages[lang];
    await ctx.reply(m.help, { parse_mode: "HTML", ...webAppKeyboard(m.playButton, menuUrl) });
  });

  bot.command("wallet", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    const fallback = messages[detectLang(from.language_code)];
    try {
      const profile = await fetchProfile(config, from.id);
      if (!profile.found) {
        await ctx.reply(fallback.start, {
          parse_mode: "HTML",
          ...webAppKeyboard(fallback.playButton, menuUrl),
          link_preview_options: { is_disabled: true },
        });
        return;
      }
      const m = messages[profile.language ?? detectLang(from.language_code)];
      await ctx.reply(formatWallet(m, profile), {
        parse_mode: "HTML",
        ...webAppKeyboard(m.playButton, menuUrl),
      });
    } catch (err) {
      console.warn("[bot] /wallet failed", err);
      await ctx.reply(fallback.inviteUnavailable);
    }
  });

  bot.command("language", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    const m = messages[detectLang(from.language_code)];
    await ctx.reply(m.languageTitle, {
      parse_mode: "HTML",
      ...languageKeyboard(m, from.id, detectLang(from.language_code) === "am" ? "am" : "en"),
    });
  });

  bot.command("support", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    const m = messages[detectLang(from.language_code)];
    if (!config.supportChatId) {
      await ctx.reply(m.supportFallback(config.supportContact ?? null), {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      });
      return;
    }
    pendingSupport.set(from.id, Date.now());
    await ctx.reply(`${m.supportTitle}\n\n${m.supportPrompt}`, { parse_mode: "HTML" });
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
    let code: string | null = null;
    try {
      const profile = await fetchProfile(config, ctx.from.id);
      code = profile.found ? (profile.referralCode ?? null) : null;
    } catch (err) {
      console.warn("[bot] /invite lookup failed", err);
    }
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

  // Remaining private text: either a pending support message or a short hint.
  bot.on("text", async (ctx) => {
    const chatType = ctx.chat?.type;
    if (chatType !== "private") return;
    const from = ctx.from;
    if (!from) return;
    const m = messages[detectLang(from.language_code)];
    const text = ctx.message?.text ?? "";
    const requestedAt = pendingSupport.get(from.id);
    const pending = requestedAt !== undefined && Date.now() - requestedAt < SUPPORT_PENDING_TTL_MS;

    if (pending && !text.startsWith("/")) {
      pendingSupport.delete(from.id);
      if (!config.supportChatId) {
        await ctx.reply(m.supportFallback(config.supportContact ?? null), { parse_mode: "HTML" });
        return;
      }
      try {
        const name = [from.first_name, from.last_name].filter(Boolean).join(" ");
        const who = `${name} (@${from.username ?? "no-username"}) · id ${from.id}`;
        await ctx.telegram.sendMessage(
          config.supportChatId,
          `🛟 <b>Support request</b>\nFrom: ${escapeHtml(who)}\n\n${escapeHtml(text)}`,
          { parse_mode: "HTML" },
        );
        await ctx.reply(m.supportSent, { parse_mode: "HTML" });
      } catch (err) {
        console.warn("[bot] support forward failed", err);
        await ctx.reply(m.supportUnavailable);
      }
      return;
    }

    await ctx.reply(m.fallback, {
      parse_mode: "HTML",
      ...webAppKeyboard(m.playButton, menuUrl),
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
