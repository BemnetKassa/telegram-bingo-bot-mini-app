export type BotLang = "en" | "am";

export function detectLang(languageCode?: string): BotLang {
  return languageCode?.toLowerCase().startsWith("am") ? "am" : "en";
}

interface BotMessages {
  playButton: string;
  start: string;
  help: string;
  inviteNotRegistered: string;
  invite: (code: string, link: string) => string;
  inviteUnavailable: string;
  fallback: string;
  commands: { start: string; help: string; invite: string };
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
    "/invite — get your personal invite link",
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
  commands: { start: "Open the game", help: "How to play", invite: "Get your invite link" },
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
    "/invite — የግል የግብዣ ማገናኛዎን ያግኙ",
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
  commands: { start: "ጨዋታውን ይክፈቱ", help: "እንዴት እንደሚጫወቱ", invite: "የግብዣ ማገናኛ ያግኙ" },
};

export const messages: Record<BotLang, BotMessages> = { en, am };
