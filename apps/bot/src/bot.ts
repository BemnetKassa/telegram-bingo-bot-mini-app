import { Markup, Telegraf, type Context } from "telegraf";
import type { BotConfig } from "./config";
import { detectLang, messages, type BotLang, type BotMessages } from "./messages";
import {
  BotApiError,
  adminApprove,
  adminListPending,
  adminReject,
  createPaymentRequest,
  fetchDepositInfo,
  fetchProfile,
  registerPhone,
  registerUser,
  saveLanguage,
  type BotDepositInfo,
  type BotPaymentRequest,
  type BotProfile,
} from "./api";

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

/**
 * Public URL of the welcome logo, served by the Mini App host from
 * apps/mini-app/public/bingoLogo.jpeg. Telegram fetches it directly, so the bot
 * never has to upload image bytes through the webhook request.
 */
export function welcomePhotoUrl(miniAppUrl: string): string {
  return new URL("/bingoLogo.jpeg", miniAppUrl).toString();
}

/** Extract and validate the deep-link payload from `/start <payload>`. */
export function parseStartPayload(text: string | undefined): string | undefined {
  const parts = (text ?? "").trim().split(/\s+/);
  const payload = parts[1]?.trim();
  if (!payload) return undefined;
  return /^[A-Za-z0-9_-]{1,64}$/.test(payload) ? payload : undefined;
}

/** Accepts 09xxxxxxxx, 9xxxxxxxx, 2519xxxxxxxx or +2519xxxxxxxx -> +2519xxxxxxxx. */
export function normalizePhoneInput(raw: string): string | null {
  const cleaned = (raw ?? "").replace(/[\s()\-.]/g, "");
  const match = /^(?:\+?251|0)?(9\d{8})$/.exec(cleaned);
  return match ? `+251${match[1]}` : null;
}

/** Parses a positive whole number of coins/Birr from user text. */
export function parseWholeAmount(raw: string): number | null {
  const cleaned = (raw ?? "").replace(/[,\s]/g, "");
  if (!/^\d{1,7}$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isInteger(n) && n > 0 && n <= 1_000_000 ? n : null;
}

/**
 * Parses the deposit amount either from a plain whole number or from the
 * Telebirr payment message the player copies and pastes into the chat.
 * Telebirr confirmations mention several ETB figures (transferred amount,
 * service fee, VAT, account balance), so the transferred amount is preferred
 * and fee/VAT/balance clauses are ignored.
 */
export function parseDepositAmount(raw: string): number | null {
  const direct = parseWholeAmount(raw);
  if (direct !== null) return direct;
  const text = (raw ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  // Work sentence by sentence (decimals like "1.00" stay intact) and drop
  // clauses about fees, VAT, charges or balances.
  const clauses = text
    .split(/[\n\r]+|\.(?=\s|$)|(?=\b(?:service fee|vat|balance|charge|commission)\b)/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !/\b(?:service fee|vat|balance|charge|commission)\b/i.test(part));
  const amountPatterns = [
    // "You have transferred ETB 1.00 to ...", "successfully transferred 1,250.00 ETB to ..."
    /(?:transferred|transfered|sent|paid|deposited)\s+(?:ETB|Birr|ብር)?\s*(\d[\d,]*(?:\.\d{1,2})?)/i,
    // "You transferred 50 birr ..."
    /(?:transferred|transfered|sent|paid|deposited)\s+(\d[\d,]*(?:\.\d{1,2})?)\s*(?:ETB|Birr|ብር)?/i,
    // Fallbacks for less specific formats: "ETB 50.00", "50.00 ETB", "50 ብር".
    /(?:ETB|Birr|ብር)\s*(\d[\d,]*(?:\.\d{1,2})?)/i,
    /(\d[\d,]*(?:\.\d{1,2})?)\s*(?:ETB|Birr|ብር)/i,
  ];
  for (const clause of clauses) {
    for (const pattern of amountPatterns) {
      const match = pattern.exec(clause);
      if (!match) continue;
      const n = Number(match[1].replace(/,/g, ""));
      if (Number.isFinite(n) && Number.isInteger(n) && n > 0 && n <= 1_000_000) return n;
    }
  }
  return null;
}

/**
 * Returns a Telebirr transaction/receipt link found in the text, if any.
 * Telebirr confirmation messages include links such as
 * https://transactioninfo.ethiotelecom.et/receipt/DLP759RM4Z
 */
export function extractTelebirrLink(raw: string): string | null {
  const match = /https?:\/\/[^\s<>"']+/i.exec(raw ?? "");
  if (!match) return null;
  const candidate = match[0].replace(/[).,;!?]+$/, "");
  try {
    const host = new URL(candidate).hostname.toLowerCase();
    if (host === "ethiotelecom.et" || host.endsWith(".ethiotelecom.et") || host.includes("telebirr")) {
      return candidate;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Extracts a Telebirr transaction id from either a bare code ("DLP759RM4Z",
 * "1234567890") or a labelled one ("Transaction ID: DLP759RM4Z").
 */
export function extractTransactionId(raw: string): string | null {
  const text = (raw ?? "").replace(/\u00a0/g, " ").trim();
  if (!text) return null;
  // A plain amount typed by the player is not a transaction id.
  if (parseWholeAmount(text) !== null) return null;
  const bare = /^[A-Za-z0-9]{6,32}$/.exec(text);
  if (bare && /\d/.test(bare[0])) return bare[0];
  const labelled =
    /\b(?:transaction|txn|trx|reference|ref|receipt)(?:\s+(?:id|no\.?|number|code))?(?:\s*(?:is|:|=|-|#)\s*|\s+)([A-Za-z0-9]{4,32})\b/i.exec(
      text,
    );
  if (labelled && /\d/.test(labelled[1])) return labelled[1];
  return null;
}

/**
 * True when the text is acceptable proof of payment: a pasted Telebirr
 * confirmation message (contains the transferred amount), a transaction id, or
 * a Telebirr transaction link.
 */
export function isPaymentProof(raw: string): boolean {
  const text = (raw ?? "").replace(/\u00a0/g, " ").trim();
  if (!text) return false;
  if (parseWholeAmount(text) === null && parseDepositAmount(text) !== null) return true;
  if (extractTelebirrLink(text)) return true;
  if (extractTransactionId(text)) return true;
  return false;
}

/** Maximum pasted Telebirr confirmation message length stored/forwarded to admins. */
const MAX_PAYMENT_MESSAGE_LENGTH = 2000;
/** Short preview shown per request in the admin /pending list. */
const PENDING_MESSAGE_PREVIEW_LENGTH = 300;

function truncateText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function webAppKeyboard(label: string, url: string) {
  return Markup.inlineKeyboard([[Markup.button.webApp(label, url)]]);
}

function menuKeyboard(m: BotMessages, opts: { withLanguage?: boolean; telegramId?: number } = {}) {
  const b = m.btn;
  const rows = [
    [Markup.button.callback(b.play, "menu:play"), Markup.button.callback(b.register, "menu:register")],
    [Markup.button.callback(b.balance, "menu:balance"), Markup.button.callback(b.deposit, "menu:deposit")],
    [Markup.button.callback(b.withdraw, "menu:withdraw"), Markup.button.callback(b.invite, "menu:invite")],
    [Markup.button.callback(b.instruction, "menu:instruction"), Markup.button.callback(b.support, "menu:contact")],
  ];
  if (opts.withLanguage && opts.telegramId) {
    return Markup.inlineKeyboard([
      ...rows,
      [
        Markup.button.callback(m.languageButtons.en, `lang:${opts.telegramId}:en`),
        Markup.button.callback(m.languageButtons.am, `lang:${opts.telegramId}:am`),
      ],
    ]);
  }
  return Markup.inlineKeyboard(rows);
}

function backToMenuKeyboard(m: BotMessages) {
  return Markup.inlineKeyboard([[Markup.button.callback(m.btn.home, "menu:home")]]);
}

function registerOnlyKeyboard(m: BotMessages) {
  return Markup.inlineKeyboard([[Markup.button.callback(m.registerButton, "menu:register")]]);
}

function withdrawMethodKeyboard(m: BotMessages) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback(m.withdrawTelebirrButton, "withdraw:telebirr"),
      Markup.button.callback(m.withdrawCancelButton, "withdraw:cancel"),
    ],
  ]);
}

function withdrawConfirmKeyboard(m: BotMessages) {
  return Markup.inlineKeyboard([
    [Markup.button.callback(m.withdrawConfirmButton, "withdraw:confirm")],
    [Markup.button.callback(m.withdrawCancelButton, "withdraw:cancel")],
  ]);
}

/**
 * Telegram only allows `request_contact` buttons in reply keyboards, not inline
 * keyboards, so the phone prompt uses a one-time reply keyboard. Players can
 * still simply type their number instead of tapping the button.
 */
function registerAskKeyboard(m: BotMessages) {
  return Markup.keyboard([[Markup.button.contactRequest(m.shareContactButton)]])
    .oneTime()
    .resize();
}

function languageKeyboard(m: BotMessages, telegramId: number) {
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
  const playBalance = profile.playBalance ?? 0;
  const mainBalance = profile.mainBalance ?? 0;
  const lines: string[] = [m.walletTitle, "", m.balanceLabel(playBalance, mainBalance), ""];
  if (profile.phone) lines.push(m.phoneLine(profile.phone));
  lines.push(m.gamesLine(profile.gamesPlayed ?? 0, profile.minGamesForWithdraw ?? 10));
  lines.push("", m.recentLabel);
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

export function formatAdminPending(m: BotMessages, requests: BotPaymentRequest[]): string {
  const lines: string[] = [m.adminPendingTitle, ""];
  requests.forEach((r, i) => {
    const paymentMessage = r.paymentMessage
      ? escapeHtml(truncateText(r.paymentMessage, PENDING_MESSAGE_PREVIEW_LENGTH))
      : undefined;
    lines.push(
      m.adminPendingLine(
        i + 1,
        m.kindLabels[r.kind],
        r.amount,
        m.methodLabels[r.method] ?? r.method,
        r.firstName ?? "Player",
        r.phone,
        r.id.slice(0, 8),
        paymentMessage,
      ),
    );
    lines.push("");
  });
  lines.push(m.adminUsage);
  return lines.join("\n");
}

const PENDING_TTL_MS = 15 * 60 * 1000;
const SUPPORT_PENDING_TTL_MS = 30 * 60 * 1000;

type PendingAction =
  | { kind: "register"; at: number }
  | { kind: "deposit_amount"; method: "telebirr"; at: number }
  | { kind: "deposit_confirm"; method: "telebirr"; amount: number; at: number }
  | { kind: "withdraw_amount"; at: number }
  | { kind: "withdraw_phone"; amount: number; at: number }
  | { kind: "withdraw_confirm"; amount: number; phone: string; enteredPhone: string; at: number };

function isFresh(at: number, ttl = PENDING_TTL_MS): boolean {
  return Date.now() - at < ttl;
}

export function createBot(config: BotConfig): Telegraf {
  const bot = new Telegraf(config.botToken);
  const pending = new Map<number, PendingAction>();
  // Telegram user id -> timestamp when they were asked for a support message.
  const pendingSupport = new Map<number, number>();

  const menuUrl = buildMiniAppUrl(config.miniAppUrl);

  const profileFor = async (telegramId: number): Promise<BotProfile | null> => {
    try {
      return await fetchProfile(config, telegramId);
    } catch (err) {
      console.warn("[bot] profile lookup failed", err);
      return null;
    }
  };

  const depositInfoFor = async (): Promise<BotDepositInfo | null> => {
    try {
      return await fetchDepositInfo(config);
    } catch (err) {
      console.warn("[bot] deposit info lookup failed", err);
      return null;
    }
  };

  const langFor = (profile: BotProfile | null, ctx: Context): BotLang =>
    profile?.language ?? detectLang(ctx.from?.language_code);

  const replyError = async (ctx: Context, m: BotMessages, err: unknown): Promise<void> => {
    if (err instanceof BotApiError) {
      if (err.code === "FORBIDDEN") {
        await ctx.reply(m.adminOnly);
        return;
      }
      await ctx.reply(err.message);
      return;
    }
    console.warn("[bot] action failed", err);
    await ctx.reply(m.inviteUnavailable);
  };

  const sendMenu = async (
    ctx: Context,
    m: BotMessages,
    opts: { withLanguage?: boolean; telegramId?: number } = {},
  ): Promise<void> => {
    await ctx.reply(m.start, {
      parse_mode: "HTML",
      ...menuKeyboard(m, opts),
      link_preview_options: { is_disabled: true },
    });
  };

  /** /start welcome: the JAH BINGO logo as the photo with the welcome text as caption and the menu below. */
  const sendWelcomeMenu = async (
    ctx: Context,
    m: BotMessages,
    opts: { withLanguage?: boolean; telegramId?: number } = {},
  ): Promise<void> => {
    try {
      // Send the logo by URL so Telegram fetches it from the Mini App host. This
      // keeps the webhook response fast — uploading the image through Render made
      // Telegram time out ("Read timeout expired") and retry the /start update.
      await ctx.replyWithPhoto(welcomePhotoUrl(config.miniAppUrl), {
        caption: m.start,
        parse_mode: "HTML",
        ...menuKeyboard(m, opts),
      });
    } catch (err) {
      // Never leave /start without a welcome if Telegram cannot fetch the photo.
      console.warn("[bot] welcome photo failed, sending text instead", err);
      await sendMenu(ctx, m, opts);
    }
  };

  /** Confirms phone registration, clears the one-time contact keyboard and restores the inline menu. */
  const confirmRegistered = async (ctx: Context, m: BotMessages, phone: string): Promise<void> => {
    await ctx.reply(m.registerDone(phone), { parse_mode: "HTML", ...Markup.removeKeyboard() });
    await ctx.reply(m.menuHint, {
      parse_mode: "HTML",
      ...menuKeyboard(m),
      link_preview_options: { is_disabled: true },
    });
  };

  const showWelcome = async (ctx: Context, m: BotMessages, telegramId?: number): Promise<void> => {
    try {
      await ctx.editMessageText(m.start, {
        parse_mode: "HTML",
        ...menuKeyboard(m, telegramId ? { withLanguage: true, telegramId } : {}),
        link_preview_options: { is_disabled: true },
      });
    } catch {
      await sendMenu(ctx, m, telegramId ? { withLanguage: true, telegramId } : {});
    }
  };

  const notifyAdminNewRequest = async (
    request: BotPaymentRequest,
    profile: BotProfile,
    m: BotMessages,
    fallbackPaymentMessage?: string,
  ): Promise<void> => {
    if (!config.supportChatId) return;
    const pasted = request.paymentMessage ?? fallbackPaymentMessage ?? null;
    const paymentMessage = pasted
      ? escapeHtml(truncateText(pasted, MAX_PAYMENT_MESSAGE_LENGTH))
      : undefined;
    const text = m.newRequestAdmin(
      m.kindLabels[request.kind],
      request.amount,
      m.methodLabels[request.method] ?? request.method,
      profile.firstName ?? "Player",
      request.phone,
      request.id.slice(0, 8),
      paymentMessage,
    );
    try {
      await bot.telegram.sendMessage(config.supportChatId, text, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      });
    } catch (err) {
      console.warn("[bot] could not notify admin chat", err);
    }
  };

  // ------------------------------------------------------------------ /start
  bot.start(async (ctx) => {
    const from = ctx.from;
    if (from) console.log(`[bot] /start from ${from.id} (@${from.username ?? "no-username"})`);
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
    pending.delete(from?.id ?? 0);
    await sendWelcomeMenu(ctx, m, from ? { withLanguage: created, telegramId: from.id } : {});
  });

  // -------------------------------------------------------- language switch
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
      await showWelcome(ctx, m, telegramId);
    } catch (err) {
      console.warn("[bot] language switch failed", err);
      await ctx.answerCbQuery(m.inviteUnavailable);
    }
  });

  // ------------------------------------------------------------ menu: home
  bot.action("menu:home", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    await ctx.answerCbQuery();
    pending.delete(from.id);
    const profile = await profileFor(from.id);
    await showWelcome(ctx, messages[langFor(profile, ctx)], from.id);
  });

  // ------------------------------------------------------------ menu: play
  bot.action("menu:play", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    await ctx.answerCbQuery();
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    if (!profile?.found) {
      await ctx.reply(m.notRegistered, { parse_mode: "HTML", ...registerOnlyKeyboard(m) });
      return;
    }
    if (!profile.registered) {
      await ctx.reply(m.notRegistered, { parse_mode: "HTML", ...registerOnlyKeyboard(m) });
      return;
    }
    await ctx.reply(m.playTitle, {
      parse_mode: "HTML",
      ...webAppKeyboard(m.playButton, menuUrl),
      link_preview_options: { is_disabled: true },
    });
  });

  // -------------------------------------------------------- menu: register
  bot.action("menu:register", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    await ctx.answerCbQuery();
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    if (profile?.phone) {
      await ctx.reply(m.registerAlready(profile.phone), { parse_mode: "HTML", ...backToMenuKeyboard(m) });
      return;
    }
    pending.set(from.id, { kind: "register", at: Date.now() });
    await ctx.reply(m.registerAsk, { parse_mode: "HTML", ...registerAskKeyboard(m) });
  });

  // -------------------------------------------------------- menu: balance
  bot.action("menu:balance", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    await ctx.answerCbQuery();
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    if (!profile?.found) {
      await ctx.reply(m.notRegistered, { parse_mode: "HTML", ...registerOnlyKeyboard(m) });
      return;
    }
    await ctx.reply(formatWallet(m, profile), { parse_mode: "HTML", ...backToMenuKeyboard(m) });
  });

  // -------------------------------------------------------- menu: deposit
  bot.action("menu:deposit", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    await ctx.answerCbQuery();
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    if (!profile?.found || !profile.registered) {
      await ctx.reply(m.notRegistered, { parse_mode: "HTML", ...registerOnlyKeyboard(m) });
      return;
    }
    // Telebirr is the only supported deposit method.
    await ctx.reply(m.depositTitle, {
      parse_mode: "HTML",
      ...Markup.inlineKeyboard([[Markup.button.callback(m.methodLabels.telebirr, "deposit:telebirr")]]),
      link_preview_options: { is_disabled: true },
    });
  });

  bot.action("deposit:telebirr", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    await ctx.answerCbQuery();
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    if (!profile?.found || !profile.registered) {
      await ctx.reply(m.notRegistered, { parse_mode: "HTML", ...registerOnlyKeyboard(m) });
      return;
    }
    const method = "telebirr" as const;
    const methodLabel = m.methodLabels[method];
    const info = await depositInfoFor();
    // Admin-edited values from the API win; env values keep the bot working until then.
    const account = (info?.accountPhone ?? "").trim() || config.telebirrNumber || "";
    if (!account) {
      await ctx.reply(m.depositNoAccount(methodLabel), { parse_mode: "HTML", ...backToMenuKeyboard(m) });
      return;
    }
    pending.set(from.id, { kind: "deposit_amount", method, at: Date.now() });
    // Step 1 after choosing Telebirr: ask for the deposit amount. The account
    // details are sent only after the player enters the amount (deposit_amount
    // text handler), and the pasted Telebirr confirmation completes the request.
    await ctx.reply(m.depositAskAmount);
  });

  // ------------------------------------------------------- menu: withdraw
  bot.action("menu:withdraw", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    await ctx.answerCbQuery();
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    if (!profile?.found || !profile.registered) {
      await ctx.reply(m.notRegistered, { parse_mode: "HTML", ...registerOnlyKeyboard(m) });
      return;
    }
    const played = profile.gamesPlayed ?? 0;
    const min = profile.minGamesForWithdraw ?? 10;
    if (played < min) {
      await ctx.reply(m.withdrawLocked(played, min), { parse_mode: "HTML", ...backToMenuKeyboard(m) });
      return;
    }
    // Only the Main Wallet (winnings) can be withdrawn; Play Wallet credit is for game entries.
    if ((profile.mainBalance ?? 0) <= 0) {
      await ctx.reply(m.withdrawNotEnough, { parse_mode: "HTML", ...backToMenuKeyboard(m) });
      return;
    }
    pending.delete(from.id);
    await ctx.reply(`${m.withdrawTitle}\n\n${m.withdrawChooseMethod}`, {
      parse_mode: "HTML",
      ...withdrawMethodKeyboard(m),
    });
  });

  bot.action("withdraw:telebirr", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    await ctx.answerCbQuery();
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    if (!profile?.found || !profile.registered) {
      await ctx.reply(m.notRegistered, { parse_mode: "HTML", ...registerOnlyKeyboard(m) });
      return;
    }
    const played = profile.gamesPlayed ?? 0;
    const min = profile.minGamesForWithdraw ?? 10;
    if (played < min) {
      await ctx.reply(m.withdrawLocked(played, min), { parse_mode: "HTML", ...backToMenuKeyboard(m) });
      return;
    }
    const available = Math.floor(profile.mainBalance ?? 0);
    if (available <= 0) {
      await ctx.reply(m.withdrawNotEnough, { parse_mode: "HTML", ...backToMenuKeyboard(m) });
      return;
    }
    pending.set(from.id, { kind: "withdraw_amount", at: Date.now() });
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => undefined);
    await ctx.reply(m.withdrawAskAmount(available), { parse_mode: "HTML", ...backToMenuKeyboard(m) });
  });

  bot.action("withdraw:cancel", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    await ctx.answerCbQuery();
    pending.delete(from.id);
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    await ctx
      .editMessageText(m.withdrawCancelled, {
        parse_mode: "HTML",
        ...backToMenuKeyboard(m),
      })
      .catch(async () => {
        await ctx.reply(m.withdrawCancelled, { parse_mode: "HTML", ...backToMenuKeyboard(m) });
      });
  });

  bot.action("withdraw:confirm", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    const action = pending.get(from.id);
    if (!action || action.kind !== "withdraw_confirm" || !isFresh(action.at)) {
      pending.delete(from.id);
      await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => undefined);
      await ctx.answerCbQuery(m.withdrawExpired, { show_alert: true });
      return;
    }
    await ctx.answerCbQuery();
    // Clear the pending confirmation before submitting so a double tap cannot
    // create two withdrawal requests.
    pending.delete(from.id);
    try {
      const created = await createPaymentRequest(config, {
        telegramId: from.id,
        kind: "withdrawal",
        method: "telebirr",
        amount: action.amount,
        phone: action.phone,
      });
      const userLang = profile?.language ?? detectLang(from.language_code);
      const userMessages = messages[userLang];
      const success = userMessages.withdrawCreated(action.amount, created.request.phone);
      await ctx
        .editMessageText(success, {
          parse_mode: "HTML",
          ...backToMenuKeyboard(userMessages),
        })
        .catch(async () => {
          await ctx.reply(success, { parse_mode: "HTML", ...backToMenuKeyboard(userMessages) });
        });
      const adminProfile = profile ?? (await profileFor(from.id));
      if (adminProfile?.found) await notifyAdminNewRequest(created.request, adminProfile, m);
    } catch (err) {
      await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => undefined);
      if (err instanceof BotApiError) {
        if (err.code === "INSUFFICIENT_FUNDS") {
          await ctx.reply(m.withdrawNotEnough, { parse_mode: "HTML", ...backToMenuKeyboard(m) });
          return;
        }
        if (err.code === "WITHDRAW_LOCKED") {
          const latest = await profileFor(from.id);
          await ctx.reply(
            m.withdrawLocked(latest?.gamesPlayed ?? 0, latest?.minGamesForWithdraw ?? 10),
            { parse_mode: "HTML", ...backToMenuKeyboard(m) },
          );
          return;
        }
      }
      await replyError(ctx, m, err);
    }
  });

  // --------------------------------------------------------- menu: invite
  bot.action("menu:invite", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    await ctx.answerCbQuery();
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    if (!profile?.found) {
      await ctx.reply(m.notRegistered, { parse_mode: "HTML", ...registerOnlyKeyboard(m) });
      return;
    }
    const code = profile.referralCode ?? "";
    const username = config.botUsername ?? bot.botInfo?.username;
    const referralPayload = `ref_${code}`;
    const link = username ? `https://t.me/${username}?start=${referralPayload}` : referralPayload;
    await ctx.reply(m.invite(code, link), {
      parse_mode: "HTML",
      ...webAppKeyboard(m.playButton, buildMiniAppUrl(config.miniAppUrl, referralPayload)),
      link_preview_options: { is_disabled: true },
    });
  });

  // ----------------------------------------------------- menu: instruction
  bot.action("menu:instruction", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    await ctx.answerCbQuery();
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    await ctx.reply(m.instruction, {
      parse_mode: "HTML",
      ...backToMenuKeyboard(m),
      link_preview_options: { is_disabled: true },
    });
  });

  // -------------------------------------------------------- menu: contact
  bot.action("menu:contact", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    await ctx.answerCbQuery();
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    const admin = config.adminUsername || config.supportContact?.replace(/^@/, "") || undefined;
    if (!admin) {
      await ctx.reply(m.contactMissing, { parse_mode: "HTML", ...backToMenuKeyboard(m) });
      return;
    }
    await ctx.reply(`${m.contactTitle}\n\n${m.contactLine(admin)}`, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
  });

  // ---------------------------------------------------------------- commands
  bot.help(async (ctx) => {
    const from = ctx.from;
    const profile = from ? await profileFor(from.id) : null;
    const m = messages[langFor(profile, ctx)];
    await ctx.reply(m.instruction, {
      parse_mode: "HTML",
      ...webAppKeyboard(m.playButton, menuUrl),
      link_preview_options: { is_disabled: true },
    });
  });

  bot.command("wallet", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    const m0 = messages[detectLang(from.language_code)];
    try {
      const profile = await fetchProfile(config, from.id);
      if (!profile.found) {
        await ctx.reply(m0.notRegistered, { parse_mode: "HTML", ...registerOnlyKeyboard(m0) });
        return;
      }
      const m = messages[profile.language ?? detectLang(from.language_code)];
      await ctx.reply(formatWallet(m, profile), { parse_mode: "HTML", ...backToMenuKeyboard(m) });
    } catch (err) {
      console.warn("[bot] /wallet failed", err);
      await ctx.reply(m0.inviteUnavailable);
    }
  });

  bot.command("language", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    await ctx.reply(m.languageTitle, { parse_mode: "HTML", ...languageKeyboard(m, from.id) });
  });

  bot.command("support", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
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
    const from = ctx.from;
    if (!from) return;
    const profile = await profileFor(from.id);
    const m = messages[langFor(profile, ctx)];
    if (!profile?.found) {
      await ctx.reply(m.inviteNotRegistered, { parse_mode: "HTML", ...webAppKeyboard(m.playButton, menuUrl) });
      return;
    }
    const code = profile.referralCode ?? "";
    const username = config.botUsername ?? bot.botInfo?.username;
    const referralPayload = `ref_${code}`;
    const link = username ? `https://t.me/${username}?start=${referralPayload}` : referralPayload;
    await ctx.reply(m.invite(code, link), {
      parse_mode: "HTML",
      ...webAppKeyboard(m.playButton, buildMiniAppUrl(config.miniAppUrl, referralPayload)),
      link_preview_options: { is_disabled: true },
    });
  });

  // ---------------------------------------------------------- admin commands
  bot.command("pending", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    const m = messages[detectLang(from.language_code)];
    try {
      const res = await adminListPending(config, from.id);
      if (res.requests.length === 0) {
        await ctx.reply(m.adminNoPending);
        return;
      }
      await ctx.reply(formatAdminPending(m, res.requests), { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
    } catch (err) {
      await replyError(ctx, m, err);
    }
  });

  bot.command("approve", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    const m = messages[detectLang(from.language_code)];
    const arg = (ctx.message?.text ?? "").trim().split(/\s+/)[1];
    if (!arg) {
      await ctx.reply(m.adminUsage, { parse_mode: "HTML" });
      return;
    }
    try {
      const res = await adminApprove(config, from.id, arg);
      const kindLabel = m.kindLabels[res.request.kind];
      await ctx.reply(
        m.adminApproved(kindLabel, res.request.amount, res.firstName, res.balance, res.playBalance ?? 0, res.mainBalance ?? 0),
        { parse_mode: "HTML" },
      );
      const um = messages[res.language ?? "en"];
      const notification =
        res.request.kind === "deposit" ? um.notifyDepositApproved(res.request.amount) : um.notifyWithdrawApproved(res.request.amount);
      if (res.telegramId) {
        await bot.telegram.sendMessage(res.telegramId, notification, { parse_mode: "HTML" }).catch(() => undefined);
      }
    } catch (err) {
      await replyError(ctx, m, err);
    }
  });

  bot.command("reject", async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    const m = messages[detectLang(from.language_code)];
    const parts = (ctx.message?.text ?? "").trim().split(/\s+/);
    const arg = parts[1];
    if (!arg) {
      await ctx.reply(m.adminUsage, { parse_mode: "HTML" });
      return;
    }
    const reason = parts.slice(2).join(" ") || undefined;
    try {
      const res = await adminReject(config, from.id, arg, reason);
      const kindLabel = m.kindLabels[res.request.kind];
      await ctx.reply(m.adminRejected(kindLabel, res.request.amount, res.firstName), { parse_mode: "HTML" });
      const um = messages[res.language ?? "en"];
      const notification =
        res.request.kind === "deposit"
          ? um.notifyDepositRejected(res.request.note)
          : um.notifyWithdrawRejected(res.request.note);
      if (res.telegramId) {
        await bot.telegram.sendMessage(res.telegramId, notification, { parse_mode: "HTML" }).catch(() => undefined);
      }
    } catch (err) {
      await replyError(ctx, m, err);
    }
  });

  // ------------------------------------------------- shared contact button
  bot.on("contact", async (ctx) => {
    const from = ctx.from;
    const contact = ctx.message?.contact;
    if (!from || !contact) return;
    const m = messages[detectLang(from.language_code)];
    const waiting = pending.get(from.id);
    if (!waiting || waiting.kind !== "register" || !isFresh(waiting.at)) return;
    if (contact.user_id !== from.id) {
      await ctx.reply(m.registerInvalid);
      return;
    }
    const phone = normalizePhoneInput(contact.phone_number);
    if (!phone) {
      await ctx.reply(m.registerInvalid);
      return;
    }
    pending.delete(from.id);
    try {
      await registerPhone(config, from.id, phone);
      await confirmRegistered(ctx, m, phone);
    } catch (err) {
      await replyError(ctx, m, err);
    }
  });

  // --------------------------------------------- pending inputs & fallback
  bot.on("text", async (ctx) => {
    const chatType = ctx.chat?.type;
    if (chatType !== "private") return;
    const from = ctx.from;
    if (!from) return;
    const text = ctx.message?.text ?? "";
    const m = messages[detectLang(from.language_code)];

    // Pending /support message.
    const supportAt = pendingSupport.get(from.id);
    if (supportAt !== undefined && isFresh(supportAt, SUPPORT_PENDING_TTL_MS) && !text.startsWith("/")) {
      pendingSupport.delete(from.id);
      if (!config.supportChatId) {
        await ctx.reply(m.supportFallback(config.supportContact ?? null), { parse_mode: "HTML" });
        return;
      }
      try {
        const name = [from.first_name, from.last_name].filter(Boolean).join(" ");
        const who = `${name} (@${from.username ?? "no-username"}) · id ${from.id}`;
        await bot.telegram.sendMessage(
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

    const action = pending.get(from.id);
    if (action && isFresh(action.at)) {
      if (action.kind === "register") {
        const phone = normalizePhoneInput(text);
        if (!phone) {
          await ctx.reply(m.registerInvalid);
          return;
        }
        pending.delete(from.id);
        try {
          await registerPhone(config, from.id, phone);
          await confirmRegistered(ctx, m, phone);
        } catch (err) {
          if (err instanceof BotApiError && err.code === "PHONE_TAKEN") {
            await ctx.reply(m.registerTaken);
            return;
          }
          await replyError(ctx, m, err);
        }
        return;
      }

      if (action.kind === "deposit_amount") {
        // Step 1: the player types the amount they want to deposit.
        const amount = parseWholeAmount(text);
        if (amount === null) {
          await ctx.reply(m.amountInvalid);
          return;
        }
        try {
          const info = await depositInfoFor();
          // Admin-edited values from the API win; env values keep the bot working until then.
          const account = (info?.accountPhone ?? "").trim() || config.telebirrNumber || "";
          const accountName = (info?.accountName ?? "").trim() || "JAH BINGO";
          const supportCandidate = (
            (info?.supportUsername ?? "").trim() ||
            config.adminUsername ||
            config.supportContact?.replace(/^@+/, "") ||
            config.botUsername ||
            ""
          )
            .replace(/^@+/, "")
            .trim();
          const supportUsername = /^[A-Za-z0-9_]{3,32}$/.test(supportCandidate) ? supportCandidate : "";
          if (!account) {
            pending.delete(from.id);
            await ctx.reply(m.depositNoAccount(m.methodLabels[action.method]), {
              parse_mode: "HTML",
              ...backToMenuKeyboard(m),
            });
            return;
          }
          pending.set(from.id, {
            kind: "deposit_confirm",
            method: action.method,
            amount,
            at: Date.now(),
          });
          // Step 2: after the amount is chosen, show the Telebirr account details.
          // No inline button here: the 👇 arrows point at the chat input box, where
          // the player pastes the payment confirmation message next.
          await ctx.reply(
            m.depositAccount(escapeHtml(account), escapeHtml(accountName), amount, supportUsername),
            {
              parse_mode: "HTML",
            },
          );
        } catch (err) {
          await replyError(ctx, m, err);
        }
        return;
      }

      if (action.kind === "deposit_confirm") {
        // Step 3: after paying, the player sends proof: the full Telebirr
        // confirmation message, the transaction ID, or the transaction link.
        if (!isPaymentProof(text)) {
          await ctx.reply(m.depositConfirmationInvalid);
          return;
        }
        pending.delete(from.id);
        try {
          const profile = await fetchProfile(config, from.id);
          const proof = truncateText(text.trim(), MAX_PAYMENT_MESSAGE_LENGTH);
          const created = await createPaymentRequest(config, {
            telegramId: from.id,
            kind: "deposit",
            method: action.method,
            // The amount chosen right after Telebirr is the deposit amount the
            // admin verifies against the attached proof of payment.
            amount: action.amount,
            paymentMessage: proof,
          });
          const userLang = profile.language ?? "en";
          const userMessages = messages[userLang];
          await ctx.reply(userMessages.depositCreated(action.amount, userMessages.methodLabels[action.method]), {
            parse_mode: "HTML",
            ...backToMenuKeyboard(userMessages),
          });
          if (profile.found) await notifyAdminNewRequest(created.request, profile, m, proof);
        } catch (err) {
          await replyError(ctx, m, err);
        }
        return;
      }

      if (action.kind === "withdraw_amount") {
        const amount = parseWholeAmount(text);
        if (amount === null) {
          await ctx.reply(m.withdrawAmountInvalid, { parse_mode: "HTML" });
          return;
        }
        try {
          const profile = await fetchProfile(config, from.id);
          if (!profile.found || !profile.registered) {
            pending.delete(from.id);
            await ctx.reply(m.notRegistered, { parse_mode: "HTML", ...registerOnlyKeyboard(m) });
            return;
          }
          const userMessages = messages[profile.language ?? detectLang(from.language_code)];
          const played = profile.gamesPlayed ?? 0;
          const min = profile.minGamesForWithdraw ?? 10;
          if (played < min) {
            pending.delete(from.id);
            await ctx.reply(userMessages.withdrawLocked(played, min), {
              parse_mode: "HTML",
              ...backToMenuKeyboard(userMessages),
            });
            return;
          }
          // Withdrawals are paid from the Main Wallet only.
          const available = Math.floor(profile.mainBalance ?? 0);
          if (available <= 0) {
            pending.delete(from.id);
            await ctx.reply(userMessages.withdrawNotEnough, {
              parse_mode: "HTML",
              ...backToMenuKeyboard(userMessages),
            });
            return;
          }
          if (amount > available) {
            await ctx.reply(userMessages.withdrawAmountTooHigh(available), { parse_mode: "HTML" });
            return;
          }
          pending.set(from.id, { kind: "withdraw_phone", amount, at: Date.now() });
          await ctx.reply(userMessages.withdrawAskPhone(amount), {
            parse_mode: "HTML",
            ...backToMenuKeyboard(userMessages),
          });
        } catch (err) {
          await replyError(ctx, m, err);
        }
        return;
      }

      if (action.kind === "withdraw_phone") {
        const phone = normalizePhoneInput(text);
        if (!phone) {
          await ctx.reply(m.withdrawPhoneInvalid);
          return;
        }
        try {
          const profile = await fetchProfile(config, from.id);
          if (!profile.found || !profile.registered) {
            pending.delete(from.id);
            await ctx.reply(m.notRegistered, { parse_mode: "HTML", ...registerOnlyKeyboard(m) });
            return;
          }
          const userMessages = messages[profile.language ?? detectLang(from.language_code)];
          const played = profile.gamesPlayed ?? 0;
          const min = profile.minGamesForWithdraw ?? 10;
          if (played < min) {
            pending.delete(from.id);
            await ctx.reply(userMessages.withdrawLocked(played, min), {
              parse_mode: "HTML",
              ...backToMenuKeyboard(userMessages),
            });
            return;
          }
          // Withdrawals are paid from the Main Wallet only.
          const available = Math.floor(profile.mainBalance ?? 0);
          if (available <= 0) {
            pending.delete(from.id);
            await ctx.reply(userMessages.withdrawNotEnough, {
              parse_mode: "HTML",
              ...backToMenuKeyboard(userMessages),
            });
            return;
          }
          // The Main Wallet balance could have changed while the player was typing.
          if (action.amount > available) {
            pending.delete(from.id);
            await ctx.reply(userMessages.withdrawAmountTooHigh(available), {
              parse_mode: "HTML",
              ...backToMenuKeyboard(userMessages),
            });
            return;
          }
          const enteredPhone = text.trim();
          pending.set(from.id, {
            kind: "withdraw_confirm",
            amount: action.amount,
            phone,
            enteredPhone,
            at: Date.now(),
          });
          await ctx.reply(userMessages.withdrawConfirm(action.amount, escapeHtml(enteredPhone)), {
            parse_mode: "HTML",
            ...withdrawConfirmKeyboard(userMessages),
          });
        } catch (err) {
          await replyError(ctx, m, err);
        }
        return;
      }

      if (action.kind === "withdraw_confirm") {
        // Resend the confirmation; it can only be submitted through its buttons.
        await ctx.reply(m.withdrawConfirm(action.amount, escapeHtml(action.enteredPhone)), {
          parse_mode: "HTML",
          ...withdrawConfirmKeyboard(m),
        });
        return;
      }
    }

    await ctx.reply(m.fallback, {
      parse_mode: "HTML",
      ...menuKeyboard(m),
      link_preview_options: { is_disabled: true },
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
