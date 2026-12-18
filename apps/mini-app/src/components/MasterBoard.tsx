import { BINGO_COLUMNS } from "../utils/bingo";

const NUMBERS_PER_COLUMN = 15;

/**
 * Master B-I-N-G-O calling board (numbers 1..75).
 * Column headers: B blue, I indigo, N purple, G green, O orange.
 * Uncalled: muted slate/purple. Called: orange/rust. Latest call: bright green.
 */
export function MasterBoard(props: { called: number[]; latest: number | null }) {
  const { called, latest } = props;
  const calledSet = new Set(called);

  return (
    <div className="grid grid-cols-5 gap-1" role="group" aria-label="Master bingo board">
      {BINGO_COLUMNS.map((column) => (
        <div key={column.letter} className="flex min-w-0 flex-col gap-1">
          <div
            className="flex h-7 items-center justify-center rounded-lg text-sm font-black text-white shadow-[0_3px_10px_rgba(0,0,0,0.35)]"
            style={{ backgroundColor: column.color }}
          >
            {column.letter}
          </div>
          {Array.from({ length: NUMBERS_PER_COLUMN }, (_, index) => {
            const number = column.min + index;
            const isLatest = latest === number;
            const isCalled = calledSet.has(number);
            return (
              <div
                key={number}
                className={`flex h-7 items-center justify-center rounded-lg border text-[11px] tabular-nums transition-colors duration-200 ${
                  isLatest
                    ? "animate-tile-pop border-white/70 bg-[#00e676] font-black text-[#04221a] shadow-[0_0_14px_rgba(0,230,118,0.7)]"
                    : isCalled
                      ? "border-white/10 bg-[#d94e14] font-extrabold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]"
                      : "border-white/[0.06] bg-[#1c1640]/80 font-bold text-white/40"
                }`}
              >
                {number}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
