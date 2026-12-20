export interface WebhookConfig {
  domain: string;
  path?: string;
  port: number;
  secretToken?: string;
}

export interface BotConfig {
  botToken: string;
  botUsername?: string;
  miniAppUrl: string;
  apiBaseUrl: string;
  supportChatId?: string;
  supportContact?: string;
  adminUsername?: string;
  telebirrNumber?: string;
  cbebirrNumber?: string;
  webhook?: WebhookConfig;
  nodeEnv: string;
}

function trimEnv(v: string | undefined): string {
  return (v ?? "").trim();
}

export function loadBotConfig(env: NodeJS.ProcessEnv = process.env): BotConfig {
  const nodeEnv = trimEnv(env.NODE_ENV) || "development";
  const botToken = trimEnv(env.BOT_TOKEN);
  if (!botToken || !/^\d+:[A-Za-z0-9_-]+$/.test(botToken)) {
    throw new Error("BOT_TOKEN is missing or invalid (expected the token issued by @BotFather)");
  }

  const miniRaw = trimEnv(env.MINI_APP_URL);
  if (!miniRaw) throw new Error("MINI_APP_URL is required (public URL of the deployed Mini App)");
  let mini: URL;
  try {
    mini = new URL(miniRaw);
  } catch {
    throw new Error("MINI_APP_URL must be a valid absolute URL");
  }
  if (mini.protocol !== "https:" && nodeEnv === "production") {
    throw new Error("MINI_APP_URL must use HTTPS in production");
  }

  const apiBaseUrl = (trimEnv(env.API_BASE_URL) || "http://localhost:4000").replace(/\/+$/, "");

  let webhook: WebhookConfig | undefined;
  const webhookRaw = trimEnv(env.BOT_WEBHOOK_URL);
  if (webhookRaw) {
    let u: URL;
    try {
      u = new URL(webhookRaw);
    } catch {
      throw new Error("BOT_WEBHOOK_URL must be a valid absolute URL");
    }
    // Prefer BOT_WEBHOOK_PORT, then the platform-injected PORT (e.g. Render), then the local default.
    const port = Number(trimEnv(env.BOT_WEBHOOK_PORT) || trimEnv(env.PORT) || "3001");
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error("BOT_WEBHOOK_PORT must be a valid TCP port");
    }
    webhook = {
      domain: u.hostname,
      path: u.pathname && u.pathname !== "/" ? u.pathname : undefined,
      port,
      secretToken: trimEnv(env.BOT_WEBHOOK_SECRET) || undefined,
    };
  }

  return {
    botToken,
    botUsername: trimEnv(env.BOT_USERNAME) || undefined,
    miniAppUrl: mini.toString(),
    apiBaseUrl,
    supportChatId: trimEnv(env.SUPPORT_CHAT_ID) || undefined,
    supportContact: trimEnv(env.SUPPORT_CONTACT) || undefined,
    adminUsername: trimEnv(env.ADMIN_USERNAME).replace(/^@/, "") || undefined,
    telebirrNumber: trimEnv(env.TELEBIRR_NUMBER) || undefined,
    cbebirrNumber: trimEnv(env.CBEBIRR_NUMBER) || undefined,
    webhook,
    nodeEnv,
  };
}
