export function usd(v: number, decimals = 2, symbol = "$"): string {
  const neg = v < 0;
  return `${neg ? "−" : ""}${symbol}${Math.abs(v).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function shortMoney(v: number, symbol = "$"): string {
  const a = Math.abs(v);
  const s = v < 0 ? "−" : "";
  if (a >= 1e6) return `${s}${symbol}${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (a >= 1e3) return `${s}${symbol}${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(/\.0$/, "")}k`;
  return `${s}${symbol}${Math.round(a)}`;
}

/** Amount with an explicit + or minus sign */
export function signed(v: number, fmt: (n: number) => string): string {
  return v === 0 ? fmt(0) : `${v > 0 ? "+" : "−"}${fmt(Math.abs(v))}`;
}

/** Cents per point, e.g. "1.35 cpp" */
export function fmtCpp(cpp: number): string {
  return `${cpp < 0 ? "−" : ""}${Math.abs(cpp).toFixed(2)} cpp`;
}

/** Points, compact from 10k up: "4,320 pts", "14.6k pts" */
export function fmtPoints(points: number): string {
  const k = points / 1000;
  return Math.abs(points) >= 10000
    ? `${k.toFixed(1).replace(/\.0$/, "")}k pts`
    : `${points.toLocaleString("en-US")} pts`;
}

/** Compact points subtext matching the transaction log: "15k pts · 1.44 cpp" */
export function fmtPointsSubtext(
  points: number | null | undefined,
  cpp: number | null | undefined,
): string | null {
  if (!points) return null;
  return cpp != null ? `${fmtPoints(points)} · ${fmtCpp(cpp)}` : fmtPoints(points);
}

export function fmtUsDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${Number(m)}/${Number(d)}/${y}`;
}

export function pct(a: number, b: number): number {
  return b ? (a / b) * 100 : 0;
}

export function fmtMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", {
    timeZone: "UTC",
    month: "short",
    year: "numeric",
  });
}

export function fmtShortMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  const mon = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", {
    timeZone: "UTC",
    month: "short",
  });
  return `${mon} ’${String(y).slice(2)}`;
}

export function fmtDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
}

export function fmtFullDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function fmtWeek([a, b]: [string, string]): string {
  if (a === b) return fmtDay(a);
  if (a.slice(0, 7) === b.slice(0, 7)) {
    return `${fmtDay(a)}–${Number(b.slice(8, 10))}`;
  }
  return `${fmtDay(a)}–${fmtDay(b)}`;
}

export function formatDelta(v: number, prev: number): { text: string; dir: "up" | "down" | "flat" } {
  const d = v - prev;
  if (Math.abs(d) < 0.5) return { text: "no change", dir: "flat" };
  const sign = d > 0 ? "+" : "−";
  const pctStr = prev > 0 ? ` (${sign}${Math.abs(pct(d, prev)).toFixed(1)}%)` : "";
  return {
    text: `${sign}${usd(Math.abs(d), 0)}${pctStr}`,
    dir: d > 0 ? "up" : "down",
  };
}
