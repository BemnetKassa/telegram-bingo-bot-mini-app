import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GameRulesSection, MAIN_WINNING_RULE, WINNING_PATTERNS } from "../src/components/GameRulesSection";

const EXPECTED_MAIN_RULE =
  "ቁጥሮች ሲጠሩ ከመጫወቻ ካርዶችን ላይ እየመረጥን ወደጎን ወይም ወደታች ወይም ወደሁለቱም አግዳሚ ወይም አራቱን ማእዘናት ከመረጥን ወዲአዉኑ ከታች በኩል bingo የሚለዉን በመንካት ማሸነፍ እንችላለን";

const EXPECTED_PATTERNS = [
  {
    title: "ወደጎን",
    description: "ማንኛውንም አግድም ረድፍ ማጠናቀቅ (5 ቁጥሮች በመስመር)",
  },
  {
    title: "ወደታች",
    description: "ማንኛውንም ቀጥ ያለ አምድ ማጠናቀቅ (5 ቁጥሮች በመስመር)",
  },
  {
    title: "አግዳሚ",
    description: "ማንኛውንም አግዳሚ መስመር ማጠናቀቅ (5 ቁጥሮች በአግዳሚ)",
  },
  {
    title: "አራቱን ማእዘናት",
    description: "የካርዱን አራቱን ማእዘን ቁጥሮች ማመልከት",
  },
];

describe("Game Rules section", () => {
  it("uses the exact requested Main Winning Rule text", () => {
    expect(MAIN_WINNING_RULE).toBe(EXPECTED_MAIN_RULE);
  });

  it("uses the exact requested text for all four winning patterns", () => {
    expect(WINNING_PATTERNS.map(({ title, description }) => ({ title, description }))).toEqual(
      EXPECTED_PATTERNS,
    );
  });

  it("renders the main rule and four pattern cards with icons inside orange circles", () => {
    const html = renderToStaticMarkup(<GameRulesSection />);

    expect(html).toContain("✨ Main Winning Rule");
    expect(html).toContain(EXPECTED_MAIN_RULE);
    expect(html).toContain("Winning Patterns");

    for (const { title, description } of EXPECTED_PATTERNS) {
      expect(html).toContain(title);
      expect(html).toContain(description);
    }

    const iconTags = [...html.matchAll(/<span[^>]*data-testid="winning-pattern-icon"[^>]*>/g)].map(
      ([tag]) => tag,
    );
    expect(iconTags).toHaveLength(4);
    for (const tag of iconTags) {
      expect(tag).toContain("rounded-full");
      expect(tag).toContain("from-orange-400");
      expect(tag).toContain("to-orange-600");
    }
  });
});
