/**
 * 433Bingo card + win-pattern math.
 *
 * Everything here is pure and deterministic so the Mini App, tests and any
 * future real-time service agree on the exact same cartelas.
 */

export const FREE_MARK = 0;
export const BOARD_SIZE = 5;
export const BALL_MAX = 75;
/** Cartelas 1..120 are selectable in the lobby grid ("1 to 100+"). */
export const CARTELA_COUNT = 120;

export type BingoCard = number[][];
export type Marks = boolean[][];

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

function xmur3(str: string): () => number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i += 1) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  };
}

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

/**
 * Build the 5x5 cartela for a given cartela number. Cartela #38 always yields
 * the exact same valid B-I-N-G-O card (B 1-15, I 16-30, N 31-45, G 46-60,
 * O 61-75, FREE centre).
 */
export function generateCartela(cartelaNumber: number): BingoCard {
  const key = Number.isFinite(cartelaNumber) ? Math.trunc(cartelaNumber) : 1;
  const rng = seededRng(`433bingo:cartela:${key}`);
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

export function isFreeCell(row: number, col: number): boolean {
  return row === 2 && col === 2;
}

// ---------------------------------------------------------------------- marking

export function createEmptyMarks(): Marks {
  return Array.from({ length: BOARD_SIZE }, (_, row) =>
    Array.from({ length: BOARD_SIZE }, (_, col) => isFreeCell(row, col)),
  );
}

export function isCellDaubed(marks: Marks, row: number, col: number): boolean {
  if (isFreeCell(row, col)) return true;
  return Boolean(marks[row]?.[col]);
}

/** Returns a new marks matrix with every called number marked (FREE stays marked). */
export function applyCalledNumbers(marks: Marks, card: BingoCard, called: Iterable<number>): Marks {
  const calledSet = called instanceof Set ? (called as ReadonlySet<number>) : new Set<number>(called);
  return marks.map((row, r) =>
    row.map((marked, c) => isFreeCell(r, c) || Boolean(marked) || calledSet.has(card[r][c])),
  );
}

export function marksFromCalled(card: BingoCard, called: Iterable<number>): Marks {
  return applyCalledNumbers(createEmptyMarks(), card, called);
}

export function isFullHouse(marks: Marks): boolean {
  for (let r = 0; r < BOARD_SIZE; r += 1) {
    for (let c = 0; c < BOARD_SIZE; c += 1) {
      if (!isCellDaubed(marks, r, c)) return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------- win patterns

export type WinKind = "row" | "column" | "diagonal" | "four_corners";

export interface WinPattern {
  id: string;
  kind: WinKind;
  label: string;
  cells: ReadonlyArray<readonly [number, number]>;
}

function buildWinPatterns(): WinPattern[] {
  const patterns: WinPattern[] = [];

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
    id: "four-corners",
    kind: "four_corners",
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

/** Every winning pattern: 5 rows, 5 columns, 2 diagonals and the 4 corners. */
export const WIN_PATTERNS: ReadonlyArray<WinPattern> = buildWinPatterns();

export function findWinningPatterns(marks: Marks): WinPattern[] {
  return WIN_PATTERNS.filter((pattern) =>
    pattern.cells.every(([r, c]) => isCellDaubed(marks, r, c)),
  );
}

export function hasBingo(marks: Marks): boolean {
  return findWinningPatterns(marks).length > 0;
}

/** "row-col" keys of every cell in a winning pattern (for highlighting). */
export function patternCellKeys(pattern: WinPattern): string[] {
  return pattern.cells.map(([r, c]) => `${r}-${c}`);
}
