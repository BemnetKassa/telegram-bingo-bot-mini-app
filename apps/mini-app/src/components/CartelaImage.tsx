import { useMemo } from "react";
import {
  BINGO_COLUMNS,
  FREE_MARK,
  WIN_PATTERNS,
  generateCartela,
  patternCellKeys,
  type BingoCard,
} from "../utils/bingo";

const VIEW_WIDTH = 340;
const MARGIN = 14;
const GAP = 6;
const HEADER_HEIGHT = 34;
const CELL_SIZE = (VIEW_WIDTH - MARGIN * 2 - GAP * 4) / 5;
const BODY_TOP = MARGIN + HEADER_HEIGHT + GAP;
const VIEW_HEIGHT = BODY_TOP + CELL_SIZE * 5 + GAP * 4 + MARGIN;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function cellKey(row: number, col: number): string {
  return `${row}-${col}`;
}

/**
 * Render a winner's 5x5 cartela as a standalone SVG: colored B-I-N-G-O column
 * headers, all 25 cells, every marked/called number shown in green and the
 * winning line bolded in gold.
 */
export function buildCartelaSvg(
  card: BingoCard,
  winningCells: ReadonlySet<string> = new Set(),
  called: readonly number[] = [],
): string {
  const calledSet = new Set(called);
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${VIEW_WIDTH}" height="${VIEW_HEIGHT}" viewBox="0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}" font-family="Inter, 'Segoe UI', Arial, sans-serif">`,
  );
  parts.push(
    `<defs>
      <linearGradient id="card-bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#2a1a5e"/>
        <stop offset="0.55" stop-color="#1b1445"/>
        <stop offset="1" stop-color="#120f2d"/>
      </linearGradient>
      <linearGradient id="mark-fill" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#00e676"/>
        <stop offset="1" stop-color="#00b894"/>
      </linearGradient>
      <linearGradient id="win-fill" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#fde68a"/>
        <stop offset="0.55" stop-color="#fbbf24"/>
        <stop offset="1" stop-color="#fb923c"/>
      </linearGradient>
      <filter id="win-glow" x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow dx="0" dy="0" stdDeviation="3" flood-color="#fbbf24" flood-opacity="0.85"/>
      </filter>
    </defs>`,
  );
  parts.push(
    `<rect x="1" y="1" width="${VIEW_WIDTH - 2}" height="${VIEW_HEIGHT - 2}" rx="18" fill="url(#card-bg)" stroke="#fcd34d" stroke-opacity="0.35" stroke-width="2"/>`,
  );

  // B-I-N-G-O headers
  BINGO_COLUMNS.forEach((column, col) => {
    const x = MARGIN + col * (CELL_SIZE + GAP);
    parts.push(
      `<rect x="${x.toFixed(2)}" y="${MARGIN}" width="${CELL_SIZE.toFixed(2)}" height="${HEADER_HEIGHT}" rx="8" fill="${column.color}"/>`,
      `<text x="${(x + CELL_SIZE / 2).toFixed(2)}" y="${(MARGIN + HEADER_HEIGHT / 2).toFixed(2)}" text-anchor="middle" dominant-baseline="central" font-size="18" font-weight="900" fill="#ffffff">${escapeXml(column.letter)}</text>`,
    );
  });

  // 5x5 cells: all marked numbers are highlighted, with the winning line bolded in gold.
  card.forEach((row, r) => {
    row.forEach((value, c) => {
      const x = MARGIN + c * (CELL_SIZE + GAP);
      const y = BODY_TOP + r * (CELL_SIZE + GAP);
      const free = value === FREE_MARK;
      const winning = winningCells.has(cellKey(r, c));
      const marked = free || calledSet.has(value);

      if (winning) {
        parts.push(
          `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${CELL_SIZE.toFixed(2)}" height="${CELL_SIZE.toFixed(2)}" rx="9" fill="url(#win-fill)" stroke="#fef3c7" stroke-width="2.5" filter="url(#win-glow)"/>`,
        );
      } else if (marked) {
        parts.push(
          `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${CELL_SIZE.toFixed(2)}" height="${CELL_SIZE.toFixed(2)}" rx="9" fill="url(#mark-fill)" stroke="#d1fae5" stroke-opacity="0.75" stroke-width="1.5"/>`,
        );
      } else {
        parts.push(
          `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${CELL_SIZE.toFixed(2)}" height="${CELL_SIZE.toFixed(2)}" rx="9" fill="#221a55" stroke="#ffffff" stroke-opacity="0.14" stroke-width="1.2"/>`,
        );
      }

      const centerX = (x + CELL_SIZE / 2).toFixed(2);
      const centerY = (y + CELL_SIZE / 2).toFixed(2);
      if (free) {
        parts.push(
          `<text x="${centerX}" y="${centerY}" text-anchor="middle" dominant-baseline="central" font-size="9" font-weight="900" letter-spacing="0.6" fill="${winning ? "#2a1600" : "#04221a"}">FREE</text>`,
        );
      } else {
        parts.push(
          `<text x="${centerX}" y="${centerY}" text-anchor="middle" dominant-baseline="central" font-size="21" font-weight="${winning ? "900" : "800"}" fill="${winning || marked ? "#04221a" : "#f8fafc"}">${value}</text>`,
        );
      }
    });
  });

  parts.push("</svg>");
  return parts.join("");
}

export function cartelaImageDataUri(
  card: BingoCard,
  winningCells: ReadonlySet<string> = new Set(),
  called: readonly number[] = [],
): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildCartelaSvg(card, winningCells, called))}`;
}

export function patternCells(pattern: string): Set<string> {
  const normalized = pattern.trim().toLowerCase();
  const matched =
    WIN_PATTERNS.find((entry) => entry.label.toLowerCase() === normalized) ??
    WIN_PATTERNS.find((entry) => normalized.startsWith(entry.kind));
  return new Set(matched ? patternCellKeys(matched) : []);
}

export interface CartelaImageProps {
  cartela: number;
  /** Winning line label (Row 1, Column B, Diagonal ↘...) to highlight. */
  pattern: string;
  /** All numbers called in the round, shown as marked alongside the winning pattern. */
  called?: readonly number[];
  className?: string;
}

/** Winner cartela rendered as a responsive image with marked numbers and the bold winning pattern. */
export function CartelaImage({ cartela, pattern, called = [], className = "" }: CartelaImageProps) {
  const winningCells = useMemo(() => patternCells(pattern), [pattern]);
  const src = useMemo(
    () => cartelaImageDataUri(generateCartela(cartela), winningCells, called),
    [cartela, winningCells, called],
  );

  return (
    <img
      src={src}
      alt={`Cartela #${cartela} with all marked numbers and winning ${pattern} pattern highlighted`}
      className={`block h-auto w-full select-none rounded-2xl ${className}`}
      draggable={false}
    />
  );
}
