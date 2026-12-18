import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";
import { createBot } from "./bot";
import { loadBotConfig } from "./config";
import { messages } from "./messages";

// Load the repo-root .env regardless of the workspace the process starts in.
const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
loadDotenv({ path: resolve(rootDir, ".env"), quiet: true });

async function main(): Promise<void> {
  const config = loadBotConfig(process.env);
  const bot = createBot(config);

  // Publish the command menu (EN + AM) for private chats.
  try {
    for (const lang of ["en", "am"] as const) {
      const c = messages[lang].commands;
      await bot.telegram.setMyCommands(
        [
          { command: "start", description: c.start },
          { command: "wallet", description: c.wallet },
          { command: "invite", description: c.invite },
          { command: "language", description: c.language },
          { command: "support", description: c.support },
          { command: "help", description: c.help },
        ],
        { scope: { type: "all_private_chats" }, language_code: lang },
      );
    }
  } catch (err) {
    console.warn("[bot] could not set command menu", err);
  }

  // Open the Mini App straight from the chat menu button (needs HTTPS).
  if (config.miniAppUrl.startsWith("https://")) {
    try {
      await bot.telegram.setChatMenuButton({
        menuButton: {
          type: "web_app",
          text: messages.en.playButton.slice(0, 64),
          web_app: { url: config.miniAppUrl },
        },
      });
    } catch (err) {
      console.warn("[bot] could not set the chat menu button", err);
    }
  }

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`[bot] ${signal} received, stopping`);
    bot.stop(signal);
  };
  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));

  const onLaunch = () => {
    const who = bot.botInfo?.username ? `@${bot.botInfo.username}` : "(unknown username)";
    if (config.webhook) {
      console.log(
        `[bot] ${who} started in webhook mode (public ${config.webhook.domain}${config.webhook.path ?? ""}, local port ${config.webhook.port})`,
      );
    } else {
      console.log(`[bot] ${who} started in long-polling mode`);
    }
  };

  if (config.webhook) {
    await bot.launch(
      {
        webhook: {
          domain: config.webhook.domain,
          path: config.webhook.path,
          port: config.webhook.port,
          secretToken: config.webhook.secretToken,
        },
      },
      onLaunch,
    );
  } else {
    await bot.launch(onLaunch);
  }
}

main().catch((err) => {
  console.error("[bot] failed to start", err);
  process.exit(1);
});
