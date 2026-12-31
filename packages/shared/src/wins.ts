import { FREE_MARK } from "./constants";
import type { BingoCard, ClaimType } from "./types";

export type LineKind = "row" | "column" | "diagonal" | "corners";

export interface LineDefinition {
  kind: LineKind;
  index: number;
  cells: ReadonlyArray<readonly [number, number]>;
}

function buildLines(): LineDefinition[] {
  const lines: LineDefinition[] = [];
  for (let r = 0; r < 5; r++) {
    lines.push({ kind: "row", index: r, cells: Array.from({ length: 5 }, (_, c) => [r, c] as const) });
  }
  for (let c = 0; c < 5; c++) {
    lines.push({ kind: "column", index: c, cells: Array.from({ length: 5 }, (_, r) => [r, c] as const) });
  }
  lines.push({ kind: "diagonal", index: 0, cells: Array.from({ length: 5 }, (_, i) => [i, i] as const) });
  lines.push({ kind: "diagonal", index: 1, cells: Array.from({ length: 5 }, (_, i) => [i, 4 - i] as const) });
  lines.push({
    kind: "corners",
    index: 0,
    cells: [
      [0, 0],
      [0, 4],
      [4, 0],
      [4, 4],
    ] as const,
  });
  return lines;
}

/** All 13 winning patterns on a 5x5 card: 5 rows, 5 columns, 2 diagonals and four corners. */
export const WINNING_LINES: ReadonlyArray<LineDefinition> = buildLines();

/** A cell counts as marked when it is the free centre or its number was called. */
export function isCellMarked(
  card: BingoCard,
  row: number,
  col: number,
  called: ReadonlySet<number>,
): boolean {
  const value = card[row]?.[col];
  if (value === undefined) return false;
  return value === FREE_MARK || called.has(value);
}

/** Every fully marked pattern (rows, columns, diagonals, four corners) on the card. */
export function findCompletedLines(card: BingoCard, called: ReadonlySet<number>): LineDefinition[] {
  return WINNING_LINES.filter((line) =>
    line.cells.every(([r, c]) => isCellMarked(card, r, c, called)),
  );
}

export function countCompletedLines(card: BingoCard, called: ReadonlySet<number>): number {
  return findCompletedLines(card, called).length;
}

/** True when all 25 cells are marked (the free centre is always marked). */
export function hasFullHouse(card: BingoCard, called: ReadonlySet<number>): boolean {
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      if (!isCellMarked(card, r, c, called)) return false;
    }
  }
  return true;
}

/** Server-side claim validation for a single card. */
export function isValidClaim(card: BingoCard, called: ReadonlySet<number>, type: ClaimType): boolean {
  return type === "line" ? countCompletedLines(card, called) > 0 : hasFullHouse(card, called);
}
