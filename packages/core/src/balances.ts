import type { Account, AssetGroup, Currency, FinDb } from "./model";

export interface AccountBalance {
  account: Account;
  group: AssetGroup | undefined;
  currency: Currency | undefined;
  balance: number;
  balanceMain: number;
  isDebitRolled: boolean;
  linkedAccountName?: string;
  lastTxDate?: string;
}

export interface BalancesSummary {
  items: AccountBalance[];
  totalAssetsMain: number;
  totalLiabilitiesMain: number;
  netMain: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Compute per-account balances matching Realbyte Money Manager semantics:
 * - income / adjust_in: +amount on accountId
 * - expense / adjust_out: -amount on accountId
 * - transfer: -amount on accountId, +amountInDest on toAccountId
 * - debit cards (group.type === "debit" with linkedAccountId) roll their balance into their linked checking account.
 */
export function computeBalances(db: FinDb, includeAll = false): BalancesSummary {
  const curById = new Map(db.currencies.filter((c) => !c.deletedAt).map((c) => [c.id, c]));
  const grpById = new Map(db.assetGroups.filter((g) => !g.deletedAt).map((g) => [g.id, g]));
  const accs = db.accounts.filter((a) => !a.deletedAt);
  const accById = new Map(accs.map((a) => [a.id, a]));

  const rateOf = (acc: Account | undefined): number => {
    if (!acc) return 1;
    return curById.get(acc.currencyId)?.rateToMain || 1;
  };

  const ownBal = new Map<string, number>();
  const lastDate = new Map<string, string>();
  const touchDate = (accId: string, d: string) => {
    const prev = lastDate.get(accId);
    if (!prev || d > prev) lastDate.set(accId, d);
  };

  for (const a of accs) {
    ownBal.set(a.id, a.openingBalance || 0);
  }

  for (const tx of db.transactions) {
    if (tx.deletedAt) continue;
    const aId = tx.accountId;
    if (aId) touchDate(aId, tx.date);

    if (tx.type === "income" || tx.type === "adjust_in") {
      ownBal.set(aId, (ownBal.get(aId) ?? 0) + tx.amount);
    } else if (tx.type === "expense" || tx.type === "adjust_out") {
      ownBal.set(aId, (ownBal.get(aId) ?? 0) - tx.amount);
    } else if (tx.type === "transfer") {
      ownBal.set(aId, (ownBal.get(aId) ?? 0) - tx.amount);
      if (tx.toAccountId) {
        touchDate(tx.toAccountId, tx.date);
        const destAcc = accById.get(tx.toAccountId);
        const destRate = rateOf(destAcc);
        const destAmount =
          destAcc && curById.get(destAcc.currencyId)?.iso === tx.currencyIso
            ? tx.amount
            : destRate > 0
              ? tx.amountMain / destRate
              : tx.amount;
        ownBal.set(tx.toAccountId, (ownBal.get(tx.toAccountId) ?? 0) + destAmount);
      }
    }
  }

  const isDebitRolled = (a: Account): boolean => {
    const g = grpById.get(a.groupId);
    return g?.type === "debit" && Boolean(a.linkedAccountId);
  };

  const rolledInto = new Map<string, number>();
  for (const a of accs) {
    if (isDebitRolled(a) && a.linkedAccountId) {
      const b = ownBal.get(a.id) ?? 0;
      rolledInto.set(a.linkedAccountId, (rolledInto.get(a.linkedAccountId) ?? 0) + b);
    }
  }

  const sorted = [...accs].sort((a, b) => {
    const ga = grpById.get(a.groupId)?.order ?? 999;
    const gb = grpById.get(b.groupId)?.order ?? 999;
    if (ga !== gb) return ga - gb;
    return a.order - b.order;
  });

  const items: AccountBalance[] = [];
  let totalAssetsMain = 0;
  let totalLiabilitiesMain = 0;

  for (const a of sorted) {
    const g = grpById.get(a.groupId);
    if (!includeAll && (a.status !== "active" || !g)) continue;
    const cur = curById.get(a.currencyId);
    const debit = isDebitRolled(a);
    const bal = r2((ownBal.get(a.id) ?? 0) + (debit ? 0 : (rolledInto.get(a.id) ?? 0)));
    const balMain = r2(bal * (cur?.rateToMain ?? 1));

    if (a.status === "active" && !debit) {
      if (balMain >= 0) totalAssetsMain += balMain;
      else totalLiabilitiesMain += Math.abs(balMain);
    }

    items.push({
      account: a,
      group: g,
      currency: cur,
      balance: bal,
      balanceMain: balMain,
      isDebitRolled: debit,
      linkedAccountName: a.linkedAccountId ? accById.get(a.linkedAccountId)?.name : undefined,
      lastTxDate: lastDate.get(a.id),
    });
  }

  return {
    items,
    totalAssetsMain: r2(totalAssetsMain),
    totalLiabilitiesMain: r2(totalLiabilitiesMain),
    netMain: r2(totalAssetsMain - totalLiabilitiesMain),
  };
}
