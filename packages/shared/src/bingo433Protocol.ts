/**
 * Wire protocol for the real-time JAH BINGO game (Socket.IO namespace `/bingo`)
 * and its REST recovery endpoints. Shared by the API engine/gateway and the
 * Mini App client so both sides always agree on snapshot shapes.
 */

export type BingoStake = 10;
export const BINGO_STAKES: readonly BingoStake[] = [10];
export type BingoPhase = "registration" | "live" | "finished";

export interface BingoPlayerView {
  id: string;
  name: string;
  cartela: number;
  isYou: boolean;
}

export interface BingoWinnerView {
  kind: "you" | "other";
  name: string;
  cartela: number | null;
  pattern: string;
  prize: number;
}

/** Personalized snapshot sent to one player for one stake table. */
export interface BingoRoundState {
  roundNo: number;
  gameId: string;
  phase: BingoPhase;
  stake: BingoStake;
  registrationEndsAt: number;
  liveStartedAt: number | null;
  finishedAt: number | null;
  called: number[];
  /** Cartela number -> holder name for every cartela NOT held by the viewer. */
  takenCartelas: Record<number, string>;
  players: BingoPlayerView[];
  /** Viewer's reserved/joined cartelas (at most three), or [] when watching. */
  playerCartelas: number[];
  /** Epoch ms when the next registration window opens (finished phase only). */
  nextRoundAt: number | null;
  derash: number;
  winner: BingoWinnerView | null;
  /** Every winner when several players completed a line in the same claim window. */
  winners?: BingoWinnerView[];
}

export interface BingoActionResult {
  ok: boolean;
  reason?: string;
  code?: string;
}

export interface BingoClaimResult extends BingoActionResult {
  prize?: number;
  pattern?: string;
}

export interface BingoHistoryEntry {
  /** Round code shown in the UI (e.g. BBZIH02P). */
  gameId: string;
  startedAt: string;
  finishedAt: string | null;
  stake: number;
  cartela: number;
  status: "playing" | "won" | "lost";
  prize: number;
  pattern: string | null;
  winnerName: string | null;
}

// ------------------------------------------------------------ socket payloads

/** Server -> client: personalized round snapshot + server clock for countdowns. */
export interface BingoStateEvent {
  state: BingoRoundState;
  serverNow: number;
}

export interface BingoWalletEvent {
  /** Total of both wallets (playBalance + mainBalance). */
  balance: number;
  playBalance: number;
  mainBalance: number;
}

export interface BingoNotice {
  code: string;
  message: string;
}

export interface BingoWatchPayload {
  stake: BingoStake;
}

export interface BingoSelectPayload {
  cartela: number | null;
}

export interface BingoClaimPayload {
  pattern?: string;
  /** Cartela that completed the line; the server validates it belongs to the player. */
  cartela?: number;
}

export interface BingoHistoryResponse {
  rows: BingoHistoryEntry[];
}

export interface BingoStateResponse extends BingoStateEvent {}
