import "dotenv/config";
import { createBot } from "./bot";
import { loadBotConfig } from "./config";
import { messages } from "./messages";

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
          { command: "help", description: c.help },
          { command: "invite", description: c.invite },
        ],
        { scope: { type: "all_private_chats" }, language_code: lang },
      );
    }
  } catch (err) {
    console.warn("[bot] could not set command menu", err);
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
