import type {
  Account,
  AssetGroup,
  Currency,
  EquityKind,
  EquityLeg,
  FinDb,
  TrackedAsset,
  Transaction,
  Valuation,
} from "./model";

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Any db-like shape that can resolve which accounts are equity accounts. */
type EquityDb = Pick<FinDb, "accounts" | "assetGroups">;

export function isEquityGroup(group: Pick<AssetGroup, "type"> | undefined | null): boolean {
  return group?.type === "equity" || group?.type === "investment";
}

/** IDs of live accounts that hold a cash balance plus equity (account type "equity"). */
export function equityAccountIds(db: EquityDb): Set<string> {
  const equityGroups = new Set(
    db.assetGroups.filter((g) => !g.deletedAt && isEquityGroup(g)).map((g) => g.id),
  );
  return new Set(
    db.accounts.filter((a) => !a.deletedAt && equityGroups.has(a.groupId)).map((a) => a.id),
  );
}

export function resolveEquityKind(acc: Pick<Account, "equityKind">): EquityKind {
  return acc.equityKind ?? "brokerage";
}

/**
 * Which side of the source account a transaction touches. The recorded side stands on its own, so
 * deleting or regrouping one account never changes the numbers of the account it traded with.
 */
export function sourceLeg(tx: Pick<Transaction, "accountLeg">): EquityLeg {
  return tx.accountLeg === "equity" ? "equity" : "cash";
}

/** Which side of the destination account a transfer touches. */
export function destLeg(tx: Pick<Transaction, "toAccountLeg">): EquityLeg {
  return tx.toAccountLeg === "equity" ? "equity" : "cash";
}

/** Amount a transfer adds to its destination, in the destination account's own currency. */
export function transferDestAmount(
  tx: Transaction,
  destAcc: Account | undefined,
  curById: Map<string, Currency>,
): number {
  const destCur = destAcc ? curById.get(destAcc.currencyId) : undefined;
  if (destCur && destCur.iso === tx.currencyIso) return tx.amount;
  const rate = destAcc ? destCur?.rateToMain || 1 : 1;
  return rate > 0 ? tx.amountMain / rate : tx.amount;
}

export type TransferKind = "transfer" | "buy" | "sell" | "equity_transfer";

/** Buy = cash to equity, Sell = equity to cash, equity transfer = rollover / brokerage move. */
export function transferKind(tx: Pick<Transaction, "type" | "accountLeg" | "toAccountLeg">): TransferKind {
  if (tx.type !== "transfer") return "transfer";
  const from = sourceLeg(tx);
  const to = destLeg(tx);
  if (from === "cash" && to === "equity") return "buy";
  if (from === "equity" && to === "cash") return "sell";
  if (from === "equity" && to === "equity") return "equity_transfer";
  return "transfer";
}

export const TRANSFER_KIND_LABELS: Record<TransferKind, string> = {
  transfer: "Transfer",
  buy: "Buy",
  sell: "Sell",
  equity_transfer: "Stock transfer",
};

/** One transaction's effect on one side (cash or equity) of one account, in the account's currency. */
export interface EquityMove {
  tx: Transaction;
  date: string;
  leg: EquityLeg;
  /** Change in the side's value */
  amount: number;
  /** Change in the cost basis of the equity held (0 for cash) */
  basis: number;
  /** Gain locked in by a sale that has a recorded cost basis */
  realized: number;
}

const isAdjust = (tx: Transaction) => tx.type === "adjust_in" || tx.type === "adjust_out";

/** Debit cards whose balance rolls into another account -> that account. */
function debitTargets(db: Pick<FinDb, "accounts" | "assetGroups">): Map<string, string> {
  const debitGroups = new Set(db.assetGroups.filter((g) => !g.deletedAt && g.type === "debit").map((g) => g.id));
  const out = new Map<string, string>();
  for (const a of db.accounts) {
    if (!a.deletedAt && a.linkedAccountId && debitGroups.has(a.groupId)) out.set(a.id, a.linkedAccountId);
  }
  return out;
}

/** Opening cash per account, linked debit cards included. */
export function openingBalances(db: Pick<FinDb, "accounts" | "assetGroups">): Map<string, number> {
  const debit = debitTargets(db);
  const out = new Map<string, number>();
  for (const a of db.accounts) {
    if (a.deletedAt) continue;
    const id = debit.get(a.id) ?? a.id;
    out.set(id, (out.get(id) ?? 0) + (a.openingBalance || 0));
  }
  return out;
}

/** Every cash and equity move per equity account (linked debit cards included), oldest first. */
export function buildEquityMoves(db: FinDb): Map<string, EquityMove[]> {
  const equityIds = equityAccountIds(db);
  const curById = new Map(db.currencies.filter((c) => !c.deletedAt).map((c) => [c.id, c]));
  const accById = new Map(db.accounts.filter((a) => !a.deletedAt).map((a) => [a.id, a]));
  const out = new Map<string, EquityMove[]>();
  for (const id of equityIds) out.set(id, []);
  const debitTarget = debitTargets(db);

  const push = (
    accountId: string,
    tx: Transaction,
    leg: EquityLeg,
    amount: number,
    basis = 0,
    realized = 0,
  ) => out.get(debitTarget.get(accountId) ?? accountId)?.push({ tx, date: tx.date, leg, amount, basis, realized });

  for (const tx of db.transactions) {
    if (tx.deletedAt) continue;
    const from = sourceLeg(tx);
    if (tx.type === "income" || tx.type === "adjust_in") {
      push(tx.accountId, tx, from, tx.amount, from === "equity" ? tx.amount : 0);
      continue;
    }
    const leaving = tx.costBasis ?? tx.amount;
    if (tx.type === "expense" || tx.type === "adjust_out") {
      push(tx.accountId, tx, from, -tx.amount, from === "equity" ? -leaving : 0);
      continue;
    }
    const to = destLeg(tx);
    const isSale = from === "equity" && to === "cash";
    push(
      tx.accountId,
      tx,
      from,
      -tx.amount,
      from === "equity" ? -leaving : 0,
      isSale ? tx.amount - leaving : 0,
    );
    if (tx.toAccountId) {
      const destAmount = transferDestAmount(tx, accById.get(tx.toAccountId), curById);
      // Shares moved between accounts keep their original cost basis
      const scale = tx.amount !== 0 ? destAmount / tx.amount : 1;
      const arriving = from === "equity" ? leaving * scale : destAmount;
      push(tx.toAccountId, tx, to, destAmount, to === "equity" ? arriving : 0);
    }
  }
  for (const moves of out.values()) {
    moves.sort((a, b) =>
      a.date !== b.date
        ? a.date < b.date ? -1 : 1
        : a.tx.timestamp - b.tx.timestamp || a.tx.id.localeCompare(b.tx.id),
    );
  }
  return out;
}

/** Live snapshots per account, oldest first. */
export function groupValuations(valuations: Valuation[]): Map<string, Valuation[]> {
  const out = new Map<string, Valuation[]>();
  for (const v of valuations) {
    if (v.deletedAt) continue;
    const list = out.get(v.assetId);
    if (list) list.push(v);
    else out.set(v.assetId, [v]);
  }
  for (const list of out.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return out;
}

/** Market value recorded by a snapshot: cash + equity (old snapshots kept margin debt separately). */
export function valuationNet(v: Valuation): number {
  return r2(v.quantity - (v.debt || 0));
}

/** True when a move came after the snapshot, so its value is not part of the recorded total. */
function isAfterSnapshot(m: EquityMove, v: Valuation): boolean {
  return m.date > v.date || (m.date === v.date && v.at != null && m.tx.timestamp > v.at);
}

export interface EquityPosition {
  /** Uninvested cash (negative = margin) */
  cash: number;
  /** Value of the shares: last snapshot's market value less its cash, rolled forward by later buys, sells and transfers */
  equity: number;
  /** Market value: cash + equity */
  total: number;
  /** Cost basis of the shares still held */
  basis: number;
  /** equity - basis; null until the first snapshot */
  unrealized: number | null;
  /** Gain locked in by sales with a recorded cost basis */
  realized: number;
  /** Sales and stock transfers out without a cost basis, so their gain is still inside `unrealized` */
  missingBasis: number;
  /** Set when shares were already held at the first snapshot: they count at that snapshot's value */
  basisSince: string | null;
  /** Date of the snapshot behind the market value */
  asOf: string | null;
}

/** Position of one equity account on `date` (inclusive; omit for now), in the account's currency. */
export function equityPositionAt(
  openingBalance: number,
  moves: EquityMove[],
  valuations: Valuation[],
  date = "9999-12-31",
): EquityPosition {
  let snap: Valuation | null = null;
  for (const v of valuations) {
    if (v.date > date) break;
    snap = v;
  }
  let cash = openingBalance || 0;
  let cashAtSnap = cash;
  let equitySinceSnap = 0;
  let basis = 0;
  let realized = 0;
  let missingBasis = 0;
  // Gain that shares brought along from another account; only needed until the first snapshot
  let carried = 0;

  // Shares held before any purchase was recorded start at their first known value
  let basisSince: string | null = null;
  let openingBasis = 0;
  const first = valuations[0];
  if (first && first.date <= date) {
    const before = moves.filter((m) => !isAfterSnapshot(m, first));
    if (!before.some((m) => m.leg === "equity")) {
      const held = valuationNet(first) - before.reduce((sum, m) => sum + m.amount, openingBalance || 0);
      if (r2(held) > 0) {
        basis = held;
        openingBasis = held;
        basisSince = first.date;
      }
    }
  }

  for (const m of moves) {
    if (m.date > date) break;
    const inSnap = snap !== null && !isAfterSnapshot(m, snap);
    if (m.leg === "cash") {
      cash += m.amount;
      // Correcting the cash balance says how the recorded total was split, not that money arrived
      if (inSnap || isAdjust(m.tx)) cashAtSnap += m.amount;
      if (basisSince && isAdjust(m.tx) && isAfterSnapshot(m, first)) {
        const cut = Math.min(m.amount, openingBasis);
        openingBasis -= cut;
        basis -= cut;
      }
    } else {
      if (transferKind(m.tx) === "equity_transfer") carried += m.amount - m.basis;
      else if (m.amount < 0) carried *= basis > 0 ? Math.max(0, 1 + m.basis / basis) : 0;
      basis += m.basis;
      realized += m.realized;
      if (!inSnap) equitySinceSnap += m.amount;
      if (m.amount < 0 && m.tx.type === "transfer" && m.tx.costBasis == null) missingBasis++;
    }
  }
  const equity = snap ? valuationNet(snap) - cashAtSnap + equitySinceSnap : basis + carried;
  return {
    cash: r2(cash),
    equity: r2(equity),
    total: r2(cash + equity),
    basis: r2(basis),
    unrealized: snap ? r2(equity - basis) : null,
    realized: r2(realized),
    missingBasis,
    basisSince,
    asOf: snap?.date ?? null,
  };
}

/** Current position of every equity account, in each account's currency. */
export function computeEquityPositions(db: FinDb, date?: string): Map<string, EquityPosition> {
  const moves = buildEquityMoves(db);
  const vals = groupValuations(db.valuations);
  const opening = openingBalances(db);
  const out = new Map<string, EquityPosition>();
  for (const a of db.accounts) {
    const m = moves.get(a.id);
    if (m) out.set(a.id, equityPositionAt(opening.get(a.id) ?? 0, m, vals.get(a.id) ?? [], date));
  }
  return out;
}

/** Average cost of `amount` worth of shares leaving an account, or null when nothing is known about it. */
export function averageCostBasis(
  db: FinDb,
  accountId: string,
  amount: number,
  date: string,
  excludeTxId?: string,
): number | null {
  const acc = db.accounts.find((a) => a.id === accountId);
  const moves = buildEquityMoves(db).get(accountId)?.filter((m) => m.tx.id !== excludeTxId);
  if (!acc || !moves) return null;
  const all = groupValuations(db.valuations).get(accountId) ?? [];
  // A snapshot from the same day may already leave these shares out, so value them by an earlier one
  const earlier = all.filter((v) => v.date < date);
  const p = equityPositionAt(openingBalances(db).get(accountId) ?? 0, moves, earlier.length > 0 ? earlier : all, date);
  if (p.basis <= 0 || p.equity <= 0) return null;
  return r2(p.basis * Math.min(1, amount / p.equity));
}

export interface EquityGain {
  valuation: Valuation;
  /** Market value at the previous snapshot (null for the first one) */
  prev: number | null;
  net: number;
  /** Net money and shares moved in since the previous snapshot */
  moved: number;
  /** net - prev - moved: what the market did */
  gain: number;
}

/** Market gain between consecutive snapshots, excluding everything that was moved in or out. */
export function equityGains(
  openingBalance: number,
  moves: EquityMove[],
  valuations: Valuation[],
): EquityGain[] {
  const out: EquityGain[] = [];
  let prev: number | null = null;
  let idx = 0;
  for (const v of valuations) {
    let moved = prev === null ? openingBalance || 0 : 0;
    // Buys and sells touch both sides of the account, so they cancel out here
    for (; idx < moves.length && !isAfterSnapshot(moves[idx], v); idx++) {
      // A cash correction is not money arriving: whatever it corrected belongs to the gain
      if (!isAdjust(moves[idx].tx)) moved += moves[idx].amount;
    }
    const net = valuationNet(v);
    out.push({ valuation: v, prev, net, moved: r2(moved), gain: r2(net - (prev ?? 0) - moved) });
    prev = net;
  }
  return out;
}

/* ---------- Migration from linked TrackMyStats assets ---------- */

function needsEquityMigration(db: FinDb): boolean {
  if (db.assetGroups.some((g) => g.type === "investment")) return true;
  const moved = new Set<string>();
  for (const a of db.trackedAssets) {
    if (!a.deletedAt && !a.isCash && a.kind !== "cash") return true;
    if (a.migratedTo && a.migratedTo !== a.id) moved.add(a.id);
  }
  return moved.size > 0 && db.valuations.some((v) => moved.has(v.assetId));
}

/**
 * Turn standalone snapshot assets into equity accounts. Each asset becomes the ledger account it was
 * linked to, or a new account that reuses the asset's ID. Timestamps derive from the source records,
 * so every device produces the same result and a second run changes nothing.
 */
export function migrateEquityAccounts(db: FinDb): FinDb {
  if (!needsEquityMigration(db)) return db;

  const assetGroups = db.assetGroups.map((g) =>
    g.type === "investment" ? { ...g, type: "equity" as const, updatedAt: g.updatedAt + 1 } : g,
  );
  const accounts = [...db.accounts];
  const accIdx = new Map(accounts.map((a, i) => [a.id, i]));
  const mainCur =
    db.currencies.find((c) => !c.deletedAt && c.isMain) ?? db.currencies.find((c) => !c.deletedAt);

  // New accounts join the equity group that already holds the most accounts
  const groupSize = (id: string) => db.accounts.filter((a) => !a.deletedAt && a.groupId === id).length;
  let group = assetGroups
    .filter((g) => !g.deletedAt && g.type === "equity")
    .sort((a, b) => groupSize(b.id) - groupSize(a.id) || a.order - b.order || a.id.localeCompare(b.id))[0];
  const ensureGroup = (updatedAt: number): AssetGroup => {
    if (!group) {
      const old = assetGroups.findIndex((g) => g.id === "grp_equity");
      if (old >= 0) assetGroups.splice(old, 1);
      group = {
        id: "grp_equity",
        name: "Equity",
        type: "equity",
        order: assetGroups.length,
        updatedAt,
        deletedAt: null,
      };
      assetGroups.push(group);
    }
    return group;
  };
  const equityGroupIds = () =>
    new Set(assetGroups.filter((g) => !g.deletedAt && g.type === "equity").map((g) => g.id));

  const curById = new Map(db.currencies.map((c) => [c.id, c]));
  const ownership = new Map(db.portfolios.map((p) => [p.id, (p.ownership ?? 100) / 100]));
  // Old snapshots were in the main currency and scaled by the portfolio's ownership share
  const factorOf = (asset: TrackedAsset, target: string) =>
    (ownership.get(asset.portfolioId) ?? 1) /
    (curById.get(accounts[accIdx.get(target) ?? -1]?.currencyId ?? "")?.rateToMain || 1);

  const remap = new Map<string, { to: string; factor: number }>();
  // A ledger account can only become one asset; a second asset linked to it stays separate
  const claimed = new Set(db.trackedAssets.map((a) => a.migratedTo).filter(Boolean) as string[]);
  const done = new Map<string, TrackedAsset>();
  const inOrder = [...db.trackedAssets].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const convert = (asset: TrackedAsset): TrackedAsset => {
    if (asset.migratedTo) {
      if (asset.migratedTo !== asset.id) {
        remap.set(asset.id, { to: asset.migratedTo, factor: factorOf(asset, asset.migratedTo) });
      }
      return asset;
    }
    if (asset.deletedAt || asset.isCash || asset.kind === "cash") return asset;

    const stamp = asset.updatedAt + 1;
    const linkedIdx = asset.mmAccountId != null ? accIdx.get(asset.mmAccountId) : undefined;
    const linked = linkedIdx !== undefined ? accounts[linkedIdx] : undefined;
    const canMerge = linked !== undefined && !linked.deletedAt && !claimed.has(linked.id);
    const target = canMerge ? linked.id : asset.id;
    claimed.add(target);
    if (canMerge) {
      accounts[linkedIdx!] = {
        ...linked,
        equityKind: linked.equityKind ?? (asset.kind as EquityKind),
        ownerId: asset.portfolioId,
        groupId: equityGroupIds().has(linked.groupId) ? linked.groupId : ensureGroup(stamp).id,
        updatedAt: linked.updatedAt + 1,
      };
    } else if (!accIdx.has(asset.id)) {
      accIdx.set(asset.id, accounts.length);
      accounts.push({
        id: asset.id,
        groupId: ensureGroup(stamp).id,
        name: asset.name,
        currencyId: mainCur?.id ?? "",
        openingBalance: 0,
        ownerId: asset.portfolioId,
        equityKind: asset.kind as EquityKind,
        linkedAccountId: null,
        memo: "",
        status: "active",
        order: db.accounts.length + asset.order,
        updatedAt: stamp,
        deletedAt: null,
      });
    }
    const factor = factorOf(asset, target);
    if (target !== asset.id || factor !== 1) remap.set(asset.id, { to: target, factor });
    return { ...asset, migratedTo: target, deletedAt: stamp, updatedAt: stamp };
  };
  for (const asset of inOrder) done.set(asset.id, convert(asset));
  const trackedAssets = db.trackedAssets.map((a) => done.get(a.id)!);

  const valuations = db.valuations.map((v) => {
    const m = remap.get(v.assetId);
    if (!m) return v;
    return {
      ...v,
      assetId: m.to,
      quantity: m.factor === 1 ? v.quantity : r2(v.quantity * m.factor),
      debt: m.factor === 1 ? v.debt : r2((v.debt || 0) * m.factor),
      updatedAt: v.updatedAt + 1,
    };
  });
  return { ...db, assetGroups, accounts, trackedAssets, valuations };
}
