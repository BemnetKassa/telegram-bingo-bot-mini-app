import { columnLetter, ballColor } from "../lib/format";

/** Full 75-ball board with called numbers lit up. */
export function NumberBoard({ called }: { called: ReadonlySet<number> }) {
  const columns = [0, 1, 2, 3, 4].map((col) => {
    const start = col * 15 + 1;
    return Array.from({ length: 15 }, (_, i) => start + i);
  });

  return (
    <div className="grid grid-cols-5 gap-1.5">
      {columns.map((nums, col) => (
        <div key={col} className="flex flex-col gap-1">
          <div className="mb-0.5 rounded-md bg-white/10 py-1 text-center text-xs font-black tracking-widest text-indigo-200">
            {columnLetter(col)}
          </div>
          {nums.map((n) => {
            const isCalled = called.has(n);
            return (
              <div
                key={n}
                className={`flex h-6 items-center justify-center rounded-md text-[11px] font-bold tabular-nums transition-colors ${
                  isCalled
                    ? `bg-gradient-to-br ${ballColor(n)} text-white shadow-sm`
                    : "bg-white/[0.04] text-white/35"
                }`}
              >
                {n}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
