import type { AppConfig } from "../config";

type Lang = "en" | "am";

function normalizeLang(lang?: string | null): Lang {
  return (lang ?? "").toLowerCase().startsWith("am") ? "am" : "en";
}

/**
 * Player-facing Telegram confirmation for a payment request decision.
 * Mirrors the copy the bot sends for its /approve and /reject commands.
 */
export function paymentDecisionMessage(
  kind: "deposit" | "withdrawal",
  decision: "approved" | "rejected",
  amount: number,
  reason: string | null,
  lang?: string | null,
): string {
  const en = normalizeLang(lang) === "en";
  const formatted = amount.toLocaleString("en-US");

  if (kind === "deposit") {
    if (decision === "approved") {
      return en
        ? `✅ Your deposit of ${formatted} ETB via Telebirr was confirmed and credited to your Play Wallet.`
        : `✅ የ${formatted} ብር በቴሌብር ማስገቢያዎ ተረጋግጧል። ወደ ቦርሳዎ ተጨምሯል።`;
    }
    return en
      ? `❌ Your deposit request was rejected.${reason ? `\nReason: ${reason}` : ""}`
      : `❌ የማስገቢያ ጥያቄዎ ተቀባይነት አላገኘም።${reason ? `\nምክንያት: ${reason}` : ""}`;
  }

  if (decision === "approved") {
    return en
      ? `✅ Your withdrawal of ${formatted} ETB was approved.`
      : `✅ የ${formatted} ብር ማውጣት ጥያቄዎ ተፈቅዷል።`;
  }
  return en
    ? `❌ Your withdrawal request was rejected.${reason ? `\nReason: ${reason}` : ""}`
    : `❌ የማውጣት ጥያቄዎ ተቀባይነት አላገኘም።${reason ? `\nምክንያት: ${reason}` : ""}`;
}

/** Sends a Telegram message through the Bot API. Never throws; failures are logged. */
export async function sendTelegramMessage(config: AppConfig, telegramId: number, text: string): Promise<boolean> {
  if (!config.botToken || !Number.isFinite(telegramId) || telegramId <= 0) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${config.botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: telegramId, text }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.warn(`[api] telegram notification failed (${res.status}): ${detail.slice(0, 200)}`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("[api] telegram notification error:", err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** Notifies the player who owns a payment request about approve/reject. */
export async function notifyPaymentDecision(
  config: AppConfig,
  params: { telegramId: number; language?: string | null; kind: "deposit" | "withdrawal"; decision: "approved" | "rejected"; amount: number; reason?: string | null },
): Promise<void> {
  const text = paymentDecisionMessage(params.kind, params.decision, params.amount, params.reason ?? null, params.language);
  await sendTelegramMessage(config, params.telegramId, text);
}
