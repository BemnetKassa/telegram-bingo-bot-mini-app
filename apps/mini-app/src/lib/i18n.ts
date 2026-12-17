import { createContext, useContext } from "react";

export const en = {
  appName: "Bingo",
  tagline: "Play. Claim. Win.",
  lobby: "Lobby",
  wallet: "Wallet",
  ranking: "Ranking",
  balance: "Balance",
  coins: "coins",
  dailyBonus: "Daily bonus",
  dailyBonusReady: "Free coins every day",
  claim: "Claim",
  claimedToday: "Already claimed today",
  claimFailed: "Could not claim the bonus",
  rooms: "Game rooms",
  waiting: "Waiting",
  calling: "Calling",
  players: "players",
  player: "player",
  pot: "Pot",
  cardPrice: "Card price",
  entry: "Entry",
  perCard: "per card",
  openRoom: "Open room",
  connectFailed: "Connection problem. Retrying…",
  loading: "Loading…",
  retry: "Retry",
  errorGeneric: "Something went wrong",
  you: "You",
  bot: "Bot",
  chooseCards: "Choose your cards",
  cards: "Cards",
  card: "Card",
  totalCost: "Total",
  joinRound: "Join round",
  leaveQueue: "Leave queue",
  inQueue: "You're in!",
  inQueueHint: "Your cards are reserved for the next round.",
  roundStartsIn: "Round starts in",
  waitingForPlayer: "Waiting for the round to start…",
  roundInProgress: "Round in progress",
  spectating: "You are watching this round",
  nextRoundStartsIn: "Next round starts in",
  waitingNext: "You can join the next round",
  joinNextRound: "Join next round",
  back: "Back",
  live: "LIVE",
  round: "Round",
  lastCalled: "Last called",
  recentBalls: "Recent balls",
  allBalls: "Board",
  line: "LINE",
  fullHouse: "FULL HOUSE",
  claimLine: "BINGO! Line",
  claimFullHouse: "BINGO! Full house",
  noLineYet: "No completed line yet",
  noFullHouseYet: "Not a full house yet",
  lineAlreadyWon: "Line prize already won this round",
  claimAccepted: "Valid BINGO!",
  claimRejected: "Not valid yet",
  lineWonBy: "Line won by {name}",
  fullHouseWonBy: "Full house won by {name}",
  roundResult: "Round result",
  winners: "Winners",
  noWinner: "No winner",
  youWon: "You won",
  betterLuck: "Better luck next round!",
  provablyFair: "Provably fair",
  seed: "Seed",
  seedHash: "Seed hash",
  verifyHint: "Balls and cards are derived from the seed. The hash was committed before the first ball.",
  continue: "Continue",
  calledOrder: "Called order",
  history: "History",
  ledger: "Transactions",
  invite: "Invite friends",
  inviteHint: "Share your code. You earn a bonus after your friend finishes their first game.",
  referralCode: "Your referral code",
  copy: "Copy",
  copied: "Copied!",
  share: "Share",
  noHistory: "No games played yet",
  noLedger: "No transactions yet",
  signupGrant: "Signup grant",
  bonusType: "Daily bonus",
  buyInType: "Buy-in",
  lineWinType: "Line win",
  fullHouseWinType: "Full house win",
  referralBonusType: "Referral bonus",
  adminCreditType: "Admin credit",
  adminDebitType: "Admin debit",
  refundType: "Refund",
  wins: "wins",
  totalWon: "Total won",
  noRanking: "No winners yet — be the first!",
  language: "Language",
  devMode: "Dev mode",
  notEnough: "Not enough coins for this many cards",
  cardsWon: "cards",
  playerCount: "Players",
  waitingForOthers: "Waiting for the countdown",
  prizeSplit: "Line 30% · Full house 70%",
  rake: "Rake",
  joinedAs: "Playing as",
} as const;

export type TranslationKey = keyof typeof en;

const am: Record<TranslationKey, string> = {
  appName: "ቢንጎ",
  tagline: "ተጫወት። አሸንፍ።",
  lobby: "ሎቢ",
  wallet: "ዋሌት",
  ranking: "ደረጃ",
  balance: "ቀሪ ሂሳብ",
  coins: "ሳንቲሞች",
  dailyBonus: "የቀን ጉርሻ",
  dailyBonusReady: "በየቀኑ ነጻ ሳንቲሞች",
  claim: "ተቀበል",
  claimedToday: "ዛሬ ተቀብለዋል",
  claimFailed: "ጉርሻውን መቀበል አልተቻለም",
  rooms: "የጨዋታ ክፍሎች",
  waiting: "በመጠበቅ ላይ",
  calling: "በመጫወት ላይ",
  players: "ተጫዋቾች",
  player: "ተጫዋች",
  pot: "ሽልማት",
  cardPrice: "የካርድ ዋጋ",
  entry: "መግቢያ",
  perCard: "በአንድ ካርድ",
  openRoom: "ክፍሉን ክፈት",
  connectFailed: "የግንኙነት ችግር። እየተደገሙ ነው…",
  loading: "በመጫን ላይ…",
  retry: "እንደገና ሞክር",
  errorGeneric: "የተሳሳተ ነገር ተፈጥሯል",
  you: "እርስዎ",
  bot: "ቦት",
  chooseCards: "ካርዶችዎን ይምረጡ",
  cards: "ካርዶች",
  card: "ካርድ",
  totalCost: "ጠቅላላ",
  joinRound: "ተቀላቀል",
  leaveQueue: "ውጣ",
  inQueue: "ተቀላቅለዋል!",
  inQueueHint: "ካርዶችዎ ለቀጣዩ ዙር ተይዘዋል።",
  roundStartsIn: "ዙሩ የሚጀምረው በ",
  waitingForPlayer: "ዙሩ እስኪጀመር በመጠበቅ ላይ…",
  roundInProgress: "ዙር በሂደት ላይ",
  spectating: "ይህን ዙር እየተመለከቱ ነው",
  nextRoundStartsIn: "ቀጣዩ ዙር የሚጀምረው በ",
  waitingNext: "በቀጣዩ ዙር መቀላቀል ይችላሉ",
  joinNextRound: "ለቀጣዩ ዙር ተቀላቀል",
  back: "ተመለስ",
  live: "ቀጥታ",
  round: "ዙር",
  lastCalled: "የመጨረሻው ቁጥር",
  recentBalls: "የቅርብ ኳሶች",
  allBalls: "ሰሌዳ",
  line: "መስመር",
  fullHouse: "ሙሉ ቤት",
  claimLine: "ቢንጎ! መስመር",
  claimFullHouse: "ቢንጎ! ሙሉ ቤት",
  noLineYet: "እስካሁን የተሞላ መስመር የለም",
  noFullHouseYet: "እስካሁን ሙሉ ቤት አይደለም",
  lineAlreadyWon: "የመስመር ሽልማቱ በዚህ ዙር ተሸኝቷል",
  claimAccepted: "ትክክለኛ ቢንጎ!",
  claimRejected: "እስካሁን ትክክል አይደለም",
  lineWonBy: "የመስመር ሽልማት በ{name} ተሸኝቷል",
  fullHouseWonBy: "ሙሉ ቤት በ{name} ተሸኝቷል",
  roundResult: "የዙር ውጤት",
  winners: "አሸናፊዎች",
  noWinner: "አሸናፊ የለም",
  youWon: "አሸንፈዋል",
  betterLuck: "በሚቀጥለው ዙር ይሻላል!",
  provablyFair: "በማረጋገጥ የሚቻል ፍትሃዊነት",
  seed: "ዘር",
  seedHash: "የዘር ሃሽ",
  verifyHint: "ኳሶችና ካርዶች ከዘሩ ይመነጫሉ። ሃሹ ከመጀመሪያው ኳስ በፊት ተለጥፏል።",
  continue: "ቀጥል",
  calledOrder: "የተጠሩበት ቅደም ተከተል",
  history: "ታሪክ",
  ledger: "ግብይቶች",
  invite: "ጓደኞችን ጋብዝ",
  inviteHint: "ኮድዎን ያጋሩ። ጓደኛዎ የመጀመሪያ ጨዋታውን ሲጨርስ ጉርሻ ያገኛሉ።",
  referralCode: "የእርስዎ የግብዣ ኮድ",
  copy: "ቅዳ",
  copied: "ተቀድቷል!",
  share: "አጋራ",
  noHistory: "እስካሁን ጨዋታ አልተጫወቱም",
  noLedger: "እስካሁን ግብይት የለም",
  signupGrant: "የምዝገባ ጉርሻ",
  bonusType: "የቀን ጉርሻ",
  buyInType: "መግቢያ",
  lineWinType: "የመስመር አሸናፊነት",
  fullHouseWinType: "የሙሉ ቤት አሸናፊነት",
  referralBonusType: "የግብዣ ጉርሻ",
  adminCreditType: "የአስተዳዳሪ ጭማሪ",
  adminDebitType: "የአስተዳዳሪ ቅናሽ",
  refundType: "መመለስ",
  wins: "አሸናፊነቶች",
  totalWon: "ጠቅላላ ያሸነፉት",
  noRanking: "እስካሁን አሸናፊ የለም — የመጀመሪያው ይሁኑ!",
  language: "ቋንቋ",
  devMode: "የልማት ሁነታ",
  notEnough: "ለዚህ የካርድ ብዛት በቂ ሳንቲም የለም",
  cardsWon: "ካርዶች",
  playerCount: "ተጫዋቾች",
  waitingForOthers: "ለቆጠራው በመጠበቅ ላይ",
  prizeSplit: "መስመር 30% · ሙሉ ቤት 70%",
  rake: "ቀረጥ",
  joinedAs: "እንደ",
};

export type Language = "en" | "am";
export type Translator = (key: TranslationKey) => string;

const dictionaries: Record<Language, Record<TranslationKey, string>> = { en, am };

export function getTranslator(lang: Language): Translator {
  const dict = dictionaries[lang] ?? en;
  return (key) => dict[key] ?? en[key] ?? key;
}

export function ledgerTypeKey(type: string): TranslationKey {
  switch (type) {
    case "signup_grant":
      return "signupGrant";
    case "daily_bonus":
      return "bonusType";
    case "buy_in":
      return "buyInType";
    case "line_win":
      return "lineWinType";
    case "full_house_win":
      return "fullHouseWinType";
    case "referral_bonus":
      return "referralBonusType";
    case "admin_credit":
      return "adminCreditType";
    case "admin_debit":
      return "adminDebitType";
    case "refund":
      return "refundType";
    default:
      return "ledger";
  }
}

export function roomDisplayName(code: string, lang: Language): string {
  if (lang !== "am") return code.charAt(0).toUpperCase() + code.slice(1);
  if (code === "bronze") return "ነሐስ";
  if (code === "silver") return "ብር";
  if (code === "gold") return "ወርቅ";
  return code;
}

export function claimErrorKey(reason: string | undefined): TranslationKey {
  switch (reason) {
    case "line_already_won":
      return "lineAlreadyWon";
    case "no_completed_line":
      return "noLineYet";
    case "no_full_house":
      return "noFullHouseYet";
    default:
      return "claimRejected";
  }
}

export interface I18nValue {
  lang: Language;
  t: Translator;
}

export const I18nContext = createContext<I18nValue>({ lang: "en", t: getTranslator("en") });

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}
