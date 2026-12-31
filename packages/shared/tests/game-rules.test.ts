import { describe, expect, it } from "vitest";
import {
  BALL_COUNT,
  COLUMN_RANGES,
  FREE_MARK,
  computePayouts,
  countCompletedLines,
  deriveBallOrder,
  findCompletedLines,
  generateCard,
  generateCardFor,
  hasFullHouse,
  isValidClaim,
  sha256Hex,
  createRng,
  randomSeed,
  randomCode,
} from "../src/index";
import { WINNING_LINES } from "../src/wins";

function calledFor(card: number[][], cells: ReadonlyArray<readonly [number, number]>): Set<number> {
  const called = new Set<number>();
  for (const [r, c] of cells) if (card[r][c] !== FREE_MARK) called.add(card[r][c]);
  return called;
}

describe("rng and fairness primitives", () => {
  it("derives the same ball order from the same seed", () => {
    const seed = "TESTSEED123";
    const a = deriveBallOrder(seed);
    const b = deriveBallOrder(seed);
    expect(a).toEqual(b);
    expect(a).toHaveLength(BALL_COUNT);
    expect(new Set(a).size).toBe(BALL_COUNT);
    expect(Math.min(...a)).toBe(1);
    expect(Math.max(...a)).toBe(75);
  });

  it("produces different orders for different seeds", () => {
    expect(deriveBallOrder("seed-a")).not.toEqual(deriveBallOrder("seed-b"));
  });

  it("hashes deterministically with sha256", () => {
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("abc")).toBe(sha256Hex("abc"));
    expect(sha256Hex("abc")).not.toBe(sha256Hex("abd"));
  });

  it("generates seeds and codes of the expected shape", () => {
    const seed = randomSeed();
    expect(seed).toMatch(/^[0-9A-HJKMNP-TV-Z]{32}$/);
    expect(randomSeed()).not.toBe(seed);
    expect(randomCode(8)).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
  });

  it("keeps the rng in [0, 1)", () => {
    const rng = createRng("unit");
    for (let i = 0; i < 500; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("card generation", () => {
  it("builds valid 5x5 cards with column ranges and a free centre", () => {
    for (let i = 0; i < 250; i++) {
      const card = generateCard(createRng(`card-${i}`));
      expect(card).toHaveLength(5);
      for (let r = 0; r < 5; r++) {
        expect(card[r]).toHaveLength(5);
        for (let c = 0; c < 5; c++) {
          const [min, max] = COLUMN_RANGES[c];
          const v = card[r][c];
          if (r === 2 && c === 2) {
            expect(v).toBe(FREE_MARK);
          } else {
            expect(v).toBeGreaterThanOrEqual(min);
            expect(v).toBeLessThanOrEqual(max);
          }
        }
      }
      // No duplicate numbers on a card.
      const flat = card.flat().filter((n) => n !== FREE_MARK);
      expect(new Set(flat).size).toBe(24);
    }
  });

  it("generates deterministic cards per seed, player and index", () => {
    const a = generateCardFor("SEED", "user-1", 0);
    const b = generateCardFor("SEED", "user-1", 0);
    const c = generateCardFor("SEED", "user-2", 0);
    const d = generateCardFor("SEED", "user-1", 1);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a).not.toEqual(d);
  });
});

describe("win detection", () => {
  const card = generateCard(createRng("win-test"));
  const row = WINNING_LINES.find((l) => l.kind === "row" && l.index === 1)!;
  const col = WINNING_LINES.find((l) => l.kind === "column" && l.index === 4)!;
  const diag = WINNING_LINES.find((l) => l.kind === "diagonal" && l.index === 0)!;
  const corners = WINNING_LINES.find((l) => l.kind === "corners")!;

  it("defines 5 rows, 5 columns, 2 diagonals and four corners", () => {
    expect(WINNING_LINES).toHaveLength(13);
    expect(WINNING_LINES.filter((l) => l.kind === "diagonal")).toHaveLength(2);
    expect(corners.cells).toEqual([
      [0, 0],
      [0, 4],
      [4, 0],
      [4, 4],
    ]);
    // Centre cell is part of both diagonals and is free.
    const centre = WINNING_LINES.filter((l) => l.kind === "diagonal").every((l) => l.cells.some(([r, c]) => r === 2 && c === 2));
    expect(centre).toBe(true);
  });

  it("detects a completed row, column, diagonal and four corners", () => {
    expect(countCompletedLines(card, calledFor(card, row.cells))).toBeGreaterThanOrEqual(1);
    expect(countCompletedLines(card, calledFor(card, col.cells))).toBeGreaterThanOrEqual(1);
    expect(findCompletedLines(card, calledFor(card, diag.cells)).some((l) => l.kind === "diagonal" && l.index === 0)).toBe(true);
    const cornerCalls = calledFor(card, corners.cells);
    expect(findCompletedLines(card, cornerCalls).some((l) => l.kind === "corners")).toBe(true);
    expect(isValidClaim(card, cornerCalls, "line")).toBe(true);
    cornerCalls.delete(card[4][4]);
    expect(findCompletedLines(card, cornerCalls).some((l) => l.kind === "corners")).toBe(false);
  });

  it("does not report a line when one cell is missing", () => {
    const called = calledFor(card, row.cells);
    const missing = card[row.index][0];
    called.delete(missing);
    expect(countCompletedLines(card, called)).toBe(0);
  });

  it("treats the free centre as always marked", () => {
    const topLeftToBottomRight = WINNING_LINES.find((l) => l.kind === "diagonal" && l.index === 0)!;
    const called = calledFor(card, topLeftToBottomRight.cells.filter(([r, c]) => !(r === 2 && c === 2)));
    expect(hasFullHouse(card, called)).toBe(false);
    expect(isValidClaim(card, called, "line")).toBe(true);
    expect(isValidClaim(card, called, "full_house")).toBe(false);
  });

  it("only reports full house when all 24 numbers are called", () => {
    const allButOne = new Set(card.flat().filter((n) => n !== FREE_MARK));
    const last = card[0][0];
    allButOne.delete(last);
    expect(hasFullHouse(card, allButOne)).toBe(false);
    allButOne.add(last);
    expect(hasFullHouse(card, allButOne)).toBe(true);
    expect(isValidClaim(card, allButOne, "full_house")).toBe(true);
  });
});

describe("payout math", () => {
  it("splits pot into line and full house pools minus rake", () => {
    const r = computePayouts({ pot: 1000, rule: { lineShareBps: 3000, rakeBps: 500 }, lineWinner: "alice", fullHouseWinner: "bob" });
    expect(r.rake).toBe(50);
    expect(r.distributable).toBe(950);
    expect(r.linePool).toBe(285);
    expect(r.fullHousePool).toBe(665);
    expect(r.payouts).toEqual([
      { userId: "alice", amount: 285, type: "line_win" },
      { userId: "bob", amount: 665, type: "full_house_win" },
    ]);
    expect(r.rake + r.totalPaid + r.undistributed).toBe(1000);
  });

  it("rolls the line pool into full house when nobody claimed a line", () => {
    const r = computePayouts({ pot: 1000, rule: { lineShareBps: 3000, rakeBps: 0 }, lineWinner: null, fullHouseWinner: "bob" });
    expect(r.linePool).toBe(0);
    expect(r.fullHousePool).toBe(1000);
    expect(r.payouts).toEqual([{ userId: "bob", amount: 1000, type: "full_house_win" }]);
  });

  it("rolls the full house pool into line when full house is unclaimed", () => {
    const r = computePayouts({ pot: 500, rule: { lineShareBps: 3000, rakeBps: 1000 }, lineWinner: "alice", fullHouseWinner: null });
    expect(r.rake).toBe(50);
    expect(r.payouts).toEqual([{ userId: "alice", amount: 450, type: "line_win" }]);
  });

  it("reports undistributed pot when there are no winners", () => {
    const r = computePayouts({ pot: 750, rule: { lineShareBps: 3000, rakeBps: 500 }, lineWinner: null, fullHouseWinner: null });
    expect(r.payouts).toEqual([]);
    expect(r.totalPaid).toBe(0);
    expect(r.rake + r.undistributed).toBe(750);
  });

  it("never loses or creates coins (remaining coin goes to full house)", () => {
    for (let pot = 0; pot < 400; pot++) {
      for (const lineShareBps of [0, 2500, 3000, 3333, 5000]) {
        const rakeBps = pot % 7 === 0 ? 500 : 0;
        const r = computePayouts({ pot, rule: { lineShareBps, rakeBps }, lineWinner: pot % 2 ? "a" : null, fullHouseWinner: "b" });
        expect(r.rake + r.totalPaid + r.undistributed).toBe(pot);
        for (const p of r.payouts) expect(Number.isInteger(p.amount) && p.amount > 0).toBe(true);
      }
    }
  });
});
