import type { ReactNode } from "react";

const TONES = {
  white: "text-white",
  gold: "text-amber-300",
  emerald: "text-emerald-300",
  cyan: "text-cyan-300",
  orange: "text-orange-300",
} as const;

export type InfoTone = keyof typeof TONES;

export function InfoCard(props: {
  label: string;
  value: ReactNode;
  tone?: InfoTone;
  className?: string;
  valueClassName?: string;
}) {
  const { label, value, tone = "white", className = "", valueClassName = "" } = props;
  return (
    <div className={`min-w-0 rounded-2xl glass px-1.5 py-2 text-center ${className}`}>
      <p className="truncate text-[8px] font-bold uppercase tracking-wider text-white/45">{label}</p>
      <p
        className={`mt-0.5 truncate text-[13px] font-extrabold leading-tight tabular-nums ${TONES[tone]} ${valueClassName}`}
      >
        {value}
      </p>
    </div>
  );
}
