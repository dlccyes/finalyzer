import {
  computeEquityPositions,
  destLeg,
  equityAccountIds,
  sourceLeg,
  transferDestAmount,
  type EquityPosition,
} from "./equity";
import type { Account, AssetGroup, Currency, FinDb, Transaction } from "./model";

export interface AccountTxBalanceRow {
  tx: Transaction;
  /** Signed balance change in the account's native currency */
  delta: number;
  /** Signed balance change in main currency */
  deltaMain: number;
  /** Signed change of the equity side, in the account's native currency (0 outside equity accounts) */
  equityDelta: number;
  /** Account balance immediately after this transaction (native currency) */
  balanceAfter: number;
  /** Account balance immediately after this transaction (main currency) */
  balanceAfterMain: number;
  /** Present when the transaction was recorded on a rolled-up debit card linked to this account */
  viaDebitAccountName?: string;
}

export interface AccountBalance {
  account: Account;
  group: AssetGroup | undefined;
  currency: Currency | undefined;
  /** Cash balance today, including what came after an equity account's last snapshot */
  balance: number;
  balanceMain: number;
  /** Cash, equity and gain of an equity account at its last snapshot (native currency) */
  equity?: EquityPosition;
  /** What the account is worth: the cash balance, or the last snapshot of an equity account */
  totalMain: number;
  isDebitRolled: boolean;
  linkedAccountName?: string;
  linkedBalance?: number;
  linkedBalanceMain?: number;
  linkedCurrency?: Currency;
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
 * Compute per-account cash balances matching Realbyte Money Manager semantics:
 * - income / adjust_in: +amount on accountId
 * - expense / adjust_out: -amount on accountId
 * - transfer: -amount on accountId, +amountInDest on toAccountId
 * - the equity side of an equity account never touches its cash balance (see equity.ts)
 * - debit cards (group.type === "debit" with linkedAccountId) roll their balance into their linked checking account.
 */
export function computeBalances(db: FinDb, includeAll = false): BalancesSummary {
  const curById = new Map(db.currencies.filter((c) => !c.deletedAt).map((c) => [c.id, c]));
  const grpById = new Map(db.assetGroups.filter((g) => !g.deletedAt).map((g) => [g.id, g]));
  const accs = db.accounts.filter((a) => !a.deletedAt && a.status !== "deleted");
  const accById = new Map(accs.map((a) => [a.id, a]));

  const equityIds = equityAccountIds(db);
  const positions = equityIds.size > 0 ? computeEquityPositions(db) : new Map<string, EquityPosition>();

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

    const srcCash = sourceLeg(tx) === "cash";
    if (tx.type === "income" || tx.type === "adjust_in") {
      if (srcCash) ownBal.set(aId, (ownBal.get(aId) ?? 0) + tx.amount);
    } else if (tx.type === "expense" || tx.type === "adjust_out") {
      if (srcCash) ownBal.set(aId, (ownBal.get(aId) ?? 0) - tx.amount);
    } else if (tx.type === "transfer") {
      if (srcCash) ownBal.set(aId, (ownBal.get(aId) ?? 0) - tx.amount);
      if (tx.toAccountId) {
        touchDate(tx.toAccountId, tx.date);
        if (destLeg(tx) === "cash") {
          const destAmount = transferDestAmount(tx, accById.get(tx.toAccountId), curById);
          ownBal.set(tx.toAccountId, (ownBal.get(tx.toAccountId) ?? 0) + destAmount);
        }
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
    if (!g && !includeAll) continue;
    const cur = curById.get(a.currencyId);
    const debit = isDebitRolled(a);
    const bal = r2((ownBal.get(a.id) ?? 0) + (debit ? 0 : (rolledInto.get(a.id) ?? 0)));
    const balMain = r2(bal * (cur?.rateToMain ?? 1));
    const equity = positions.get(a.id);
    const totalMain = equity ? r2(equity.total * (cur?.rateToMain ?? 1)) : balMain;

    // Hidden vs active is purely UI visibility; totals always include all live non-deleted accounts.
    if (g && !debit) {
      if (totalMain >= 0) totalAssetsMain += totalMain;
      else totalLiabilitiesMain += Math.abs(totalMain);
    }

    if (!includeAll && a.status !== "active") continue;

    const linkedAcc = debit && a.linkedAccountId ? accById.get(a.linkedAccountId) : undefined;
    const linkedCur = linkedAcc ? curById.get(linkedAcc.currencyId) : undefined;
    const linkedBal = linkedAcc
      ? r2((ownBal.get(linkedAcc.id) ?? 0) + (isDebitRolled(linkedAcc) ? 0 : (rolledInto.get(linkedAcc.id) ?? 0)))
      : undefined;
    const linkedBalMain =
      linkedBal !== undefined ? r2(linkedBal * (linkedCur?.rateToMain ?? 1)) : undefined;

    items.push({
      account: a,
      group: g,
      currency: cur,
      balance: bal,
      balanceMain: balMain,
      equity,
      totalMain,
      isDebitRolled: debit,
      linkedAccountName: a.linkedAccountId ? accById.get(a.linkedAccountId)?.name : undefined,
      linkedBalance: linkedBal,
      linkedBalanceMain: linkedBalMain,
      linkedCurrency: linkedCur,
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

/** Balance of one account at the end of each day it changed, oldest first, in its own currency. */
export function accountBalanceSeries(db: FinDb, accountId: string): Array<{ date: string; value: number }> {
  const byDay = new Map<string, number>();
  for (const { tx, balanceAfter } of computeAccountRunningBalances(db, accountId).reverse()) {
    byDay.set(tx.date, balanceAfter);
  }
  return [...byDay].map(([date, value]) => ({ date, value }));
}

/**
 * Compute transactions for a single account (including rolled-up linked debit cards
 * for checking/bank accounts) with the exact running balance immediately after each
 * transaction, returned newest-first.
 */
export function computeAccountRunningBalances(db: FinDb, accountId: string): AccountTxBalanceRow[] {
  const curById = new Map(db.currencies.filter((c) => !c.deletedAt).map((c) => [c.id, c]));
  const grpById = new Map(db.assetGroups.filter((g) => !g.deletedAt).map((g) => [g.id, g]));
  const accs = db.accounts.filter((a) => !a.deletedAt && a.status !== "deleted");
  const accById = new Map(accs.map((a) => [a.id, a]));

  const target = accById.get(accountId);
  if (!target) return [];

  const rateOf = (acc: Account | undefined): number => {
    if (!acc) return 1;
    return curById.get(acc.currencyId)?.rateToMain || 1;
  };

  const targetGroup = grpById.get(target.groupId);
  const targetIsDebitRolled = targetGroup?.type === "debit" && Boolean(target.linkedAccountId);

  const includedIds = new Set<string>([target.id]);
  if (!targetIsDebitRolled) {
    for (const a of accs) {
      const g = grpById.get(a.groupId);
      if (g?.type === "debit" && a.linkedAccountId === target.id) {
        includedIds.add(a.id);
      }
    }
  }

  let running = 0;
  for (const id of includedIds) {
    running += accById.get(id)?.openingBalance || 0;
  }

  const relevant = db.transactions
    .filter(
      (t) =>
        !t.deletedAt &&
        (includedIds.has(t.accountId) || (t.toAccountId != null && includedIds.has(t.toAccountId))),
    )
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
      return a.id.localeCompare(b.id);
    });

  const targetRate = rateOf(target);
  const rows: AccountTxBalanceRow[] = [];

  for (const tx of relevant) {
    let delta = 0;
    let equityDelta = 0;
    const srcCash = sourceLeg(tx) === "cash";
    if (includedIds.has(tx.accountId)) {
      const signed = tx.type === "income" || tx.type === "adjust_in" ? tx.amount : -tx.amount;
      if (srcCash) delta += signed;
      else equityDelta += signed;
    }
    if (tx.type === "transfer" && tx.toAccountId && includedIds.has(tx.toAccountId)) {
      const destAmount = transferDestAmount(tx, accById.get(tx.toAccountId), curById);
      if (destLeg(tx) === "cash") delta += destAmount;
      else equityDelta += destAmount;
    }

    running += delta;
    const balanceAfter = r2(running);
    const balanceAfterMain = r2(balanceAfter * targetRate);
    const deltaR = r2(delta);
    const deltaMain = r2(deltaR * targetRate);

    let viaDebitAccountName: string | undefined;
    if (tx.accountId !== target.id && includedIds.has(tx.accountId)) {
      viaDebitAccountName = accById.get(tx.accountId)?.name;
    } else if (tx.toAccountId && tx.toAccountId !== target.id && includedIds.has(tx.toAccountId)) {
      viaDebitAccountName = accById.get(tx.toAccountId)?.name;
    }

    rows.push({
      tx,
      delta: deltaR,
      deltaMain,
      equityDelta: r2(equityDelta),
      balanceAfter,
      balanceAfterMain,
      viaDebitAccountName,
    });
  }

  return rows.reverse();
}
