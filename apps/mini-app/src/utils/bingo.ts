/**
 * Mini App facade over the shared JAH BINGO math. The API game engine imports
 * the exact same functions from `@bingo/shared`, so previews, daubs and
 * server-side claim validation can never disagree on a cartela.
 */
export {
  BALL_MAX,
  BINGO_COLUMNS,
  BOARD_SIZE,
  CARTELA_COUNT,
  FREE_MARK,
  HOUSE_FEE_BPS,
  MAX_CARTELAS_PER_PLAYER,
  WIN_PATTERNS,
  applyCalledNumbers,
  ballLabel,
  colorForBall,
  columnFor,
  columnIndexFor,
  createEmptyMarks,
  findWinningPatterns,
  generateCartela,
  hasBingo,
  houseFeeFor,
  prizePoolFor,
  isCellDaubed,
  isFreeCell,
  isFullHouse,
  letterFor,
  marksFromCalled,
  patternCellKeys,
  seededRng,
} from "@bingo/shared";

export type {
  BingoCard,
  BingoColumn,
  BingoMarks as Marks,
  BingoWinKind as WinKind,
  BingoWinPattern as WinPattern,
} from "@bingo/shared";
