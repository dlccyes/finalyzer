import type { FinDb, Transaction } from "./model";

/**
 * Cents per point: the cash price saved, after what was still paid in cash.
 * Null without points or a cash price. All money is in main currency.
 */
export function centsPerPoint(
  points: number | null | undefined,
  cashPrice: number | null | undefined,
  paid: number,
): number | null {
  if (!points || cashPrice == null) return null;
  const cpp = ((cashPrice - paid) / points) * 100;
  return Number.isFinite(cpp) ? cpp : null;
}

export function transactionCpp(tx: Pick<Transaction, "points" | "pointsCashPrice" | "amountMain">): number | null {
  return centsPerPoint(tx.points, tx.pointsCashPrice, tx.amountMain);
}

export interface PointsTotals {
  count: number;
  points: number;
  /** Cash price minus what was paid, over redemptions with a cash price */
  value: number;
  /** Total value over total points, so big redemptions weigh more; null without any cash price */
  cpp: number | null;
}

export interface PointsStats extends PointsTotals {
  /** Newest first */
  redemptions: Array<{ tx: Transaction; cpp: number | null }>;
  /** By category ID, most points first */
  byCategory: Array<PointsTotals & { key: string }>;
  /** By calendar year, newest first */
  byYear: Array<PointsTotals & { key: string }>;
}

function totals(txs: Transaction[]): PointsTotals {
  let points = 0;
  let pricedPoints = 0;
  let value = 0;
  for (const t of txs) {
    points += t.points ?? 0;
    if (t.pointsCashPrice == null) continue;
    pricedPoints += t.points ?? 0;
    value += t.pointsCashPrice - t.amountMain;
  }
  return {
    count: txs.length,
    points,
    value: Math.round(value * 100) / 100,
    cpp: pricedPoints ? (value / pricedPoints) * 100 : null,
  };
}

function groupTotals(txs: Transaction[], keyOf: (t: Transaction) => string) {
  const groups = new Map<string, Transaction[]>();
  for (const t of txs) {
    const key = keyOf(t);
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  return [...groups].map(([key, list]) => ({ key, ...totals(list) }));
}

/** Points and miles spent, optionally in one calendar year. */
export function computePointsStats(db: Pick<FinDb, "transactions">, year?: string | null): PointsStats {
  const txs = db.transactions
    .filter((t) => !t.deletedAt && t.points && (!year || t.date.startsWith(`${year}-`)))
    .sort((a, b) => (a.date !== b.date ? (a.date > b.date ? -1 : 1) : b.timestamp - a.timestamp));
  return {
    ...totals(txs),
    redemptions: txs.map((tx) => ({ tx, cpp: transactionCpp(tx) })),
    byCategory: groupTotals(txs, (t) => t.categoryId ?? "").sort((a, b) => b.points - a.points),
    byYear: groupTotals(txs, (t) => t.date.slice(0, 4)).sort((a, b) => (a.key > b.key ? -1 : 1)),
  };
}
