export function formatCoins(n: number): string {
  return new Intl.NumberFormat("en-US").format(Math.round(n));
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function timeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const diff = Date.now() - t;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function shortSeed(seedHash: string): string {
  return seedHash.slice(0, 12);
}

export function columnLetter(col: number): string {
  return ["B", "I", "N", "G", "O"][col] ?? "";
}

export function ballColor(n: number): string {
  if (n <= 15) return "from-rose-500 to-pink-600";
  if (n <= 30) return "from-orange-500 to-amber-600";
  if (n <= 45) return "from-emerald-500 to-teal-600";
  if (n <= 60) return "from-sky-500 to-blue-600";
  return "from-violet-500 to-purple-600";
}
