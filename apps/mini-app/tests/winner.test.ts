import { describe, expect, it } from "vitest";
import type { BingoRoundState } from "@bingo/shared";
import {
  buildCartelaSvg,
  cartelaImageDataUri,
  patternCells,
} from "../src/components/CartelaImage";
import { mapServerRound } from "../src/services/socketGameService";
import { FREE_MARK, generateCartela } from "../src/utils/bingo";

describe("winner cartela image", () => {
  it("maps a winning pattern label to its highlighted cells", () => {
    expect([...patternCells("Row 1")].sort()).toEqual(["0-0", "0-1", "0-2", "0-3", "0-4"]);
    expect([...patternCells("Column B")].sort()).toEqual(["0-0", "1-0", "2-0", "3-0", "4-0"]);
    expect(patternCells("Diagonal ↘").has("2-2")).toBe(true);
    expect(patternCells("Diagonal ↘").size).toBe(5);
    expect([...patternCells("Four Corners")].sort()).toEqual(["0-0", "0-4", "4-0", "4-4"]);
    expect(patternCells("Not a pattern").size).toBe(0);
  });

  it("renders all B-I-N-G-O columns/numbers and shows every marked number with the winning line bolded", () => {
    const card = generateCartela(38);
    const row2 = card[1].filter((value) => value !== FREE_MARK);
    const extraMarked = [card[0][0], card[4][4]];
    const called = [...row2, ...extraMarked];
    const svg = buildCartelaSvg(card, patternCells("Row 2"), called);

    for (const letter of ["B", "I", "N", "G", "O"]) {
      expect(svg).toContain(`>${letter}</text>`);
    }
    for (const row of card) {
      for (const value of row) {
        if (value !== FREE_MARK) expect(svg).toContain(`>${value}</text>`);
      }
    }
    // Exactly the five winning-row cells get the bold gold winning style.
    expect(svg.match(/fill="url\(#win-fill\)"/g)).toHaveLength(5);
    // All other marked numbers (the two extra called numbers + FREE centre) show the marked style.
    expect(svg.match(/fill="url\(#mark-fill\)"/g)).toHaveLength(3);
    expect(svg).toContain(">FREE</text>");

    // Without called numbers only WIN + FREE are marked; a diagonal win still has five bold cells.
    const diagonal = buildCartelaSvg(card, patternCells("Diagonal ↘"));
    expect(diagonal.match(/fill="url\(#win-fill\)"/g)).toHaveLength(5);

    const uri = cartelaImageDataUri(card, patternCells("Row 2"), called);
    expect(uri.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(decodeURIComponent(uri.split(",")[1])).toBe(svg);
  });
});

describe("multi-winner server mapping", () => {
  const base: BingoRoundState = {
    roundNo: 3,
    gameId: "BBABC123",
    phase: "finished",
    stake: 10,
    registrationEndsAt: 100,
    liveStartedAt: 200,
    finishedAt: 1_000,
    nextRoundAt: 9_000,
    called: [1, 2, 3],
    takenCartelas: {},
    players: [],
    playerCartelas: [],
    derash: 30,
    winner: { kind: "you", name: "Abebe Kebede", cartela: 38, pattern: "Row 1", prize: 10 },
    winners: [
      { kind: "you", name: "Abebe Kebede", cartela: 38, pattern: "Row 1", prize: 10 },
      { kind: "other", name: "Sara Tesfaye", cartela: 45, pattern: "Column N", prize: 20 },
    ],
  };

  it("maps every winner with full name and cartela, keeping winner as the first entry", () => {
    const mapped = mapServerRound(base, 0);
    expect(mapped.winners).toEqual([
      { kind: "you", name: "Abebe Kebede", cartela: 38, pattern: "Row 1", prize: 10 },
      { kind: "other", name: "Sara Tesfaye", cartela: 45, pattern: "Column N", prize: 20 },
    ]);
    expect(mapped.winner).toEqual(mapped.winners?.[0]);
  });

  it("falls back to the legacy single winner field when winners is omitted", () => {
    const mapped = mapServerRound({ ...base, winners: undefined }, 0);
    expect(mapped.winners).toEqual([
      { kind: "you", name: "Abebe Kebede", cartela: 38, pattern: "Row 1", prize: 10 },
    ]);
    expect(mapped.winner).toEqual(mapped.winners?.[0]);
  });
});
