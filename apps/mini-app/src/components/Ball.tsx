import { columnLetter, ballColor } from "../lib/format";

export function Ball({ n, size = "md", dim = false }: { n: number; size?: "sm" | "md" | "lg"; dim?: boolean }) {
  const dims =
    size === "lg"
      ? "h-20 w-20 text-3xl"
      : size === "md"
        ? "h-11 w-11 text-lg"
        : "h-8 w-8 text-xs";
  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${ballColor(n)} ${dims} font-extrabold text-white shadow-lg shadow-black/30 ring-2 ring-white/25 ${
        dim ? "opacity-35 saturate-50" : ""
      }`}
    >
      <span className="absolute left-2 top-1.5 h-2 w-3 -rotate-12 rounded-full bg-white/35 blur-[1px]" />
      <span className="relative">{n}</span>
      {size !== "sm" && (
        <span className="absolute -bottom-1 -left-1 flex h-4 w-4 items-center justify-center rounded-full bg-night-900 text-[9px] font-bold text-white/80 ring-1 ring-white/20">
          {columnLetter(Math.floor((n - 1) / 15))}
        </span>
      )}
    </div>
  );
}
