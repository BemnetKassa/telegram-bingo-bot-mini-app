export type BotLang = "en" | "am";

export function detectLang(languageCode?: string): BotLang {
  return languageCode?.toLowerCase().startsWith("am") ? "am" : "en";
}

export interface BotMessages {
  playButton: string;
  start: string;
  menuHint: string;
  btn: {
    play: string;
    register: string;
    balance: string;
    deposit: string;
    support: string;
    instruction: string;
    invite: string;
    withdraw: string;
    home: string;
  };
  commands: {
    start: string;
    help: string;
    invite: string;
    wallet: string;
    language: string;
    support: string;
  };
  inviteNotRegistered: string;
  invite: (code: string, link: string) => string;
  inviteUnavailable: string;
  fallback: string;
  // registration
  registerTitle: string;
  registerAsk: string;
  shareContactButton: string;
  registerInvalid: string;
  registerDone: (phone: string) => string;
  registerAlready: (phone: string) => string;
  registerTaken: string;
  notRegistered: string;
  registerButton: string;
  // play
  playTitle: string;
  // wallet / balance
  walletTitle: string;
  balanceLabel: (playBalance: number, mainBalance: number) => string;
  phoneLine: (phone: string) => string;
  gamesLine: (played: number, min: number) => string;
  recentLabel: string;
  noActivity: string;
  unknownLedger: string;
  ledgerLabels: Record<string, string>;
  // deposit
  depositTitle: string;
  depositChoose: string;
  methodLabels: { telebirr: string; cbebirr: string; manual: string };
  depositAccount: (phone: string, accountName: string, amount: number, supportUsername: string) => string;
  depositNoAccount: (methodLabel: string) => string;
  depositAskAmount: string;
  amountInvalid: string;
  depositConfirmationInvalid: string;
  depositCreated: (amount: number, methodLabel: string) => string;
  // withdraw
  withdrawTitle: string;
  withdrawLocked: (played: number, min: number) => string;
  withdrawChooseMethod: string;
  withdrawTelebirrButton: string;
  withdrawCancelButton: string;
  withdrawConfirmButton: string;
  withdrawAskAmount: (available: number) => string;
  withdrawAmountInvalid: string;
  withdrawAmountTooHigh: (available: number) => string;
  withdrawAskPhone: (amount: number) => string;
  withdrawPhoneInvalid: string;
  withdrawConfirm: (amount: number, phone: string) => string;
  withdrawCancelled: string;
  withdrawExpired: string;
  withdrawCreated: (amount: number, phone: string) => string;
  withdrawNotEnough: string;
  // instruction
  instruction: string;
  // contact / support
  contactTitle: string;
  contactLine: (admin: string) => string;
  contactMissing: string;
  supportTitle: string;
  supportPrompt: string;
  supportSent: string;
  supportUnavailable: string;
  supportFallback: (contact: string | null) => string;
  // language
  languageTitle: string;
  languageButtons: { en: string; am: string };
  languageSaved: { en: string; am: string };
  // admin
  adminOnly: string;
  adminPendingTitle: string;
  adminNoPending: string;
  adminApproved: (
    kindLabel: string,
    amount: number,
    name: string,
    balance: number,
    playBalance: number,
    mainBalance: number,
  ) => string;
  adminRejected: (kindLabel: string, amount: number, name: string) => string;
  adminUsage: string;
  kindLabels: { deposit: string; withdrawal: string };
  requestNotFound: string;
  requestAmbiguous: string;
  adminPendingLine: (
    index: number,
    kindLabel: string,
    amount: number,
    methodLabel: string,
    name: string,
    phone: string,
    shortId: string,
    paymentMessage?: string,
  ) => string;
  newRequestAdmin: (
    kindLabel: string,
    amount: number,
    methodLabel: string,
    name: string,
    phone: string,
    shortId: string,
    paymentMessage?: string,
  ) => string;
  notifyDepositApproved: (amount: number) => string;
  notifyDepositRejected: (reason: string | null) => string;
  notifyWithdrawApproved: (amount: number) => string;
  notifyWithdrawRejected: (reason: string | null) => string;
}

const en: BotMessages = {
  playButton: "🎱 Play JAH BINGO",
  start: [
    "🎱 <b>Welcome to JAH BINGO!</b>",
    "",
    "Play live 75-ball bingo against other players — register with your phone number, top up via Telebirr, and win ETB.",
    "",
    "Choose an option below:",
  ].join("\n"),
  menuHint: "Choose an option from the menu below.",
  btn: {
    play: "🎮 Play",
    register: "📝 Register",
    balance: "💰 Check Balance",
    deposit: "💳 Deposit",
    support: "☎️ Contact Support",
    instruction: "❓ Instruction",
    invite: "🏆 Invite",
    withdraw: "💸 Withdraw",
    home: "🏠 Menu",
  },
  commands: {
    start: "Open the game menu",
    help: "How to play",
    invite: "Get your invite link",
    wallet: "ETB balance & activity",
    language: "Change language",
    support: "Contact support",
  },
  inviteNotRegistered: [
    "🤝 <b>Invite friends</b>",
    "",
    "Open the game once first, then come back and use /invite to get your personal invite link.",
  ].join("\n"),
  invite: (code, link) =>
    [
      "🏆 <b>Invite friends</b>",
      "",
      "Share your personal link. You earn a bonus when a friend opens the game through it and finishes their first paid round.",
      "",
      `Your code: <code>${code}</code>`,
      `<code>${link}</code>`,
    ].join("\n"),
  inviteUnavailable: "⚠️ Could not reach the game server right now. Please try again in a moment.",
  fallback: "Choose an option from the menu or type /start.",
  registerTitle: "📝 <b>Register</b>",
  registerAsk: [
    "📝 <b>Register</b>",
    "",
    "Send your phone number (for example 0912345678) or tap the button below to share it.",
  ].join("\n"),
  shareContactButton: "📱 Share my phone number",
  registerInvalid: "⚠️ Enter a valid Ethiopian phone number like 09xxxxxxxx.",
  registerDone: (phone) => `✅ Registered with ${phone}. You can now deposit and play.`,
  registerAlready: (phone) => `✅ You are already registered with ${phone}.`,
  registerTaken: "⚠️ This phone number is already registered.",
  notRegistered: "📝 You need to register with your phone number first.",
  registerButton: "📝 Register",
  playTitle: "🎮 <b>Play</b>\n\nTap the button below to open the game.",
  walletTitle: "💰 <b>Your wallets</b>",
  balanceLabel: (playBalance, mainBalance) =>
    [
      `🎮 Play Wallet: <b>${playBalance.toLocaleString("en-US")}</b> ETB`,
      `🏦 Main Wallet: <b>${mainBalance.toLocaleString("en-US")}</b> ETB`,
      "<i>Deposits and bonuses go to your Play Wallet and are used for game entries. Winnings go to your Main Wallet and can be withdrawn once you meet the requirements.</i>",
    ].join("\n"),
  phoneLine: (phone) => `Phone: ${phone}`,
  gamesLine: (played, min) => `Games played: ${played} (need ${min} to withdraw)`,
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
    deposit: "Deposit",
    withdrawal: "Withdrawal",
    refund: "Refund",
  },
  depositTitle: "💳 <b>Deposit via Telebirr</b>",
  depositChoose: "Deposit via Telebirr:",
  methodLabels: { telebirr: "Telebirr", cbebirr: "CBE Birr", manual: "Manual" },
  depositAccount: (phone, accountName, amount, supportUsername) =>
    [
      "የሚያጋጥማቹ የክፍያ ችግር:",
      ...(supportUsername
        ? [`Support: <a href="https://t.me/${supportUsername}">@${supportUsername}</a>`]
        : []),
      `ያስገቡትን ${amount.toLocaleString("en-US")} ብር ከታች ባለው ቁጥር ይላኩ`,
      `Phone: <code>${phone}</code>`,
      `Name: ${accountName}`,
      "",
      "የከፈሉበትን አጭር የጹሁፍ መልዕክት(message) copy በማድረግ እዚ ላይ Past አድርገው ያስገቡና ይላኩት👇👇👇",
    ].join("\n"),
  depositNoAccount: (methodLabel) => `⚠️ The demo ${methodLabel} account is not configured yet. Please contact support.`,
  depositAskAmount: "ማስገባት የሚፈልጉትን መጠን ከ 10 ብር ጀምሮ ያስገቡ።",
  amountInvalid: "⚠️ Enter a valid whole Birr amount.",
  depositConfirmationInvalid: "⚠️ Paste your Telebirr payment message, transaction ID, or transaction link.",
  depositCreated: (amount, methodLabel) =>
    `✅ Deposit request of ${amount.toLocaleString("en-US")} ETB via ${methodLabel} received. Your Play Wallet will be credited once an admin confirms it.`,
  withdrawTitle: "💸 <b>Withdraw</b>",
  withdrawLocked: (played, min) =>
    `❌ New players must play at least ${min} games before withdrawing.\n\nGames played: ${played}/${min}`,
  withdrawChooseMethod: "Choose a withdrawal method:",
  withdrawTelebirrButton: "📱 Telebirr",
  withdrawCancelButton: "❌ Cancel",
  withdrawConfirmButton: "✅ Confirm Withdrawal",
  withdrawAskAmount: (available) =>
    [
      "💵 <b>Withdrawal amount</b>",
      "",
      "Enter how much you want to withdraw in ETB (whole number).",
      `Available Main Wallet balance: <b>${available.toLocaleString("en-US")}</b> ETB`,
      "",
      "<i>Only your Main Wallet can be withdrawn. Play Wallet balance stays for game entries.</i>",
    ].join("\n"),
  withdrawAmountInvalid: "⚠️ Enter a valid whole ETB amount.",
  withdrawAmountTooHigh: (available) =>
    `⚠️ You can withdraw at most <b>${available.toLocaleString("en-US")}</b> ETB from your Main Wallet.`,
  withdrawAskPhone: (amount) =>
    `📱 Enter the Telebirr phone number where you want to receive your ${amount.toLocaleString("en-US")} ETB withdrawal.`,
  withdrawPhoneInvalid: "⚠️ Enter a valid Telebirr phone number like 09xxxxxxxx.",
  withdrawConfirm: (amount, phone) =>
    [
      "💸 <b>Confirm withdrawal</b>",
      "",
      `Withdrawal amount: <b>${amount.toLocaleString("en-US")}</b> ETB`,
      "From: Main Wallet",
      `Telebirr number: <code>${phone}</code>`,
      "",
      "Please confirm the details above.",
    ].join("\n"),
  withdrawCancelled: "❌ Withdrawal cancelled.",
  withdrawExpired: "⚠️ This withdrawal request has expired. Please start again from Withdraw.",
  withdrawCreated: (amount, phone) =>
    `✅ Withdrawal request of ${amount.toLocaleString("en-US")} ETB to ${phone} received. An admin will process it manually.`,
  withdrawNotEnough: "⚠️ You don't have enough withdrawable Main Wallet balance.",
  instruction: ["❓ <b>Instruction</b>", "", "To play the game:", "1. Register", "2. Deposit", "3. Play"].join("\n"),
  contactTitle: "☎️ <b>Contact Support</b>",
  contactLine: (admin) => `Message the admin: <a href="https://t.me/${admin}">@${admin}</a>`,
  contactMissing: "⚠️ The admin username is not configured yet. Use /support to send us a message.",
  supportTitle: "🛟 <b>Support</b>",
  supportPrompt: "Send your question or problem in your next message and our team will look into it.",
  supportSent: "✅ Your message has been sent to support. We will reply here as soon as possible.",
  supportUnavailable: "⚠️ Support could not be reached right now. Please try again in a moment.",
  supportFallback: (contact) =>
    contact
      ? ["🛟 <b>Support</b>", "", `Contact us at ${contact} and we will help you as soon as possible.`].join("\n")
      : ["🛟 <b>Support</b>", "", "Support is not configured yet. Please try again later."].join("\n"),
  languageTitle: "🌐 <b>Choose your language</b>",
  languageButtons: { en: "🇬🇧 English", am: "🇪🇹 አማርኛ" },
  languageSaved: { en: "✅ Language set to English.", am: "✅ ቋንቋ ወደ አማርኛ ተቀይሯል።" },
  adminOnly: "⛔ This command is for admins only.",
  adminPendingTitle: "🧾 <b>Pending requests</b>",
  adminNoPending: "✅ No pending requests.",
  adminApproved: (kindLabel, amount, name, balance, playBalance, mainBalance) =>
    `✅ Approved: ${name} — ${kindLabel} ${amount.toLocaleString("en-US")} (new balance ${balance.toLocaleString("en-US")}: Play ${playBalance.toLocaleString("en-US")} · Main ${mainBalance.toLocaleString("en-US")})`,
  adminRejected: (kindLabel, amount, name) => `❌ Rejected: ${name} — ${kindLabel} ${amount.toLocaleString("en-US")}`,
  adminUsage: "Usage: /approve &lt;id&gt; or /reject &lt;id&gt; [reason]",
  kindLabels: { deposit: "Deposit", withdrawal: "Withdrawal" },
  requestNotFound: "⚠️ Request not found. Check /pending for the id.",
  requestAmbiguous: "⚠️ That id matches more than one request. Use more characters.",
  adminPendingLine: (index, kindLabel, amount, methodLabel, name, phone, shortId, paymentMessage) =>
    [
      `${index}. <b>${kindLabel}</b> — ${amount.toLocaleString("en-US")} (${methodLabel})`,
      `   ${name} · ${phone}`,
      `   ID: <code>${shortId}</code>`,
      ...(paymentMessage ? [`   📩 <blockquote>${paymentMessage}</blockquote>`] : []),
    ].join("\n"),
  newRequestAdmin: (kindLabel, amount, methodLabel, name, phone, shortId, paymentMessage) =>
    [
      "🔔 <b>New request</b>",
      `${kindLabel}: ${amount.toLocaleString("en-US")} via ${methodLabel}`,
      `${name} · ${phone}`,
      `ID: <code>${shortId}</code>`,
      ...(paymentMessage ? ["", "📩 <b>Proof of payment</b>", `<blockquote>${paymentMessage}</blockquote>`] : []),
      "",
      `/approve ${shortId} or /reject ${shortId} [reason]`,
    ].join("\n"),
  notifyDepositApproved: (amount) => `✅ Your deposit of ${amount.toLocaleString("en-US")} ETB via Telebirr was confirmed and credited to your Play Wallet.`,
  notifyDepositRejected: (reason) => `❌ Your deposit request was rejected.${reason ? `\nReason: ${reason}` : ""}`,
  notifyWithdrawApproved: (amount) => `✅ Your withdrawal of ${amount.toLocaleString("en-US")} ETB was approved.`,
  notifyWithdrawRejected: (reason) => `❌ Your withdrawal request was rejected.${reason ? `\nReason: ${reason}` : ""}`,
};

const am: BotMessages = {
  playButton: "🎱 JAH BINGO ተጫወት",
  start: [
    "🎱 <b>እንኳን ወደ JAH BINGO በደህና መጡ!</b>",
    "",
    "ከሌሎች ተጫዋቾች ጋር የቀጥታ 75-ኳስ ቢንጎ ይጫወቱ — በስልክ ቁጥር ይመዝገቡ፣ በቴሌብር ገንዘብ ያስገቡ እና ብር ያሸንፉ።",
    "",
    "ከታች ካሉት አማራጮች ይምረጡ፦",
  ].join("\n"),
  menuHint: "ከታች ካለው ምናሌ አማራጭ ይምረጡ።",
  btn: {
    play: "🎮 ተጫወት",
    register: "📝 ይመዝገቡ",
    balance: "💰 ቀሪ ሂሳብ",
    deposit: "💳 ገንዘብ አስገቡ",
    support: "☎️ ድጋፍ",
    instruction: "❓ መመሪያ",
    invite: "🏆 ጋብዝ",
    withdraw: "💸 ገንዘብ አውጣ",
    home: "🏠 ምናሌ",
  },
  commands: {
    start: "የጨዋታ ምናሌ ይክፈቱ",
    help: "እንዴት እንደሚጫወቱ",
    invite: "የግብዣ ማገናኛ ያግኙ",
    wallet: "ቀሪ ሂሳብ እና ግብይቶች",
    language: "ቋንቋ ይቀይሩ",
    support: "ድጋፍ ያግኙ",
  },
  inviteNotRegistered: [
    "🤝 <b>ጓደኞችን ጋብዝ</b>",
    "",
    "መጀመሪያ ጨዋታውን አንድ ጊዜ ይክፈቱ፣ ከዚያ ተመልሰው /invite በመጠቀም የግል የግብዣ ማገናኛዎን ያግኙ።",
  ].join("\n"),
  invite: (code, link) =>
    [
      "🏆 <b>ጓደኞችን ጋብዝ</b>",
      "",
      "የግል ማገናኛዎን ያጋሩ። ጓደኛዎ በእሱ በኩል ጨዋታውን ከፍቶ የመጀመሪያ የሚከፈልበትን ዙር ሲጨርስ ጉርሻ ያገኛሉ።",
      "",
      `ኮድዎ: <code>${code}</code>`,
      `<code>${link}</code>`,
    ].join("\n"),
  inviteUnavailable: "⚠️ አሁን የጨዋታ ሰርቨሩን ማግኘት አልተቻለም። እባክዎ ትንሽ ቆይተው እንደገና ይሞክሩ።",
  fallback: "ከምናሌው አማራጭ ይምረጡ ወይም /start ይጻፉ።",
  registerTitle: "📝 <b>ምዝገባ</b>",
  registerAsk: [
    "📝 <b>ምዝገባ</b>",
    "",
    "የስልክ ቁጥርዎን ይላኩ (ለምሳሌ 0912345678) ወይም ከታች ያለውን ቁልፍ በመጫን ቁጥርዎን ያጋሩ።",
  ].join("\n"),
  shareContactButton: "📱 የስልክ ቁጥሬን አጋራ",
  registerInvalid: "⚠️ ትክክለኛ የኢትዮጵያ የስልክ ቁጥር ያስገቡ (ለምሳሌ 09xxxxxxxx)።",
  registerDone: (phone) => `✅ በ${phone} ተመዝግበዋል። አሁን ገንዘብ አስገብተው መጫወት ይችላሉ።`,
  registerAlready: (phone) => `✅ አስቀድመው በ${phone} ተመዝግበዋል።`,
  registerTaken: "⚠️ ይህ የስልክ ቁጥር አስቀድሞ ተመዝግቧል።",
  notRegistered: "📝 መጀመሪያ በስልክ ቁጥርዎ ይመዝገቡ።",
  registerButton: "📝 ይመዝገቡ",
  playTitle: "🎮 <b>ተጫወት</b>\n\nጨዋታውን ለመክፈት ከታች ያለውን ቁልፍ ይጫኑ።",
  walletTitle: "💰 <b>የእርስዎ ቦርሳዎች</b>",
  balanceLabel: (playBalance, mainBalance) =>
    [
      `🎮 የመጫወቻ ቦርሳ: <b>${playBalance.toLocaleString("en-US")}</b> ብር`,
      `🏦 ዋና ቦርሳ: <b>${mainBalance.toLocaleString("en-US")}</b> ብር`,
      "<i>ተቀማጭ እና ጉርሻ ወደ መጫወቻ ቦርሳ ይገባል፤ ለጨዋታ መግቢያ ያገለግላል። ድሎች ወደ ዋና ቦርሳ ይገባሉ፤ መስፈርቱን ሲያሟሉ ሊወጡ ይችላሉ።</i>",
    ].join("\n"),
  phoneLine: (phone) => `ስልክ: ${phone}`,
  gamesLine: (played, min) => `የተጫወቷቸው ጨዋታዎች: ${played} (ለማውጣት ${min} ያስፈልጋሉ)`,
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
    deposit: "ገንዘብ ማስገባት",
    withdrawal: "ገንዘብ ማውጣት",
    refund: "ተመላሽ",
  },
  depositTitle: "💳 <b>በቴሌብር ገንዘብ ማስገባት</b>",
  depositChoose: "በቴሌብር ገንዘብ ያስገቡ፦",
  methodLabels: { telebirr: "ቴሌብር", cbebirr: "ሲቢኢ ብር", manual: "በእጅ" },
  depositAccount: (phone, accountName, amount, supportUsername) =>
    [
      "የሚያጋጥማቹ የክፍያ ችግር:",
      ...(supportUsername
        ? [`Support: <a href="https://t.me/${supportUsername}">@${supportUsername}</a>`]
        : []),
      `ያስገቡትን ${amount.toLocaleString("en-US")} ብር ከታች ባለው ቁጥር ይላኩ`,
      `Phone: <code>${phone}</code>`,
      `Name: ${accountName}`,
      "",
      "የከፈሉበትን አጭር የጹሁፍ መልዕክት(message) copy በማድረግ እዚ ላይ Past አድርገው ያስገቡና ይላኩት👇👇👇",
    ].join("\n"),
  depositNoAccount: (methodLabel) => `⚠️ የ${methodLabel} ዴሞ አካውንት ገና አልተዋቀረም። እባክዎ ድጋፍን ያግኙ።`,
  depositAskAmount: "ማስገባት የሚፈልጉትን መጠን ከ 10 ብር ጀምሮ ያስገቡ።",
  amountInvalid: "⚠️ ትክክለኛ ሙሉ የብር መጠን ያስገቡ።",
  depositConfirmationInvalid: "⚠️ የቴሌብር የክፍያ መልዕክቱን፣ የግብይት መለያ ቁጥሩን (transaction ID) ወይም የግብይት ሊንኩን ይለጥፉ።",
  depositCreated: (amount, methodLabel) =>
    `✅ የ${amount.toLocaleString("en-US")} ብር በ${methodLabel} የማስገባት ጥያቄ ተቀብሏል። አስተዳዳሪው ሲያረጋግጠው ወደ መጫወቻ ቦርሳዎ ይጨመራል።`,
  withdrawTitle: "💸 <b>ገንዘብ ማውጣት</b>",
  withdrawLocked: (played, min) =>
    `❌ አዲስ ተጠቃሚዎች ገንዘብ ለማውጣት ቢያንስ ${min} ጨዋታዎችን መጫወት አለባቸው።\n\nየተጫወቷቸው ጨዋታዎች: ${played}/${min}`,
  withdrawChooseMethod: "የማውጣት ዘዴ ይምረጡ፦",
  withdrawTelebirrButton: "📱 ቴሌብር",
  withdrawCancelButton: "❌ ሰርዝ",
  withdrawConfirmButton: "✅ ማውጣቱን አረጋግጥ",
  withdrawAskAmount: (available) =>
    [
      "💵 <b>የማውጣት መጠን</b>",
      "",
      "ምን ያህል ብር ማውጣት እንደሚፈልጉ ይጻፉ (ሙሉ ቁጥር)።",
      `ሊወጣ የሚችል የዋና ቦርሳ ቀሪ: <b>${available.toLocaleString("en-US")}</b> ብር`,
      "",
      "<i>የሚወጣው ከዋና ቦርሳ ብቻ ነው። የመጫወቻ ቦርሳ ለጨዋታ መግቢያ ይቀራል።</i>",
    ].join("\n"),
  withdrawAmountInvalid: "⚠️ ትክክለኛ ሙሉ የብር መጠን ያስገቡ።",
  withdrawAmountTooHigh: (available) =>
    `⚠️ ከዋና ቦርሳዎ ቢበዛ <b>${available.toLocaleString("en-US")}</b> ብር ብቻ ማውጣት ይችላሉ።`,
  withdrawAskPhone: (amount) =>
    `📱 የ${amount.toLocaleString("en-US")} ብር ለመቀበል የሚፈልጉትን የቴሌብር ስልክ ቁጥር ያስገቡ።`,
  withdrawPhoneInvalid: "⚠️ ትክክለኛ የቴሌብር ስልክ ቁጥር ያስገቡ (ለምሳሌ 09xxxxxxxx)።",
  withdrawConfirm: (amount, phone) =>
    [
      "💸 <b>ማውጣቱን ያረጋግጡ</b>",
      "",
      `የማውጣት መጠን: <b>${amount.toLocaleString("en-US")}</b> ብር`,
      "ከ: ዋና ቦርሳ",
      `የቴሌብር ቁጥር: <code>${phone}</code>`,
      "",
      "እባክዎ ከላይ ያለው መረጃ ትክክል መሆኑን ያረጋግጡ።",
    ].join("\n"),
  withdrawCancelled: "❌ ገንዘብ ማውጣት ተሰርዟል።",
  withdrawExpired: "⚠️ ይህ የማውጣት ጥያቄ ጊዜው አልፏል። እባክዎ ከገንዘብ ማውጣት እንደገና ይጀምሩ።",
  withdrawCreated: (amount, phone) =>
    `✅ የ${amount.toLocaleString("en-US")} ብር ወደ ${phone} የማውጣት ጥያቄ ተቀብሏል። አስተዳዳሪው በእጅ ያስተካክለዋል።`,
  withdrawNotEnough: "⚠️ ሊወጣ የሚችል የዋና ቦርሳ ቀሪ በቂ አይደለም።",
  instruction: ["❓ <b>መመሪያ</b>", "", "ጨዋታውን ለመጫወት፦", "1. ይመዝገቡ", "2. ገንዘብ ያስገቡ", "3. ይጫወቱ"].join("\n"),
  contactTitle: "☎️ <b>ድጋፍ</b>",
  contactLine: (admin) => `አስተዳዳሪውን ለማግኘት: <a href="https://t.me/${admin}">@${admin}</a>`,
  contactMissing: "⚠️ የአስተዳዳሪ ዩዝርኔም አልተዋቀረም። እባክዎ /support ይጠቀሙ።",
  supportTitle: "🛟 <b>ድጋፍ</b>",
  supportPrompt: "ጥያቄዎን ወይም ችግርዎን በሚቀጥለው መልእክት ይጻፉ፣ ቡድናችን ይመለከተዋል።",
  supportSent: "✅ መልእክትዎ ለድጋፍ ቡድኑ ተልኳል። በተቻለ ፍጥነት እንመልስልዎታለን።",
  supportUnavailable: "⚠️ አሁን ድጋፍ ማግኘት አልተቻለም። እባክዎ ትንሽ ቆይተው እንደገና ይሞክሩ።",
  supportFallback: (contact) =>
    contact
      ? ["🛟 <b>ድጋፍ</b>", "", `በ${contact} ያግኙን፣ በተቻለ ፍጥነት እንረዳዎታለን።`].join("\n")
      : ["🛟 <b>ድጋፍ</b>", "", "ድጋፍ ገና አልተዋቀረም። እባክዎ ቆይተው እንደገና ይሞክሩ።"].join("\n"),
  languageTitle: "🌐 <b>ቋንቋ ይምረጡ</b>",
  languageButtons: { en: "🇬🇧 English", am: "🇪🇹 አማርኛ" },
  languageSaved: { en: "✅ Language set to English.", am: "✅ ቋንቋ ወደ አማርኛ ተቀይሯል።" },
  adminOnly: "⛔ ይህ ትዕዛዝ ለአስተዳዳሪዎች ብቻ ነው።",
  adminPendingTitle: "🧾 <b>በመጠባበቅ ላይ ያሉ ጥያቄዎች</b>",
  adminNoPending: "✅ በመጠባበቅ ላይ ያሉ ጥያቄዎች የሉም።",
  adminApproved: (kindLabel, amount, name, balance, playBalance, mainBalance) =>
    `✅ ተፈቅዷል: ${name} — ${kindLabel} ${amount.toLocaleString("en-US")} (አዲስ ቀሪ ${balance.toLocaleString("en-US")}: መጫወቻ ${playBalance.toLocaleString("en-US")} · ዋና ${mainBalance.toLocaleString("en-US")})`,
  adminRejected: (kindLabel, amount, name) => `❌ ተቀባይነት አላገኘም: ${name} — ${kindLabel} ${amount.toLocaleString("en-US")}`,
  adminUsage: "አጠቃቀም: /approve &lt;id&gt; ወይም /reject &lt;id&gt; [ምክንያት]",
  kindLabels: { deposit: "ገንዘብ ማስገባት", withdrawal: "ገንዘብ ማውጣት" },
  requestNotFound: "⚠️ ጥያቄው አልተገኘም። /pending ን ይመልከቱ።",
  requestAmbiguous: "⚠️ ይህ መለያ ከአንድ በላይ ጥያቄዎችን ያመለክታል። ተጨማሪ ፊደሎችን ይጻፉ።",
  adminPendingLine: (index, kindLabel, amount, methodLabel, name, phone, shortId, paymentMessage) =>
    [
      `${index}. <b>${kindLabel}</b> — ${amount.toLocaleString("en-US")} (${methodLabel})`,
      `   ${name} · ${phone}`,
      `   ID: <code>${shortId}</code>`,
      ...(paymentMessage ? [`   📩 <blockquote>${paymentMessage}</blockquote>`] : []),
    ].join("\n"),
  newRequestAdmin: (kindLabel, amount, methodLabel, name, phone, shortId, paymentMessage) =>
    [
      "🔔 <b>አዲስ ጥያቄ</b>",
      `${kindLabel}: ${amount.toLocaleString("en-US")} በ${methodLabel}`,
      `${name} · ${phone}`,
      `ID: <code>${shortId}</code>`,
      ...(paymentMessage ? ["", "📩 <b>የክፍያ ማስረጃ</b>", `<blockquote>${paymentMessage}</blockquote>`] : []),
      "",
      `/approve ${shortId} ወይም /reject ${shortId} [ምክንያት]`,
    ].join("\n"),
  notifyDepositApproved: (amount) => `✅ የ${amount.toLocaleString("en-US")} ብር በቴሌብር ማስገቢያዎ ተረጋግጧል። ወደ መጫወቻ ቦርሳዎ ተጨምሯል።`,
  notifyDepositRejected: (reason) => `❌ የማስገቢያ ጥያቄዎ ተቀባይነት አላገኘም።${reason ? `\nምክንያት: ${reason}` : ""}`,
  notifyWithdrawApproved: (amount) => `✅ የ${amount.toLocaleString("en-US")} ብር ማውጣት ጥያቄዎ ተፈቅዷል።`,
  notifyWithdrawRejected: (reason) => `❌ የማውጣት ጥያቄዎ ተቀባይነት አላገኘም።${reason ? `\nምክንያት: ${reason}` : ""}`,
};

export const messages: Record<BotLang, BotMessages> = { en, am };
