import type { ComponentType } from "react";
import {
  IconArrowDown,
  IconArrowDownRight,
  IconArrowRight,
  IconCorners,
  type IconProps,
} from "./Icons";

export const MAIN_WINNING_RULE =
  "ቁጥሮች ሲጠሩ ከመጫወቻ ካርዶችን ላይ እየመረጥን ወደጎን ወይም ወደታች ወይም ወደሁለቱም አግዳሚ ወይም አራቱን ማእዘናት ከመረጥን ወዲአዉኑ ከታች በኩል bingo የሚለዉን በመንካት ማሸነፍ እንችላለን";

export interface WinningPattern {
  title: string;
  description: string;
  Icon: ComponentType<IconProps>;
}

export const WINNING_PATTERNS: readonly WinningPattern[] = [
  {
    title: "ወደጎን",
    description: "ማንኛውንም አግድም ረድፍ ማጠናቀቅ (5 ቁጥሮች በመስመር)",
    Icon: IconArrowRight,
  },
  {
    title: "ወደታች",
    description: "ማንኛውንም ቀጥ ያለ አምድ ማጠናቀቅ (5 ቁጥሮች በመስመር)",
    Icon: IconArrowDown,
  },
  {
    title: "አግዳሚ",
    description: "ማንኛውንም አግዳሚ መስመር ማጠናቀቅ (5 ቁጥሮች በአግዳሚ)",
    Icon: IconArrowDownRight,
  },
  {
    title: "አራቱን ማእዘናት",
    description: "የካርዱን አራቱን ማእዘን ቁጥሮች ማመልከት",
    Icon: IconCorners,
  },
];

export function GameRulesSection() {
  return (
    <section aria-label="Game Rules" className="mt-4">
      <article className="rounded-2xl glass-gold p-4">
        <h3 className="text-sm font-black tracking-tight text-amber-200">✨ Main Winning Rule</h3>
        <p className="mt-2 text-xs leading-relaxed text-white/75" lang="am">
          {MAIN_WINNING_RULE}
        </p>
      </article>

      <div className="mt-4">
        <h3 className="text-sm font-black tracking-tight text-white">Winning Patterns</h3>
        <ul className="mt-2.5 grid grid-cols-2 gap-2.5">
          {WINNING_PATTERNS.map(({ title, description, Icon }) => (
            <li
              key={title}
              className="rounded-2xl bg-white/[0.045] p-3 ring-1 ring-white/[0.08]"
            >
              <span
                className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-orange-400 via-orange-500 to-orange-600 text-white shadow-[0_8px_20px_-8px_rgba(249,115,22,0.85)] ring-1 ring-orange-200/35"
                data-testid="winning-pattern-icon"
              >
                <Icon width={20} height={20} />
              </span>
              <h4 className="mt-2.5 text-sm font-extrabold text-white" lang="am">
                {title}
              </h4>
              <p className="mt-1 text-[11px] leading-relaxed text-white/60" lang="am">
                {description}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
