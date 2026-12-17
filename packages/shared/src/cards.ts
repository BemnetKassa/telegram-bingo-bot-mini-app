import { COLUMN_RANGES, FREE_MARK } from "./constants";
import { createRng, randInt } from "./rng";
import type { BingoCard } from "./types";

/**
 * Generate a 75-ball card: each column draws 5 distinct numbers from its
 * range; the centre cell is FREE_MARK.
 */
export function generateCard(rng: () => number): BingoCard {
  const columns: number[][] = COLUMN_RANGES.map(([min, max]) => {
    const pool = new Set<number>();
    while (pool.size < 5) pool.add(randInt(rng, min, max));
    // Shuffle draw order so columns are not sorted (looks random to players).
    const values = Array.from(pool);
    for (let i = values.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [values[i], values[j]] = [values[j], values[i]];
    }
    return values;
  });

  const card: BingoCard = [];
  for (let row = 0; row < 5; row++) {
    const cells: number[] = [];
    for (let col = 0; col < 5; col++) cells.push(columns[col][row]);
    card.push(cells);
  }
  card[2][2] = FREE_MARK;
  return card;
}

/**
 * Deterministic card for (seed, playerKey, index). The server generates cards
 * with this function and the seed is revealed after the round so anyone can
 * verify their cards.
 */
export function generateCardFor(seed: string, playerKey: string, index: number): BingoCard {
  return generateCard(createRng(`${seed}:card:${playerKey}:${index}`));
}
