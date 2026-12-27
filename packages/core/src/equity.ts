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
  return collectMoves(db, equityAccountIds(db), debitTargets(db));
}

function collectMoves(
  db: FinDb,
  accountIds: Iterable<string>,
  debitTarget: Map<string, string>,
): Map<string, EquityMove[]> {
  const curById = new Map(db.currencies.filter((c) => !c.deletedAt).map((c) => [c.id, c]));
  const accById = new Map(db.accounts.filter((a) => !a.deletedAt).map((a) => [a.id, a]));
  const out = new Map<string, EquityMove[]>();
  for (const id of accountIds) out.set(id, []);

  const push = (accountId: string, tx: Transaction, leg: EquityLeg, amount: number) =>
    out.get(debitTarget.get(accountId) ?? accountId)?.push({ tx, date: tx.date, leg, amount });

  for (const tx of db.transactions) {
    if (tx.deletedAt) continue;
    const arrives = tx.type === "income" || tx.type === "adjust_in";
    push(tx.accountId, tx, sourceLeg(tx), arrives ? tx.amount : -tx.amount);
    if (tx.type === "transfer" && tx.toAccountId) {
      push(tx.toAccountId, tx, destLeg(tx), transferDestAmount(tx, accById.get(tx.toAccountId), curById));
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
  /** Net amount moved into equity: buys, stock income and transfers in, less sells and transfers out */
  invested: number;
  /** equity - invested, sold shares included; null until the first snapshot */
  gain: number | null;
  /** Set when shares were already held at the first snapshot: they count as invested at that value */
  heldSince: string | null;
  /** Date of the snapshot behind the market value */
  asOf: string | null;
  /** Money and shares moved in (or out) after that snapshot, already part of the market value */
  sinceSnapshot: number;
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
  let invested = 0;

  // Shares held before any purchase was recorded count as invested at their first known value
  let heldSince: string | null = null;
  const first = valuations[0];
  if (first && first.date <= date) {
    const before = moves.filter((m) => !isAfterSnapshot(m, first));
    if (!before.some((m) => m.leg === "equity")) {
      const held = valuationNet(first) - before.reduce((sum, m) => sum + m.amount, openingBalance || 0);
      if (r2(held) > 0) {
        invested = held;
        heldSince = first.date;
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
      if (heldSince && isAdjust(m.tx) && isAfterSnapshot(m, first)) invested -= m.amount;
    } else {
      invested += m.amount;
      if (!inSnap) equitySinceSnap += m.amount;
    }
  }
  const equity = snap ? valuationNet(snap) - cashAtSnap + equitySinceSnap : invested;
  return {
    cash: r2(cash),
    equity: r2(equity),
    total: r2(cash + equity),
    invested: r2(invested),
    gain: snap ? r2(equity - invested) : null,
    heldSince,
    asOf: snap?.date ?? null,
    sinceSnapshot: snap ? r2(cash + equity - valuationNet(snap)) : 0,
  };
}

/**
 * Gain made after `start` (null = since the beginning), in the account's currency.
 * Null when no snapshot falls in the period, since only snapshots show what the market did.
 */
export function equityGainSince(
  openingBalance: number,
  moves: EquityMove[],
  valuations: Valuation[],
  start: string | null,
): number | null {
  const now = equityPositionAt(openingBalance, moves, valuations);
  if (start === null || now.gain === null) return now.gain;
  if (now.asOf! <= start) return null;
  return r2(now.gain - (equityPositionAt(openingBalance, moves, valuations, start).gain ?? 0));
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

/** Total and number of transfers one way, e.g. all cash that came in from one account. */
export interface TransferLine {
  /** The other account */
  accountId: string;
  /** Side of this account the transfer touched */
  leg: EquityLeg;
  amount: number;
  count: number;
}

export interface TransferStats {
  in: TransferLine[];
  out: TransferLine[];
  totalIn: number;
  totalOut: number;
  /** Cash turned into shares inside the account */
  bought: { amount: number; count: number };
  /** Shares turned into cash inside the account */
  sold: { amount: number; count: number };
}

/** Transfers of any account from `from` to `to` (inclusive), in the account's currency. */
export function accountTransferStats(db: FinDb, accountId: string, from: string, to: string): TransferStats {
  const debit = debitTargets(db);
  // A debit card's own page counts what went through the card, not all of the account behind it
  debit.delete(accountId);
  const moves = collectMoves(db, [accountId], debit).get(accountId) ?? [];
  const ways = { in: new Map<string, TransferLine>(), out: new Map<string, TransferLine>() };
  const bought = { amount: 0, count: 0 };
  const sold = { amount: 0, count: 0 };
  for (const { tx, date, leg, amount } of moves) {
    if (tx.type !== "transfer" || !tx.toAccountId || date < from || date > to) continue;
    const src = debit.get(tx.accountId) ?? tx.accountId;
    const dst = debit.get(tx.toAccountId) ?? tx.toAccountId;
    if (src === dst) {
      // Both sides of a buy or sell are listed; count it once, by its shares
      if (leg !== "equity" || sourceLeg(tx) === destLeg(tx)) continue;
      const side = amount >= 0 ? bought : sold;
      side.amount += Math.abs(amount);
      side.count++;
      continue;
    }
    const other = src === accountId ? dst : src;
    const lines = src === accountId ? ways.out : ways.in;
    const key = `${other}|${leg}`;
    const line = lines.get(key) ?? { accountId: other, leg, amount: 0, count: 0 };
    line.amount += Math.abs(amount);
    line.count++;
    lines.set(key, line);
  }
  const finish = (lines: Map<string, TransferLine>) =>
    [...lines.values()].map((l) => ({ ...l, amount: r2(l.amount) })).sort((a, b) => b.amount - a.amount);
  const total = (lines: TransferLine[]) => r2(lines.reduce((sum, l) => sum + l.amount, 0));
  const inLines = finish(ways.in);
  const outLines = finish(ways.out);
  return {
    in: inLines,
    out: outLines,
    totalIn: total(inLines),
    totalOut: total(outLines),
    bought: { ...bought, amount: r2(bought.amount) },
    sold: { ...sold, amount: r2(sold.amount) },
  };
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
