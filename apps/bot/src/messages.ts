export type BotLang = "en" | "am";

export function detectLang(languageCode?: string): BotLang {
  return languageCode?.toLowerCase().startsWith("am") ? "am" : "en";
}

export interface BotMessages {
  playButton: string;
  start: string;
  help: string;
  inviteNotRegistered: string;
  invite: (code: string, link: string) => string;
  inviteUnavailable: string;
  fallback: string;
  // /wallet
  walletTitle: string;
  balanceLabel: (balance: number) => string;
  recentLabel: string;
  noActivity: string;
  unknownLedger: string;
  ledgerLabels: Record<string, string>;
  // /language
  languageTitle: string;
  languageButtons: { en: string; am: string };
  languageSaved: { en: string; am: string };
  // /support
  supportTitle: string;
  supportPrompt: string;
  supportSent: string;
  supportUnavailable: string;
  supportFallback: (contact: string | null) => string;
  commands: {
    start: string;
    help: string;
    invite: string;
    wallet: string;
    language: string;
    support: string;
  };
}

const en: BotMessages = {
  playButton: "🎱 Play Bingo",
  start: [
    "🎱 <b>Welcome to Bingo!</b>",
    "",
    "Play live 75-ball bingo against other players — fast rooms, provably fair rounds and play-money coins you can top up for free every day.",
    "",
    "• Free starting coins when you join",
    "• Free daily bonus",
    "• Rooms for every budget",
    "",
    "Tap the button below to open the game. See you at the tables!",
  ].join("\n"),
  help: [
    "❓ <b>How to play</b>",
    "",
    "1. Pick a room and choose 1–4 cards (each card costs the room's card price).",
    "2. When the round starts, numbers are called automatically and marked cells light up on your cards.",
    "3. Complete any row, column or diagonal and tap <b>BINGO! Line</b> to win the line prize.",
    "4. Fill your whole card and tap <b>BINGO! Full house</b> to win the main prize and end the round.",
    "",
    "<i>Claims are checked by the server — claiming before you really have a line is rejected.</i>",
    "",
    "<b>Commands</b>",
    "/start — open the game",
    "/wallet — check your coin balance",
    "/invite — get your personal invite link",
    "/language — switch between English and አማርኛ",
    "/support — contact support",
    "/help — this message",
  ].join("\n"),
  inviteNotRegistered: [
    "🤝 <b>Invite friends</b>",
    "",
    "Open the game once first, then come back and use /invite to get your personal invite link.",
  ].join("\n"),
  invite: (code, link) =>
    [
      "🤝 <b>Invite friends</b>",
      "",
      "Share your personal link. You earn a bonus when a friend opens the game through it and finishes their first paid round.",
      "",
      `Your code: <code>${code}</code>`,
      `<code>${link}</code>`,
    ].join("\n"),
  inviteUnavailable: "⚠️ Could not reach the game server right now. Please try again in a moment.",
  fallback: "Type /help to see how to play, or tap the button below to open the game.",
  walletTitle: "💰 <b>Your wallet</b>",
  balanceLabel: (balance) => `Balance: <b>${balance.toLocaleString("en-US")}</b> coins`,
  recentLabel: "<b>Recent activity</b>",
  noActivity: "No transactions yet.",
  unknownLedger: "Transaction",
  ledgerLabels: {
    signup_grant: "Welcome bonus",
    daily_bonus: "Daily bonus",
    buy_in: "Room entry",
    card_purchase: "Card purchase",
    line_win: "Line win",
    full_house_win: "Full house win",
    referral_bonus: "Referral bonus",
    admin_credit: "Admin credit",
    admin_debit: "Admin debit",
    refund: "Refund",
  },
  languageTitle: "🌐 <b>Choose your language</b>",
  languageButtons: { en: "🇬🇧 English", am: "🇪🇹 አማርኛ" },
  languageSaved: { en: "✅ Language set to English.", am: "✅ ቋንቋ ወደ አማርኛ ተቀይሯል።" },
  supportTitle: "🛟 <b>Support</b>",
  supportPrompt: "Send your question or problem in your next message and our team will look into it.",
  supportSent: "✅ Your message has been sent to support. We will reply here as soon as possible.",
  supportUnavailable: "⚠️ Support could not be reached right now. Please try again in a moment.",
  supportFallback: (contact) =>
    contact
      ? ["🛟 <b>Support</b>", "", `Contact us at ${contact} and we will help you as soon as possible.`].join("\n")
      : ["🛟 <b>Support</b>", "", "Support is not configured yet. Please try again later."].join("\n"),
  commands: {
    start: "Open the game",
    help: "How to play",
    invite: "Get your invite link",
    wallet: "Coin balance & activity",
    language: "Change language",
    support: "Contact support",
  },
};

const am: BotMessages = {
  playButton: "🎱 ቢንጎ ተጫወት",
  start: [
    "🎱 <b>እንኳን ወደ ቢንጎ በደህና መጡ!</b>",
    "",
    "ከሌሎች ተጫዋቾች ጋር የቀጥታ 75-ኳስ ቢንጎ ይጫወቱ — ፈጣን ክፍሎች፣ በማረጋገጥ የሚቻል ፍትሃዊ ዙሮች እና በየቀኑ በነጻ የሚጨመሩ የጨዋታ ሳንቲሞች።",
    "",
    "• ሲቀላቀሉ ነጻ የመጀመሪያ ሳንቲሞች",
    "• ነጻ የቀን ጉርሻ",
    "• ለሁሉም በጀት የሚስማሙ ክፍሎች",
    "",
    "ጨዋታውን ለመክፈት ከታች ያለውን ቁልፍ ይጫኑ።",
  ].join("\n"),
  help: [
    "❓ <b>እንዴት እንደሚጫወቱ</b>",
    "",
    "1. ክፍል ይምረጡ እና ከ1–4 ካርዶች ይምረጡ (እያንዳንዱ ካርድ የክፍሉን ዋጋ ያስከፍላል)።",
    "2. ዙሩ ሲጀምር ቁጥሮች በራሳቸው ይጠራሉ፣ የተጠሩት ቁጥሮች በካርድዎ ላይ ይበሩላሉ።",
    "3. ማንኛውንም ረድፍ፣ አምድ ወይም ዲያጎናል ሞልተው <b>ቢንጎ! መስመር</b> ን ይጫኑ።",
    "4. ሙሉ ካርድዎን ሞልተው <b>ቢንጎ! ሙሉ ቤት</b> ን ይጫኑ።",
    "",
    "<i>ጥያቄዎች በሰርቨር ይረጋገጣሉ — መስመር ሳይሞላ ማረጋገጥ አይቻልም።</i>",
    "",
    "<b>ትዕዛዞች</b>",
    "/start — ጨዋታውን ይክፈቱ",
    "/wallet — የሳንቲም ቀሪ ሂሳብዎን ይመልከቱ",
    "/invite — የግል የግብዣ ማገናኛዎን ያግኙ",
    "/language — በእንግሊዝኛ እና በአማርኛ ይቀይሩ",
    "/support — ድጋፍ ያግኙ",
    "/help — ይህ መልእክት",
  ].join("\n"),
  inviteNotRegistered: [
    "🤝 <b>ጓደኞችን ጋብዝ</b>",
    "",
    "መጀመሪያ ጨዋታውን አንድ ጊዜ ይክፈቱ፣ ከዚያ ተመልሰው /invite በመጠቀም የግል የግብዣ ማገናኛዎን ያግኙ።",
  ].join("\n"),
  invite: (code, link) =>
    [
      "🤝 <b>ጓደኞችን ጋብዝ</b>",
      "",
      "የግል ማገናኛዎን ያጋሩ። ጓደኛዎ በእሱ በኩል ጨዋታውን ከፍቶ የመጀመሪያ የሚከፈልበትን ዙር ሲጨርስ ጉርሻ ያገኛሉ።",
      "",
      `ኮድዎ: <code>${code}</code>`,
      `<code>${link}</code>`,
    ].join("\n"),
  inviteUnavailable: "⚠️ አሁን የጨዋታ ሰርቨሩን ማግኘት አልተቻለም። እባክዎ ትንሽ ቆይተው እንደገና ይሞክሩ።",
  fallback: "/help ብለው እንዴት እንደሚጫወቱ ይመልከቱ፣ ወይም ጨዋታውን ለመክፈት ከታች ያለውን ቁልፍ ይጫኑ።",
  walletTitle: "💰 <b>የእርስዎ ቦርሳ</b>",
  balanceLabel: (balance) => `ቀሪ ሂሳብ: <b>${balance.toLocaleString("en-US")}</b> ሳንቲሞች`,
  recentLabel: "<b>የቅርብ ግብይቶች</b>",
  noActivity: "እስካሁን ምንም ግብይት የለም።",
  unknownLedger: "ግብይት",
  ledgerLabels: {
    signup_grant: "የእንኳን ደህና መጡ ጉርሻ",
    daily_bonus: "የቀን ጉርሻ",
    buy_in: "የክፍል መግቢያ",
    card_purchase: "የካርድ ግዢ",
    line_win: "የመስመር ድል",
    full_house_win: "የሙሉ ቤት ድል",
    referral_bonus: "የግብዣ ጉርሻ",
    admin_credit: "የአስተዳዳሪ ክሬዲት",
    admin_debit: "የአስተዳዳሪ ዴቢት",
    refund: "ተመላሽ",
  },
  languageTitle: "🌐 <b>ቋንቋ ይምረጡ</b>",
  languageButtons: { en: "🇬🇧 English", am: "🇪🇹 አማርኛ" },
  languageSaved: { en: "✅ Language set to English.", am: "✅ ቋንቋ ወደ አማርኛ ተቀይሯል።" },
  supportTitle: "🛟 <b>ድጋፍ</b>",
  supportPrompt: "ጥያቄዎን ወይም ችግርዎን በሚቀጥለው መልእክት ይጻፉ፣ ቡድናችን ይመለከተዋል።",
  supportSent: "✅ መልእክትዎ ለድጋፍ ቡድኑ ተልኳል። በተቻለ ፍጥነት እንመልስልዎታለን።",
  supportUnavailable: "⚠️ አሁን ድጋፍ ማግኘት አልተቻለም። እባክዎ ትንሽ ቆይተው እንደገና ይሞክሩ።",
  supportFallback: (contact) =>
    contact
      ? ["🛟 <b>ድጋፍ</b>", "", `በ${contact} ያግኙን፣ በተቻለ ፍጥነት እንረዳዎታለን።`].join("\n")
      : ["🛟 <b>ድጋፍ</b>", "", "ድጋፍ ገና አልተዋቀረም። እባክዎ ቆይተው እንደገና ይሞክሩ።"].join("\n"),
  commands: {
    start: "ጨዋታውን ይክፈቱ",
    help: "እንዴት እንደሚጫወቱ",
    invite: "የግብዣ ማገናኛ ያግኙ",
    wallet: "ቀሪ ሂሳብ እና ግብይቶች",
    language: "ቋንቋ ይቀይሩ",
    support: "ድጋፍ ያግኙ",
  },
};

export const messages: Record<BotLang, BotMessages> = { en, am };
