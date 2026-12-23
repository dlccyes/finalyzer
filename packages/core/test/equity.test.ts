import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildAccountingDataset,
  buildNetWorthSeries,
  computeAccountRunningBalances,
  computeBalances,
  computeEquityPositions,
  createEmptyDb,
  averageCostBasis,
  mergeDb,
  migrateEquityAccounts,
  transferKind,
  type FinDb,
  type Transaction,
} from "../src/index";

function baseDb(): FinDb {
  const db = createEmptyDb(1000);
  const acc = (id: string, name: string, equityKind: "brokerage" | "retirement", order: number) =>
    db.accounts.push({
      id,
      groupId: "grp_invest",
      name,
      currencyId: "cur_usd",
      openingBalance: 0,
      equityKind,
      status: "active",
      order,
      updatedAt: 1000,
    });
  acc("rh", "Robinhood", "brokerage", 5);
  acc("fid", "Fidelity", "brokerage", 6);
  acc("k_pre", "401k (pre-tax)", "retirement", 7);
  acc("k_new", "New 401k (pre-tax)", "retirement", 8);
  return db;
}

let seq = 0;
function tx(db: FinDb, date: string, type: Transaction["type"], amount: number, extra: Partial<Transaction>): Transaction {
  const t: Transaction = {
    id: `t${++seq}`,
    date,
    timestamp: 1000 + seq,
    type,
    amount,
    amountMain: amount,
    currencyIso: "USD",
    accountId: "rh",
    note: "",
    memo: "",
    updatedAt: 1000,
    ...extra,
  };
  db.transactions.push(t);
  return t;
}
const snap = (db: FinDb, assetId: string, date: string, quantity: number, debt = 0) =>
  db.valuations.push({ id: `v_${assetId}_${date}`, assetId, date, quantity, debt, updatedAt: 1000 });
const buy = (db: FinDb, date: string, amount: number, acc = "rh") =>
  tx(db, date, "transfer", amount, { accountId: acc, toAccountId: acc, toAccountLeg: "equity" });
const deposit = (db: FinDb, date: string, amount: number, acc = "rh") =>
  tx(db, date, "transfer", amount, { accountId: "acc_checking", toAccountId: acc });
const at = (db: FinDb, id: string, date?: string) => computeEquityPositions(db, date).get(id)!;

describe("equity accounts", () => {
  it("derives unrealized gain from cash, equity transactions and the snapshot", () => {
    const db = baseDb();
    deposit(db, "2026-01-05", 1000);
    const b = buy(db, "2026-01-06", 600);
    assert.equal(transferKind(b), "buy");
    // Shares count at cost until a snapshot exists
    assert.deepEqual(at(db, "rh"), {
      cash: 400, equity: 600, total: 1000, basis: 600,
      unrealized: null, realized: 0, missingBasis: 0, basisSince: null, asOf: null,
    });
    snap(db, "rh", "2026-01-31", 1150);
    const p = at(db, "rh");
    assert.equal(p.cash, 400);
    assert.equal(p.equity, 750);
    assert.equal(p.unrealized, 150);

    // Later activity rolls the last market value forward without inventing a gain
    deposit(db, "2026-02-02", 500);
    buy(db, "2026-02-03", 300);
    const q = at(db, "rh");
    assert.equal(q.total, 1650);
    assert.equal(q.cash, 600);
    assert.equal(q.equity, 1050);
    assert.equal(q.unrealized, 150);
    assert.equal(at(db, "rh", "2026-01-31").total, 1150);
  });

  it("moves a sale's gain from unrealized to realized when its cost basis is known", () => {
    const db = baseDb();
    deposit(db, "2026-01-05", 1000);
    buy(db, "2026-01-06", 1000);
    snap(db, "rh", "2026-01-31", 1500);
    const sale = tx(db, "2026-02-10", "transfer", 750, { toAccountId: "rh", accountLeg: "equity", costBasis: 500 });
    assert.equal(transferKind(sale), "sell");
    const p = at(db, "rh");
    assert.deepEqual([p.cash, p.equity, p.basis, p.unrealized, p.realized], [750, 750, 500, 250, 250]);

    sale.costBasis = null;
    const q = at(db, "rh");
    assert.equal(q.missingBasis, 1);
    assert.equal(q.realized, 0);
    assert.equal(q.unrealized, 500);
  });

  it("supports margin: negative cash is debt already netted by the snapshot", () => {
    const db = baseDb();
    deposit(db, "2026-01-05", 1000);
    buy(db, "2026-01-06", 1500);
    snap(db, "rh", "2026-01-31", 1600, 500);
    const p = at(db, "rh");
    assert.deepEqual([p.cash, p.equity, p.total, p.unrealized], [-500, 1600, 1100, 100]);
  });

  it("keeps the cost basis on a brokerage transfer and leaves cash balances alone", () => {
    const db = baseDb();
    deposit(db, "2026-01-05", 1000, "fid");
    buy(db, "2026-01-06", 1000, "fid");
    snap(db, "fid", "2026-01-31", 1300);
    const move = tx(db, "2026-02-05", "transfer", 1300, {
      accountId: "fid", accountLeg: "equity", toAccountId: "rh", toAccountLeg: "equity", costBasis: 1000,
    });
    assert.equal(transferKind(move), "equity_transfer");
    snap(db, "fid", "2026-02-28", 0);
    snap(db, "rh", "2026-02-28", 1350);
    assert.deepEqual([at(db, "fid").total, at(db, "fid").basis, at(db, "fid").unrealized], [0, 0, 0]);
    assert.deepEqual([at(db, "rh").cash, at(db, "rh").basis, at(db, "rh").unrealized], [0, 1000, 350]);

    const ds = buildAccountingDataset(db);
    // 300 earned at Fidelity, 50 at Robinhood; the move itself is neither a gain nor a deposit
    assert.deepEqual(ds.allRows.map((r) => [r.date, r.amount]), [["2026-01-31", 300], ["2026-02-28", 50]]);
    assert.deepEqual(ds.allDeposits.map((d) => d.amount), [1000]);
  });

  it("counts a 401k contribution as income and only the market move as a gain", () => {
    const db = baseDb();
    tx(db, "2026-01-15", "income", 800, { accountId: "k_pre", accountLeg: "equity", categoryId: "cat_income" });
    snap(db, "k_pre", "2026-01-31", 810);
    tx(db, "2026-02-13", "income", 800, { accountId: "k_pre", accountLeg: "equity", categoryId: "cat_income" });
    snap(db, "k_pre", "2026-02-28", 1650);
    const p = at(db, "k_pre");
    assert.deepEqual([p.cash, p.total, p.basis, p.unrealized], [0, 1650, 1600, 50]);
    const ds = buildAccountingDataset(db);
    assert.equal(ds.groups.personal.income, 1650);
    assert.deepEqual(ds.allRows.filter((r) => r.source === "tms").map((r) => r.amount), [10, 40]);

    // Rollover into the next employer's plan carries the contributions as basis
    tx(db, "2026-03-05", "transfer", 1650, {
      accountId: "k_pre", accountLeg: "equity", toAccountId: "k_new", toAccountLeg: "equity", costBasis: 1600,
    });
    assert.deepEqual([at(db, "k_pre").total, at(db, "k_pre").unrealized], [0, 0]);
    snap(db, "k_new", "2026-03-31", 1700);
    assert.equal(at(db, "k_new").unrealized, 100);
  });

  it("shows cash as the balance, totals at market value, and both sides in the history", () => {
    const db = baseDb();
    deposit(db, "2026-01-05", 1000);
    buy(db, "2026-01-06", 600);
    snap(db, "rh", "2026-01-31", 1150);
    const sum = computeBalances(db);
    const rh = sum.items.find((i) => i.account.id === "rh")!;
    assert.equal(rh.balance, 400);
    assert.equal(rh.totalMain, 1150);
    assert.equal(sum.netMain, 150); // checking -1000, Robinhood 1150
    const rows = computeAccountRunningBalances(db, "rh");
    assert.deepEqual(rows.map((r) => [r.delta, r.equityDelta, r.balanceAfter]), [[-600, 600, 400], [1000, 0, 1000]]);
  });

  it("keeps the new account's numbers when the old account is deleted or regrouped", () => {
    const run = (after: (db: FinDb) => void) => {
      const db = baseDb();
      tx(db, "2026-01-05", "income", 1000, { accountId: "k_pre", accountLeg: "equity" });
      snap(db, "k_pre", "2026-01-31", 1300);
      const move = tx(db, "2026-02-05", "transfer", 1300, {
        accountId: "k_pre", accountLeg: "equity", toAccountId: "k_new", toAccountLeg: "equity", costBasis: 1000,
      });
      snap(db, "k_new", "2026-02-28", 1400);
      after(db);
      const p = at(db, "k_new");
      return [p.basis, p.unrealized, transferKind(move), buildAccountingDataset(db).allDeposits.length];
    };
    const expected = [1000, 400, "equity_transfer", 0];
    assert.deepEqual(run(() => {}), expected);
    assert.deepEqual(run((db) => { db.accounts.find((a) => a.id === "k_pre")!.deletedAt = 1; }), expected);
    assert.deepEqual(run((db) => { db.accounts.find((a) => a.id === "k_pre")!.groupId = "grp_bank"; }), expected);
  });

  it("starts the cost basis at the first snapshot when shares were held before any purchase", () => {
    const db = baseDb();
    snap(db, "k_pre", "2026-01-31", 50000);
    assert.deepEqual([at(db, "k_pre").basis, at(db, "k_pre").unrealized, at(db, "k_pre").basisSince], [50000, 0, "2026-01-31"]);
    tx(db, "2026-02-05", "income", 800, { accountId: "k_pre", accountLeg: "equity" });
    assert.deepEqual([at(db, "k_pre").basis, at(db, "k_pre").unrealized], [50800, 0]);
    snap(db, "k_pre", "2026-02-28", 51000);
    assert.equal(at(db, "k_pre").unrealized, 200);
  });

  it("treats a cash correction as a new split of the known total, not as money arriving", () => {
    const db = baseDb();
    snap(db, "rh", "2026-01-31", 10000);
    tx(db, "2026-02-10", "adjust_in", 2000, {});
    const p = at(db, "rh");
    assert.deepEqual([p.cash, p.equity, p.total, p.unrealized], [2000, 8000, 10000, 0]);
    snap(db, "rh", "2026-02-28", 10000);
    assert.equal(buildAccountingDataset(db).allRows.filter((r) => r.date === "2026-02-28").length, 0);

    // A correction made instead of recording a gain still leaves the gain visible
    const db2 = baseDb();
    deposit(db2, "2026-01-05", 1000);
    snap(db2, "rh", "2026-01-31", 1000);
    tx(db2, "2026-02-10", "adjust_in", 500, {});
    snap(db2, "rh", "2026-02-28", 1500);
    assert.deepEqual(buildAccountingDataset(db2).allRows.filter((r) => r.source === "tms").map((r) => r.amount), [500]);
  });

  it("adds money moved after a snapshot taken earlier the same day", () => {
    const db = baseDb();
    snap(db, "rh", "2026-01-31", 1500);
    const d = deposit(db, "2026-01-31", 500);
    assert.equal(at(db, "rh").total, 1500); // end-of-day snapshot already has it
    db.valuations[0].at = d.timestamp - 1;
    assert.equal(at(db, "rh").total, 2000);
    snap(db, "rh", "2026-02-28", 2000);
    assert.deepEqual(buildAccountingDataset(db).allRows.filter((r) => r.date === "2026-02-28").length, 0);
  });

  it("suggests the average cost and flags shares that left without one", () => {
    const db = baseDb();
    deposit(db, "2026-01-05", 1000);
    buy(db, "2026-01-06", 1000);
    snap(db, "rh", "2026-01-31", 1500);
    assert.equal(averageCostBasis(db, "rh", 750, "2026-02-01"), 500);
    assert.equal(averageCostBasis(db, "rh", 9999, "2026-02-01"), 1000);
    const move = tx(db, "2026-02-05", "transfer", 750, { accountLeg: "equity", toAccountId: "fid", toAccountLeg: "equity" });
    assert.equal(at(db, "rh").missingBasis, 1);
    assert.equal(averageCostBasis(db, "rh", 750, "2026-02-05", move.id), 500); // ignores the row being edited
    snap(db, "rh", "2026-02-05", 750); // taken after the shares left
    assert.equal(averageCostBasis(db, "rh", 750, "2026-02-05", move.id), 500);
  });

  it("values shares from a rollover at what arrived until the new account's first snapshot", () => {
    const db = baseDb();
    tx(db, "2026-02-05", "transfer", 1300, { accountId: "k_pre", accountLeg: "equity", toAccountId: "k_new", toAccountLeg: "equity", costBasis: 1000 });
    assert.deepEqual([at(db, "k_new").total, at(db, "k_new").basis, at(db, "k_new").unrealized], [1300, 1000, null]);
    tx(db, "2026-02-06", "transfer", 1300, { accountId: "k_new", accountLeg: "equity", toAccountId: "k_new", costBasis: 1000 });
    assert.deepEqual([at(db, "k_new").equity, at(db, "k_new").cash], [0, 1300]);
  });

  it("never pushes the cost basis below zero with a cash correction", () => {
    const db = baseDb();
    snap(db, "rh", "2026-01-31", 1000);
    tx(db, "2026-02-10", "adjust_in", 1500, {});
    assert.equal(at(db, "rh").basis, 0);
  });

  it("counts a debit card linked to an equity account as its cash", () => {
    const db = baseDb();
    db.accounts.push({ id: "dc", groupId: "grp_debit", name: "Card", currencyId: "cur_usd", openingBalance: 200, linkedAccountId: "rh", status: "active", order: 9, updatedAt: 1000 });
    tx(db, "2026-01-05", "income", 1000, {});
    tx(db, "2026-01-06", "expense", 300, { accountId: "dc" });
    const sum = computeBalances(db);
    const rh = sum.items.find((i) => i.account.id === "rh")!;
    assert.deepEqual([rh.balance, rh.equity!.cash, sum.netMain], [900, 900, 900]);
    tx(db, "2026-01-07", "transfer", 100, { accountId: "dc", toAccountId: "acc_checking" });
    assert.deepEqual(buildAccountingDataset(db).allDeposits.map((d) => [d.amount, d.from]), [[-100, "Checking"]]);
  });

  it("keeps two assets linked to one ledger account apart, and converts currency and ownership", () => {
    const db = createEmptyDb(1000);
    const ledger = (id: string, currencyId: string) => db.accounts.push({
      id, groupId: "grp_invest", name: id, currencyId, openingBalance: 0, status: "active", order: 5, updatedAt: 1000,
    });
    ledger("acc_rh", "cur_usd");
    ledger("acc_tw", "cur_twd");
    db.portfolios.push({ id: "pf_half", name: "Half", ownership: 50, order: 5, updatedAt: 1000 });
    const asset = (id: string, order: number, mmAccountId: string | null, portfolioId = db.portfolios[0].id) =>
      db.trackedAssets.push({ id, portfolioId, name: id, kind: "brokerage", isCash: false, mmAccountId, order, updatedAt: 1000 });
    asset("a_rh", 0, "acc_rh");
    asset("a_crypto", 1, "acc_rh");
    asset("a_tw", 2, "acc_tw");
    asset("a_half", 3, null, "pf_half");
    for (const [id, q] of [["a_rh", 110], ["a_crypto", 220], ["a_tw", 310], ["a_half", 1000]] as const) snap(db, id, "2026-01-31", q);
    const m = migrateEquityAccounts(db);
    assert.equal(at(m, "acc_rh").total, 110);
    assert.equal(at(m, "a_crypto").total, 220);
    assert.equal(at(m, "a_half").total, 500);
    assert.equal(Math.round(computeBalances(m).netMain), 110 + 220 + 310 + 500);
    assert.equal(migrateEquityAccounts(m), m);
  });

  it("converts snapshots and flows in the account's own currency", () => {
    const db = baseDb();
    db.accounts.find((a) => a.id === "rh")!.currencyId = "cur_twd";
    const rate = db.currencies.find((c) => c.id === "cur_twd")!.rateToMain;
    tx(db, "2026-01-05", "income", 10000, { currencyIso: "TWD", amountMain: 10000 * rate });
    snap(db, "rh", "2026-01-31", 12000);
    const gain = buildAccountingDataset(db).allRows.find((r) => r.source === "tms")!;
    assert.equal(gain.amount, Math.round(2000 * rate * 100) / 100);
    assert.equal(buildNetWorthSeries(db)!.accounts.find((a) => a.id === "rh")!.values[0], 12000 * rate);
  });

  it("sends market gains to whichever group owns the income Investing category", () => {
    const db = baseDb();
    db.categories.push({ id: "c_inv", type: "income", name: "📈 Investing", order: 90, updatedAt: 1000 });
    db.settings.groupRules = {
      customGroups: [{ id: "inv", name: "Investing", accountIds: [], categoryIds: ["c_inv"], portfolioIds: [], txIds: [] }],
    };
    snap(db, "rh", "2026-01-31", 500);
    const ds = buildAccountingDataset(db);
    assert.equal(ds.customGroups[0].income, 500);
    assert.equal(ds.groups.personal.income, 0);
  });

  it("migrates linked and standalone snapshot assets once, the same way on every device", () => {
    const db = createEmptyDb(1000);
    db.assetGroups.find((g) => g.id === "grp_invest")!.type = "investment";
    db.accounts.push({
      id: "acc_rh", groupId: "grp_invest", name: "Robinhood", currencyId: "cur_usd",
      openingBalance: 0, status: "active", order: 5, updatedAt: 1000,
    });
    db.trackedAssets.push(
      { id: "a1", portfolioId: "pf_me", name: "RH", kind: "brokerage", isCash: false, mmAccountId: "acc_rh", order: 0, updatedAt: 1000 },
      { id: "a2", portfolioId: "pf_me", name: "401k", kind: "retirement", isCash: false, order: 1, updatedAt: 1000 },
      { id: "a3", portfolioId: "pf_me", name: "Old", kind: "brokerage", isCash: false, order: 2, updatedAt: 1000, deletedAt: 1000 },
    );
    snap(db, "a1", "2026-01-31", 100);
    snap(db, "a2", "2026-01-31", 200);
    const old = structuredClone(db);

    const m = migrateEquityAccounts(db);
    assert.deepEqual(db, old); // input untouched
    assert.equal(m.valuations.find((v) => v.id === "v_a1_2026-01-31")!.assetId, "acc_rh");
    assert.equal(m.accounts.find((a) => a.id === "a2")!.equityKind, "retirement");
    assert.equal(m.accounts.some((a) => a.id === "a3"), false);
    assert.ok(m.trackedAssets.every((a) => a.deletedAt));
    assert.equal(migrateEquityAccounts(m), m);
    assert.deepEqual(migrateEquityAccounts(old), m);

    // A device still holding the old records converges on the migrated ones
    const merged = migrateEquityAccounts(mergeDb(old, m).db);
    assert.equal(computeBalances(merged).netMain, 300);
    assert.equal(merged.accounts.filter((a) => a.id === "a2").length, 1);
  });
});
