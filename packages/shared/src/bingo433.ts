import { BOARD_SIZE, FREE_MARK } from "./constants";
import { xmur3 } from "./rng";
import type { BingoCard } from "./types";

/**
 * JAH BINGO rules: deterministic cartelas keyed by cartela number, marking
 * helpers and win-pattern checks (rows, columns, diagonals and all four
 * corners — the centre FREE space counts; full house does not win by itself).
 * Shared by the API game engine (server-side validation/settlement) and the
 * Mini App (preview, auto-daub, claim UI) so both always agree on every card.
 */

export const BALL_MAX = 75;
/** Cartelas 1..600 are selectable in the lobby grid. */
export const CARTELA_COUNT = 600;
/** A player may hold at most three cartelas in one round. */
export const MAX_CARTELAS_PER_PLAYER = 3;

export type BingoMarks = boolean[][];

export interface BingoColumn {
  letter: "B" | "I" | "N" | "G" | "O";
  min: number;
  max: number;
  color: string;
  glow: string;
}

export const BINGO_COLUMNS: readonly BingoColumn[] = [
  { letter: "B", min: 1, max: 15, color: "#3b82f6", glow: "rgba(59, 130, 246, 0.5)" },
  { letter: "I", min: 16, max: 30, color: "#6366f1", glow: "rgba(99, 102, 241, 0.5)" },
  { letter: "N", min: 31, max: 45, color: "#a855f7", glow: "rgba(168, 85, 247, 0.5)" },
  { letter: "G", min: 46, max: 60, color: "#22c55e", glow: "rgba(34, 197, 94, 0.5)" },
  { letter: "O", min: 61, max: 75, color: "#f97316", glow: "rgba(249, 115, 22, 0.5)" },
];

export function columnIndexFor(n: number): number {
  if (!Number.isFinite(n) || n < 1 || n > BALL_MAX) return -1;
  return Math.floor((n - 1) / 15);
}

export function columnFor(n: number): BingoColumn | null {
  const idx = columnIndexFor(n);
  return idx >= 0 ? BINGO_COLUMNS[idx] : null;
}

export function letterFor(n: number): string {
  return columnFor(n)?.letter ?? "?";
}

export function ballLabel(n: number): string {
  return `${letterFor(n)}-${n}`;
}

export function colorForBall(n: number): string {
  return columnFor(n)?.color ?? "#64748b";
}

// -------------------------------------------------------------- deterministic RNG

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededRng(seed: string): () => number {
  return mulberry32(xmur3(seed)());
}

// ------------------------------------------------------------------ cartela cards

const cartelaCache = new Map<number, BingoCard>();

function cardSignature(card: BingoCard): string {
  return card.map((row) => row.join(",")).join("|");
}

/** Build one candidate card for a cartela number using a collision salt. */
function buildCartela(cartelaNumber: number, salt: number): BingoCard {
  const rng = seededRng(`433bingo:cartela:${cartelaNumber}:${salt}`);
  const card: BingoCard = Array.from({ length: BOARD_SIZE }, () => Array<number>(BOARD_SIZE).fill(FREE_MARK));

  BINGO_COLUMNS.forEach((column, col) => {
    const isMiddle = col === 2;
    const needed = isMiddle ? BOARD_SIZE - 1 : BOARD_SIZE;

    const pool = new Set<number>();
    while (pool.size < needed) {
      const span = column.max - column.min + 1;
      pool.add(column.min + Math.floor(rng() * span));
    }

    const values = Array.from(pool);
    for (let i = values.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [values[i], values[j]] = [values[j], values[i]];
    }

    let next = 0;
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      if (isMiddle && row === 2) {
        card[row][col] = FREE_MARK;
      } else {
        card[row][col] = values[next];
        next += 1;
      }
    }
  });

  return card;
}

/**
 * Build the 5x5 cartela for a given cartela number. Cartela #38 always yields
 * the exact same valid B-I-N-G-O card (B 1-15, I 16-30, N 31-45, G 46-60,
 * O 61-75, FREE centre).
 *
 * Every cartela in 1..CARTELA_COUNT is guaranteed to be a distinct grid: if a
 * deterministic seed ever collides with an earlier cartela, a salt is added to
 * the seed until the grid is unique. The pool is memoized per process, so the
 * API and the Mini App always agree on every cartela.
 */
export function generateCartela(cartelaNumber: number): BingoCard {
  const key = Number.isFinite(cartelaNumber) ? Math.max(1, Math.trunc(cartelaNumber)) : 1;
  const cached = cartelaCache.get(key);
  if (cached) return cached.map((row) => row.slice());

  const used = new Set<string>();
  for (let n = 1; n <= key; n += 1) {
    const existing = cartelaCache.get(n);
    if (existing) {
      used.add(cardSignature(existing));
      continue;
    }

    let card: BingoCard | null = null;
    for (let salt = 0; salt < 1_000; salt += 1) {
      const candidate = buildCartela(n, salt);
      if (!used.has(cardSignature(candidate))) {
        card = candidate;
        break;
      }
    }
    if (!card) throw new Error(`Could not generate a unique cartela for #${n}`);

    cartelaCache.set(n, card);
    used.add(cardSignature(card));
  }

  return cartelaCache.get(key)!.map((row) => row.slice());
}

export function isFreeCell(row: number, col: number): boolean {
  return row === 2 && col === 2;
}

// ---------------------------------------------------------------------- marking

export function createEmptyMarks(): BingoMarks {
  return Array.from({ length: BOARD_SIZE }, (_, row) =>
    Array.from({ length: BOARD_SIZE }, (_, col) => isFreeCell(row, col)),
  );
}

export function isCellDaubed(marks: BingoMarks, row: number, col: number): boolean {
  if (isFreeCell(row, col)) return true;
  return Boolean(marks[row]?.[col]);
}

/** Returns a new marks matrix with every called number marked (FREE stays marked). */
export function applyCalledNumbers(marks: BingoMarks, card: BingoCard, called: Iterable<number>): BingoMarks {
  const calledSet = called instanceof Set ? (called as ReadonlySet<number>) : new Set<number>(called);
  return marks.map((row, r) =>
    row.map((marked, c) => isFreeCell(r, c) || Boolean(marked) || calledSet.has(card[r][c])),
  );
}

export function marksFromCalled(card: BingoCard, called: Iterable<number>): BingoMarks {
  return applyCalledNumbers(createEmptyMarks(), card, called);
}

export function isFullHouse(marks: BingoMarks): boolean {
  for (let r = 0; r < BOARD_SIZE; r += 1) {
    for (let c = 0; c < BOARD_SIZE; c += 1) {
      if (!isCellDaubed(marks, r, c)) return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------- win patterns

export type BingoWinKind = "row" | "column" | "diagonal" | "corners";

export interface BingoWinPattern {
  id: string;
  kind: BingoWinKind;
  label: string;
  cells: ReadonlyArray<readonly [number, number]>;
}

function buildWinPatterns(): BingoWinPattern[] {
  const patterns: BingoWinPattern[] = [];

  for (let r = 0; r < BOARD_SIZE; r += 1) {
    patterns.push({
      id: `row-${r + 1}`,
      kind: "row",
      label: `Row ${r + 1}`,
      cells: Array.from({ length: BOARD_SIZE }, (_, c) => [r, c] as const),
    });
  }

  for (let c = 0; c < BOARD_SIZE; c += 1) {
    patterns.push({
      id: `col-${c + 1}`,
      kind: "column",
      label: `Column ${BINGO_COLUMNS[c].letter}`,
      cells: Array.from({ length: BOARD_SIZE }, (_, r) => [r, c] as const),
    });
  }

  patterns.push({
    id: "diag-main",
    kind: "diagonal",
    label: "Diagonal ↘",
    cells: Array.from({ length: BOARD_SIZE }, (_, i) => [i, i] as const),
  });

  patterns.push({
    id: "diag-anti",
    kind: "diagonal",
    label: "Diagonal ↙",
    cells: Array.from({ length: BOARD_SIZE }, (_, i) => [i, BOARD_SIZE - 1 - i] as const),
  });

  patterns.push({
    id: "corners",
    kind: "corners",
    label: "Four Corners",
    cells: [
      [0, 0],
      [0, BOARD_SIZE - 1],
      [BOARD_SIZE - 1, 0],
      [BOARD_SIZE - 1, BOARD_SIZE - 1],
    ] as const,
  });

  return patterns;
}

/** Every winning pattern: 5 rows, 5 columns, 2 diagonals and four corners. */
export const WIN_PATTERNS: ReadonlyArray<BingoWinPattern> = buildWinPatterns();

export function findWinningPatterns(marks: BingoMarks): BingoWinPattern[] {
  return WIN_PATTERNS.filter((pattern) =>
    pattern.cells.every(([r, c]) => isCellDaubed(marks, r, c)),
  );
}

export function hasBingo(marks: BingoMarks): boolean {
  return findWinningPatterns(marks).length > 0;
}

/** "row-col" keys of every cell in a winning pattern (for highlighting). */
export function patternCellKeys(pattern: BingoWinPattern): string[] {
  return pattern.cells.map(([r, c]) => `${r}-${c}`);
}
