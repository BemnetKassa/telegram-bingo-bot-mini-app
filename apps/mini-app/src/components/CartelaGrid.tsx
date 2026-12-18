import {
  BINGO_COLUMNS,
  FREE_MARK,
  isCellDaubed,
  type BingoCard,
  type Marks,
} from "../utils/bingo";

export interface CartelaGridProps {
  card: BingoCard;
  /** Daubed-cell matrix. Cells are only rendered daubed when marks are passed. */
  marks?: Marks;
  /** Numbers already called in the live round (used to hint manually markable cells). */
  calledSet?: ReadonlySet<number>;
  /** When true and onCellClick is set, cells become tappable buttons. */
  interactive?: boolean;
  /** "row-col" keys of the winning pattern, highlighted with a gold ring. */
  winningCells?: ReadonlySet<string>;
  onCellClick?: (row: number, col: number) => void;
  size?: "preview" | "player";
  showHeader?: boolean;
}

function cellKey(row: number, col: number): string {
  return `${row}-${col}`;
}

export function CartelaGrid(props: CartelaGridProps) {
  const {
    card,
    marks,
    calledSet,
    interactive = false,
    winningCells,
    onCellClick,
    size = "preview",
    showHeader = true,
  } = props;

  const isPlayer = size === "player";

  return (
    <div className="w-full">
      {showHeader && (
        <div className="mb-1 grid grid-cols-5 gap-1">
          {BINGO_COLUMNS.map((column) => (
            <div
              key={column.letter}
              className={`flex items-center justify-center rounded-md font-black text-white ${
                isPlayer ? "h-5 text-[10px]" : "h-6 text-[11px]"
              }`}
              style={{ backgroundColor: column.color }}
            >
              {column.letter}
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-5 gap-1">
        {card.map((row, r) =>
          row.map((value, c) => {
            const free = value === FREE_MARK;
            const daubed = marks ? isCellDaubed(marks, r, c) : free;
            const called = !free && Boolean(calledSet?.has(value));
            const winning = Boolean(winningCells?.has(cellKey(r, c)));
            const clickable = interactive && !free && Boolean(onCellClick);

            const base = `relative flex aspect-square select-none items-center justify-center rounded-lg border font-extrabold tabular-nums transition-all duration-150 ${
              isPlayer ? "text-[11px] sm:text-xs" : "text-sm sm:text-base"
            }`;

            const look = winning
              ? "border-amber-200 bg-gradient-to-br from-amber-300 to-orange-400 text-[#2a1600] ring-2 ring-amber-200 shadow-[0_0_16px_rgba(253,230,138,0.75)]"
              : daubed
                ? free
                  ? "border-amber-200/70 bg-gradient-to-br from-amber-300 to-orange-400 text-[#2a1600] shadow-[0_0_12px_rgba(251,191,36,0.45)]"
                  : "border-white/35 bg-gradient-to-br from-[#00e676] to-[#00b894] text-[#04221a] shadow-[0_0_12px_rgba(0,230,118,0.45)]"
                : called && interactive
                  ? "border-cyan-300/60 bg-cyan-400/15 text-cyan-50 ring-1 ring-cyan-300/30"
                  : "border-white/10 bg-white/[0.055] text-white/90";

            const className = `${base} ${look} ${clickable ? "active:scale-90" : ""}`;
            const content = free ? (
              <span className="text-[8px] font-black leading-none tracking-wider sm:text-[9px]">FREE</span>
            ) : (
              value
            );

            if (clickable && onCellClick) {
              return (
                <button
                  key={cellKey(r, c)}
                  type="button"
                  onClick={() => onCellClick(r, c)}
                  aria-label={`${value}${daubed ? " marked" : ""}`}
                  aria-pressed={daubed}
                  className={className}
                >
                  {content}
                </button>
              );
            }

            return (
              <div key={cellKey(r, c)} className={className}>
                {content}
              </div>
            );
          }),
        )}
      </div>
    </div>
  );
}
