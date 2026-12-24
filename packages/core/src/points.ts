import type { Transaction } from "./model";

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
