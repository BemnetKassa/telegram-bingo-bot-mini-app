import { useMemo } from "react";
import { findCompletedLines, FREE_MARK, type BingoCard } from "@bingo/shared";

const HEADERS = ["B", "I", "N", "G", "O"] as const;

export function CardView({
  numbers,
  called,
  index,
  compact = false,
}: {
  numbers: BingoCard;
  called: ReadonlySet<number>;
  index: number;
  compact?: boolean;
}) {
  const lineCells = useMemo(() => {
    const cells = new Set<string>();
    for (const line of findCompletedLines(numbers, called)) {
      for (const [r, c] of line.cells) cells.add(`${r}:${c}`);
    }
    return cells;
  }, [numbers, called]);

  const fullHouse = lineCells.size === 25;

  return (
    <div className="rounded-2xl border border-white/10 bg-black/25 p-2 shadow-lg shadow-black/20">
      <div className="mb-1.5 flex items-center justify-between px-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-white/50">Card {index + 1}</span>
        {fullHouse && (
          <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">FULL HOUSE</span>
        )}
      </div>
      <div className="grid grid-cols-5 gap-1">
        {HEADERS.map((h) => (
          <div key={h} className="py-0.5 text-center text-[11px] font-black tracking-widest text-indigo-300">
            {h}
          </div>
        ))}
        {numbers.map((row, r) =>
          row.map((value, c) => {
            const free = value === FREE_MARK;
            const marked = free || called.has(value);
            const inLine = lineCells.has(`${r}:${c}`);
            return (
              <div
                key={`${r}:${c}`}
                className={`card-tile aspect-square ${compact ? "text-[13px]" : "text-[15px]"} ${
                  marked ? "card-tile-marked" : ""
                } ${inLine ? "card-tile-line" : ""}`}
              >
                {free ? <span className="text-[10px] font-black tracking-wide">FREE</span> : value}
              </div>
            );
          }),
        )}
      </div>
    </div>
  );
}
