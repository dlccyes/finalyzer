import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  accountBalanceSeries,
  accountTransferStats,
  buildAccountingDataset,
  buildEquityMoves,
  buildNetWorthSeries,
  computeAccountRunningBalances,
  computeBalances,
  computeEquityPositions,
  createEmptyDb,
  equityGainSince,
  mergeDb,
  groupValuations,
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
  it("derives the gain from cash, equity transactions and the snapshot", () => {
    const db = baseDb();
    deposit(db, "2026-01-05", 1000);
    const b = buy(db, "2026-01-06", 600);
    assert.equal(transferKind(b), "buy");
    // Shares count at the amount invested until a snapshot exists
    assert.deepEqual(at(db, "rh"), {
      cash: 400, equity: 600, total: 1000, invested: 600,
      gain: null, heldSince: null, asOf: null,
    });
    snap(db, "rh", "2026-01-31", 1150);
    const p = at(db, "rh");
    assert.equal(p.cash, 400);
    assert.equal(p.equity, 750);
    assert.equal(p.gain, 150);

    // Only a snapshot changes the market value; later activity waits for the next one
    deposit(db, "2026-02-02", 500);
    buy(db, "2026-02-03", 300);
    tx(db, "2026-02-04", "income", 200, { accountLeg: "equity" });
    assert.deepEqual(at(db, "rh"), p);
    assert.equal(computeBalances(db).items.find((i) => i.account.id === "rh")!.balance, 600);
    snap(db, "rh", "2026-02-28", 1900);
    const q = at(db, "rh");
    assert.deepEqual([q.total, q.cash, q.equity, q.invested, q.gain], [1900, 600, 1300, 1100, 200]);
    assert.equal(at(db, "rh", "2026-01-31").total, 1150);
  });

  it("keeps one gain that includes shares already sold", () => {
    const db = baseDb();
    deposit(db, "2026-01-05", 1000);
    buy(db, "2026-01-06", 1000);
    snap(db, "rh", "2026-01-31", 1500);
    const sale = tx(db, "2026-02-10", "transfer", 750, { toAccountId: "rh", accountLeg: "equity" });
    assert.equal(transferKind(sale), "sell");
    snap(db, "rh", "2026-02-10", 1500);
    const p = at(db, "rh");
    assert.deepEqual([p.cash, p.equity, p.invested, p.gain], [750, 750, 250, 500]);
    tx(db, "2026-02-11", "transfer", 750, { toAccountId: "rh", accountLeg: "equity" });
    snap(db, "rh", "2026-02-28", 1500);
    const q = at(db, "rh");
    assert.deepEqual([q.cash, q.equity, q.gain], [1500, 0, 500]);
  });

  it("supports margin: negative cash is debt already netted by the snapshot", () => {
    const db = baseDb();
    deposit(db, "2026-01-05", 1000);
    buy(db, "2026-01-06", 1500);
    snap(db, "rh", "2026-01-31", 1600, 500);
    const p = at(db, "rh");
    assert.deepEqual([p.cash, p.equity, p.total, p.gain], [-500, 1600, 1100, 100]);
  });

  it("leaves each account the gain it made when shares move between accounts", () => {
    const db = baseDb();
    deposit(db, "2026-01-05", 1000, "fid");
    buy(db, "2026-01-06", 1000, "fid");
    snap(db, "fid", "2026-01-31", 1300);
    const move = tx(db, "2026-02-05", "transfer", 1300, {
      accountId: "fid", accountLeg: "equity", toAccountId: "rh", toAccountLeg: "equity",
    });
    assert.equal(transferKind(move), "equity_transfer");
    snap(db, "fid", "2026-02-28", 0);
    snap(db, "rh", "2026-02-28", 1350);
    assert.deepEqual([at(db, "fid").total, at(db, "fid").invested, at(db, "fid").gain], [0, -300, 300]);
    assert.deepEqual([at(db, "rh").cash, at(db, "rh").invested, at(db, "rh").gain], [0, 1300, 50]);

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
    assert.deepEqual([p.cash, p.total, p.invested, p.gain], [0, 1650, 1600, 50]);
    const ds = buildAccountingDataset(db);
    assert.equal(ds.groups.personal.income, 1650);
    assert.deepEqual(ds.allRows.filter((r) => r.source === "tms").map((r) => r.amount), [10, 40]);

    // After a rollover the old account keeps its gain and the new one starts at zero
    tx(db, "2026-03-05", "transfer", 1650, {
      accountId: "k_pre", accountLeg: "equity", toAccountId: "k_new", toAccountLeg: "equity",
    });
    snap(db, "k_pre", "2026-03-31", 0);
    assert.deepEqual([at(db, "k_pre").total, at(db, "k_pre").gain], [0, 50]);
    snap(db, "k_new", "2026-03-31", 1700);
    assert.equal(at(db, "k_new").gain, 50);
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

    // Post-snapshot buy updates live cash balance consistently across list and account history
    // while market value and snapshot cash remain anchored to the latest snapshot
    buy(db, "2026-02-05", 250);
    const afterBuy = computeBalances(db).items.find((i) => i.account.id === "rh")!;
    const afterBuyRows = computeAccountRunningBalances(db, "rh");
    assert.equal(afterBuy.balance, 150);
    assert.equal(afterBuyRows[0].balanceAfter, afterBuy.balance);
    assert.equal(afterBuy.equity!.cash, 400);
    assert.equal(afterBuy.totalMain, 1150);
  });

  it("keeps the new account's numbers when the old account is deleted or regrouped", () => {
    const run = (after: (db: FinDb) => void) => {
      const db = baseDb();
      tx(db, "2026-01-05", "income", 1000, { accountId: "k_pre", accountLeg: "equity" });
      snap(db, "k_pre", "2026-01-31", 1300);
      const move = tx(db, "2026-02-05", "transfer", 1300, {
        accountId: "k_pre", accountLeg: "equity", toAccountId: "k_new", toAccountLeg: "equity",
      });
      snap(db, "k_new", "2026-02-28", 1400);
      after(db);
      const p = at(db, "k_new");
      return [p.invested, p.gain, transferKind(move), buildAccountingDataset(db).allDeposits.length];
    };
    const expected = [1300, 100, "equity_transfer", 0];
    assert.deepEqual(run(() => {}), expected);
    assert.deepEqual(run((db) => { db.accounts.find((a) => a.id === "k_pre")!.deletedAt = 1; }), expected);
    assert.deepEqual(run((db) => { db.accounts.find((a) => a.id === "k_pre")!.groupId = "grp_bank"; }), expected);
  });

  it("counts the first snapshot as invested when shares were held before any purchase", () => {
    const db = baseDb();
    snap(db, "k_pre", "2026-01-31", 50000);
    assert.deepEqual([at(db, "k_pre").invested, at(db, "k_pre").gain, at(db, "k_pre").heldSince], [50000, 0, "2026-01-31"]);
    tx(db, "2026-02-05", "income", 800, { accountId: "k_pre", accountLeg: "equity" });
    assert.deepEqual([at(db, "k_pre").total, at(db, "k_pre").gain], [50000, 0]);
    snap(db, "k_pre", "2026-02-28", 51000);
    assert.deepEqual([at(db, "k_pre").invested, at(db, "k_pre").gain], [50800, 200]);
  });

  it("treats a cash correction as a new split of the known total, not as money arriving", () => {
    const db = baseDb();
    snap(db, "rh", "2026-01-31", 10000);
    tx(db, "2026-02-10", "adjust_in", 2000, {});
    const p = at(db, "rh");
    assert.deepEqual([p.cash, p.equity, p.total, p.gain], [2000, 8000, 10000, 0]);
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

  it("leaves money moved after a snapshot taken earlier the same day to the next snapshot", () => {
    const db = baseDb();
    snap(db, "rh", "2026-01-31", 1500);
    const d = deposit(db, "2026-01-31", 500);
    assert.equal(at(db, "rh").cash, 500); // end-of-day snapshot already has it
    db.valuations[0].at = d.timestamp - 1;
    assert.deepEqual([at(db, "rh").total, at(db, "rh").cash], [1500, 0]);
    snap(db, "rh", "2026-02-28", 2000);
    assert.deepEqual(buildAccountingDataset(db).allRows.filter((r) => r.date === "2026-02-28").length, 0);
  });

  it("values shares from a rollover at what arrived until the new account's first snapshot", () => {
    const db = baseDb();
    tx(db, "2026-02-05", "transfer", 1300, { accountId: "k_pre", accountLeg: "equity", toAccountId: "k_new", toAccountLeg: "equity" });
    assert.deepEqual([at(db, "k_new").total, at(db, "k_new").invested, at(db, "k_new").gain], [1300, 1300, null]);
  });

  it("keeps the gain when the cash balance is corrected on shares held from the start", () => {
    const db = baseDb();
    snap(db, "rh", "2026-01-31", 1000);
    snap(db, "rh", "2026-02-05", 1200);
    tx(db, "2026-02-10", "adjust_in", 300, {});
    assert.deepEqual([at(db, "rh").equity, at(db, "rh").invested, at(db, "rh").gain], [900, 700, 200]);
  });

  it("sums transfers by account and side, and buys and sells apart, within a period", () => {
    const db = baseDb();
    db.accounts.push({ id: "dc", groupId: "grp_debit", name: "Card", currencyId: "cur_usd", openingBalance: 0, linkedAccountId: "rh", status: "active", order: 9, updatedAt: 1000 });
    deposit(db, "2026-01-05", 1000);
    deposit(db, "2026-02-05", 500);
    deposit(db, "2026-02-28", 50, "dc"); // lands in the linked brokerage
    buy(db, "2026-02-06", 400);
    tx(db, "2026-02-07", "transfer", 120, { toAccountId: "rh", accountLeg: "equity" });
    tx(db, "2026-02-08", "transfer", 200, { toAccountId: "acc_checking" });
    tx(db, "2026-02-09", "transfer", 700, { accountId: "fid", accountLeg: "equity", toAccountId: "rh", toAccountLeg: "equity" });
    tx(db, "2026-02-10", "income", 99, {}); // not a transfer
    const stats = (from: string, to: string) => accountTransferStats(db, "rh", from, to);
    const s = stats("2026-02-01", "2026-02-28");
    assert.deepEqual(s.in, [
      { accountId: "fid", leg: "equity", amount: 700, count: 1 },
      { accountId: "acc_checking", leg: "cash", amount: 550, count: 2 },
    ]);
    assert.deepEqual(s.out, [{ accountId: "acc_checking", leg: "cash", amount: 200, count: 1 }]);
    assert.deepEqual([s.totalIn, s.totalOut, s.bought, s.sold], [1250, 200, { amount: 400, count: 1 }, { amount: 120, count: 1 }]);
    assert.equal(stats("", "2026-12-31").totalIn, 2250);
  });

  it("limits the gain to a period", () => {
    const db = baseDb();
    deposit(db, "2026-01-02", 1000);
    buy(db, "2026-01-03", 1000);
    snap(db, "rh", "2026-01-31", 1100);
    deposit(db, "2026-02-10", 500);
    buy(db, "2026-02-11", 500);
    snap(db, "rh", "2026-02-28", 1650);
    const moves = buildEquityMoves(db).get("rh")!;
    const since = (start: string | null) => equityGainSince(0, moves, groupValuations(db.valuations).get("rh")!, start);
    assert.equal(since(null), 150);
    assert.equal(since("2026-01-01"), 150);
    assert.equal(since("2026-01-31"), 50); // money added in February is not a gain
    assert.equal(since("2026-02-15"), 50);
    assert.equal(since("2026-02-28"), null); // no snapshot since then
  });

  it("tracks balance and transfers of regular accounts and their debit cards", () => {
    const db = baseDb();
    db.accounts.push({ id: "dc", groupId: "grp_debit", name: "Card", currencyId: "cur_usd", openingBalance: 0, linkedAccountId: "acc_checking", status: "active", order: 9, updatedAt: 1000 });
    const opening = db.accounts.find((a) => a.id === "acc_checking")!.openingBalance;
    deposit(db, "2026-01-05", 100);
    deposit(db, "2026-01-05", 40);
    tx(db, "2026-01-07", "transfer", 25, { accountId: "dc", toAccountId: "rh" });
    tx(db, "2026-01-08", "transfer", 60, { accountId: "rh", toAccountId: "acc_checking" });
    tx(db, "2026-01-09", "transfer", 5, { accountId: "acc_checking", toAccountId: "dc" }); // stays in the account
    assert.deepEqual(accountBalanceSeries(db, "acc_checking"), [
      { date: "2026-01-05", value: opening - 140 },
      { date: "2026-01-07", value: opening - 165 },
      { date: "2026-01-08", value: opening - 105 },
      { date: "2026-01-09", value: opening - 105 },
    ]);
    const bank = accountTransferStats(db, "acc_checking", "", "2026-12-31");
    assert.deepEqual(bank.out, [{ accountId: "rh", leg: "cash", amount: 165, count: 3 }]);
    assert.deepEqual(bank.in, [{ accountId: "rh", leg: "cash", amount: 60, count: 1 }]);
    const card = accountTransferStats(db, "dc", "", "2026-12-31");
    assert.deepEqual(card.out, [{ accountId: "rh", leg: "cash", amount: 25, count: 1 }]);
    assert.deepEqual(card.in, [{ accountId: "acc_checking", leg: "cash", amount: 5, count: 1 }]);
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
