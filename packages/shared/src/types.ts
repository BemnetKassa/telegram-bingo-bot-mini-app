export type ClaimType = "line" | "full_house";

/** 5 rows x 5 columns. card[row][col]; centre cell is FREE_MARK (0). */
export type BingoCard = number[][];

export interface PayoutRule {
  /** Share of the distributable pot paid to the first line winner, in basis points (10000 = 100%). */
  lineShareBps: number;
  /** House rake in basis points. */
  rakeBps: number;
}

export interface PayoutInput {
  pot: number;
  rule: PayoutRule;
  lineWinner: string | null;
  fullHouseWinner: string | null;
}

export type PayoutKind = "line_win" | "full_house_win";

export interface PayoutEntry {
  userId: string;
  amount: number;
  type: PayoutKind;
}

export interface PayoutResult {
  rake: number;
  distributable: number;
  linePool: number;
  fullHousePool: number;
  payouts: PayoutEntry[];
  totalPaid: number;
  /** Pot that could not be paid out (no winners); returned to the house / refunded by the engine. */
  undistributed: number;
}

// ---------------------------------------------------------------------------
// Room / game DTOs shared by API, Mini App and tests
// ---------------------------------------------------------------------------

export type RoomPhase = "waiting" | "calling";

export interface RoomSummary {
  id: string;
  code: string;
  name: string;
  buyIn: number;
  cardPrice: number;
  minPlayers: number;
  maxPlayers: number;
  maxCardsPerPlayer: number;
  callIntervalMs: number;
  intermissionMs: number;
  lineShareBps: number;
  rakeBps: number;
  status: RoomPhase;
  /** Players currently queued (waiting) or in the live round (calling). */
  players: number;
  /** Milliseconds until the next round starts (waiting phase only). */
  countdownMs: number | null;
  /** Coins at stake in the live round, or expected pot from the current queue. */
  pot: number;
  liveGameId: string | null;
}

export interface GamePlayerView {
  key: string;
  name: string;
  isBot: boolean;
  cardCount: number;
}

export interface CardView {
  index: number;
  numbers: number[][];
}

export interface GameSnapshot {
  gameId: string;
  roomId: string;
  called: number[];
  seedHash: string;
  startedAt: string;
  pot: number;
  cardPrice: number;
  lineShareBps: number;
  rakeBps: number;
  players: GamePlayerView[];
  myCards: CardView[];
  /** The user's queued card count before the round started (for rejoin hints). */
  joined: boolean;
  lineWinnerName: string | null;
  countdownMs: number;
}

export interface GameWinnerView {
  key: string;
  name: string;
  isBot: boolean;
  payout: number;
  claimType: PayoutKind;
}

export interface GameResult {
  gameId: string;
  roomId: string;
  seed: string;
  seedHash: string;
  called: number[];
  pot: number;
  rake: number;
  winners: GameWinnerView[];
  myPayout: number;
}

/**
 * Two-wallet model:
 * - "play": deposits, welcome bonus and referral bonuses. Used first for buy-ins, never withdrawable.
 * - "main": Bingo winnings and existing balances. Withdrawable once the 10-game rule is met.
 */
export type WalletKind = "main" | "play";

export interface WalletBalances {
  /** Total of both wallets (playBalance + mainBalance). */
  balance: number;
  playBalance: number;
  mainBalance: number;
}

export interface MeResponse extends WalletBalances {
  user: {
    id: string;
    telegramId: number;
    firstName: string;
    lastName: string | null;
    username: string | null;
    language: string;
    role: string;
    referralCode: string;
    phone: string | null;
  };
}

export interface LedgerEntryView {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  /** Which wallet bucket this entry belongs to. */
  walletKind: WalletKind;
  gameId: string | null;
  createdAt: string;
}

export interface LeaderboardRow {
  rank: number;
  userId: string;
  name: string;
  totalWon: number;
  wins: number;
}

export interface HistoryRow {
  gameId: string;
  roomName: string;
  playedAt: string;
  cardCount: number;
  paidAmount: number;
  payout: number;
  won: boolean;
}

export interface ClaimResult {
  gameId: string;
  /** Player key (the user id for human players, "bot:N" for bots). */
  playerKey: string;
  name: string;
  claimType: ClaimType;
  valid: boolean;
  reason?: string;
  payout?: number;
}

export interface QueueState {
  roomId: string;
  joined: boolean;
  cardCount: number;
  /** Coins that will be debited when the round locks. */
  cost: number;
}

/** Public runtime configuration for the Mini App (no secrets). */
export interface PublicConfig {
  botUsername: string | null;
  startingGrant: number;
  referralBonus: number;
}

// Socket.IO event payload maps
export interface ClientToServerEvents {
  "room:subscribe": (payload: { roomId: string }) => void;
  "room:unsubscribe": (payload: { roomId: string }) => void;
  "room:join": (payload: { roomId: string; cardCount: number }) => void;
  "room:leave": (payload: { roomId: string }) => void;
  "claim:bingo": (payload: { roomId: string; claimType: ClaimType }) => void;
}

export interface ServerToClientEvents {
  "room:update": (payload: RoomSummary) => void;
  "queue:state": (payload: QueueState) => void;
  "game:snapshot": (payload: GameSnapshot | null) => void;
  "number:called": (payload: { roomId: string; gameId: string; number: number; called: number[]; countdownMs: number }) => void;
  "game:started": (payload: { roomId: string; gameId: string }) => void;
  "game:finished": (payload: GameResult) => void;
  "claim:result": (payload: ClaimResult) => void;
  "wallet:update": (payload: WalletBalances) => void;
  "error:message": (payload: { code: string; message: string }) => void;
}
