import { describe, expect, it } from "vitest";
import {
  BINGO_COLUMNS,
  BOARD_SIZE,
  CARTELA_COUNT,
  FREE_MARK,
  MAX_CARTELAS_PER_PLAYER,
  WIN_PATTERNS,
  applyCalledNumbers,
  ballLabel,
  columnFor,
  createEmptyMarks,
  findWinningPatterns,
  generateCartela,
  isFullHouse,
  marksFromCalled,
  type Marks,
} from "../src/utils/bingo";

function blankMarks(): Marks {
  return Array.from({ length: BOARD_SIZE }, () => Array.from({ length: BOARD_SIZE }, () => false));
}

describe("deterministic cartela generation", () => {
  it("uses the 600-cartela pool and the 3-cartela per-round limit", () => {
    expect(CARTELA_COUNT).toBe(600);
    expect(MAX_CARTELAS_PER_PLAYER).toBe(3);
  });

  it("Cartela #38 always produces the exact same card", () => {
    const a = generateCartela(38);
    const b = generateCartela(38);
    expect(a).toEqual(b);
    expect(a).toHaveLength(5);
    expect(a.every((row) => row.length === 5)).toBe(true);
  });

  it("produces different cards for different cartela numbers", () => {
    expect(generateCartela(38)).not.toEqual(generateCartela(39));
  });

  it("cells follow B-I-N-G-O column ranges with FREE centre and no duplicates", () => {
    for (let cartela = 1; cartela <= CARTELA_COUNT; cartela += 1) {
      const card = generateCartela(cartela);
      BINGO_COLUMNS.forEach((column, col) => {
        const values: number[] = [];
        for (let row = 0; row < BOARD_SIZE; row += 1) {
          const value = card[row][col];
          if (row === 2 && col === 2) {
            expect(value).toBe(FREE_MARK);
            continue;
          }
          expect(value).toBeGreaterThanOrEqual(column.min);
          expect(value).toBeLessThanOrEqual(column.max);
          values.push(value);
        }
        expect(new Set(values).size).toBe(values.length);
        expect(values).toHaveLength(col === 2 ? 4 : 5);
      });
    }
  });

  it("generates 600 unique cartelas", () => {
    const signatures = new Set<string>();
    for (let cartela = 1; cartela <= CARTELA_COUNT; cartela += 1) {
      const card = generateCartela(cartela);
      signatures.add(card.map((row) => row.join(",")).join("|"));
    }
    expect(signatures.size).toBe(CARTELA_COUNT);
  });
});

describe("ball helpers", () => {
  it("maps numbers 1..75 to the right column", () => {
    expect(columnFor(1)?.letter).toBe("B");
    expect(columnFor(15)?.letter).toBe("B");
    expect(columnFor(16)?.letter).toBe("I");
    expect(columnFor(31)?.letter).toBe("N");
    expect(columnFor(46)?.letter).toBe("G");
    expect(columnFor(60)?.letter).toBe("G");
    expect(columnFor(61)?.letter).toBe("O");
    expect(columnFor(75)?.letter).toBe("O");
    expect(columnFor(0)).toBeNull();
    expect(columnFor(76)).toBeNull();
    expect(ballLabel(45)).toBe("N-45");
  });
});

describe("marks and line-only win patterns", () => {
  it("only the FREE centre is pre-marked", () => {
    const marks = createEmptyMarks();
    expect(marks[2][2]).toBe(true);
    expect(marks.flat().filter(Boolean)).toHaveLength(1);
  });

  it("marks called numbers on the card and adds the FREE centre", () => {
    const card = generateCartela(38);
    const called = [card[0][0], card[4][4]];
    const marks = marksFromCalled(card, called);
    expect(marks[0][0]).toBe(true);
    expect(marks[4][4]).toBe(true);
    expect(marks[2][2]).toBe(true);
    // A number that is on the card but was not called stays unmarked.
    let foundUnmarked = false;
    for (let r = 0; r < 5 && !foundUnmarked; r += 1) {
      for (let c = 0; c < 5 && !foundUnmarked; c += 1) {
        if ((r !== 0 || c !== 0) && (r !== 4 || c !== 4) && !(r === 2 && c === 2)) {
          expect(marks[r][c]).toBe(false);
          foundUnmarked = true;
        }
      }
    }
    const again = applyCalledNumbers(marks, card, [card[1][1]]);
    expect(again[1][1]).toBe(true);
    expect(again).not.toBe(marks);
    expect(marks[1][1]).toBe(false);
  });

  it("detects every row as a winning pattern (FREE centre counts)", () => {
    for (let row = 0; row < 5; row += 1) {
      const marks = blankMarks();
      for (let col = 0; col < 5; col += 1) marks[row][col] = true;
      const ids = findWinningPatterns(marks).map((p) => p.id);
      expect(ids).toContain(`row-${row + 1}`);
    }
    const card = generateCartela(38);
    const row = card[2].map((_, c) => [2, c] as const).filter(([, c]) => c !== 2);
    const called = row.map(([r, c]) => card[r][c]);
    expect(findWinningPatterns(marksFromCalled(card, called)).map((p) => p.label)).toContain("Row 3");
  });

  it("detects every column as a winning pattern (FREE centre counts)", () => {
    for (let col = 0; col < 5; col += 1) {
      const marks = blankMarks();
      for (let row = 0; row < 5; row += 1) marks[row][col] = true;
      const ids = findWinningPatterns(marks).map((p) => p.id);
      expect(ids).toContain(`col-${col + 1}`);
    }
  });

  it("detects both diagonals (FREE centre counts)", () => {
    const main = blankMarks();
    const anti = blankMarks();
    for (let i = 0; i < 5; i += 1) {
      main[i][i] = true;
      anti[i][4 - i] = true;
    }
    expect(findWinningPatterns(main).map((p) => p.id)).toContain("diag-main");
    expect(findWinningPatterns(anti).map((p) => p.id)).toContain("diag-anti");

    const centreCounts = blankMarks();
    for (let i = 0; i < 5; i += 1) {
      if (i !== 2) centreCounts[i][i] = true;
    }
    expect(findWinningPatterns(centreCounts).map((p) => p.id)).toContain("diag-main");

    centreCounts[0][0] = false;
    expect(findWinningPatterns(centreCounts).map((p) => p.id)).not.toContain("diag-main");
  });

  it("defines rows, columns, diagonals and four corners — no full-house pattern", () => {
    expect(WIN_PATTERNS).toHaveLength(13);
    expect(WIN_PATTERNS.map((p) => p.id)).toContain("corners");
    expect(WIN_PATTERNS.map((p) => p.id).some((id) => /full/i.test(id))).toBe(false);

    const corners = blankMarks();
    corners[0][0] = true;
    corners[0][4] = true;
    corners[4][0] = true;
    corners[4][4] = true;
    expect(findWinningPatterns(corners).map((p) => p.id)).toEqual(["corners"]);
    expect(findWinningPatterns(corners)[0]?.label).toBe("Four Corners");

    // Missing one corner is not a win.
    corners[4][4] = false;
    expect(findWinningPatterns(corners)).toEqual([]);

    // Called corner numbers on a real card complete the four-corners pattern.
    const card = generateCartela(38);
    const cornerCalls = [
      card[0][0],
      card[0][4],
      card[4][0],
      card[4][4],
    ];
    expect(findWinningPatterns(marksFromCalled(card, cornerCalls)).map((p) => p.id)).toContain("corners");

    const full = blankMarks().map((row) => row.map(() => true));
    expect(isFullHouse(full)).toBe(true);
    // Full house satisfies every winning pattern.
    expect(findWinningPatterns(full)).toHaveLength(WIN_PATTERNS.length);
  });

  it("detects multiple simultaneous line wins", () => {
    const marks = blankMarks();
    marks[0] = [true, true, true, true, true];
    marks[2][2] = true;
    for (let i = 0; i < 5; i += 1) marks[i][2] = true;
    const patterns = findWinningPatterns(marks);
    expect(patterns.map((p) => p.id)).toEqual(expect.arrayContaining(["row-1", "col-3"]));
  });
});
