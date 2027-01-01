import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  aggregateRows,
  buildAccountingDataset,
  buildNetWorthSeries,
  classifyTransaction,
  computeAccountRunningBalances,
  computeBalances,
  computeBoxPlotStats,
  computeCreditCardDashboard,
  createEmptyDb,
  currentInfoFromDb,
  evaluateAmountExpression,
  filterLedgerRows,
  findCashbackCreditCategoryId,
  formatCategoryFilterLabel,
  isCardBenefitsCategory,
  isCardFeeCategory,
  isCashbackCreditCategory,
  isSameCategoryFilter,
  matchesCategoryFilter,
  mergeDb,
  migrateEquityAccounts,
  parseMmbakDatabase,
  parseTrackMyStatsJson,
  projectFire,
  resolveAccountingWindow,
  resolveCreditCardCatalog,
  resolveCustomGroups,
  resolveDefaultGroupName,
  toggleCategoryFilter,
  type CategoryFilter,
  type FinDb,
  type LedgerRow,
  type SqlDatabaseLike,
} from "../src/index";

describe("calculator expression evaluator", () => {
  it("evaluates arithmetic expressions safely", () => {
    assert.equal(evaluateAmountExpression("12.50 + 4.25"), 16.75);
    assert.equal(evaluateAmountExpression("(100 - 20) / 4 * 2"), 40);
    assert.equal(evaluateAmountExpression("-15.5"), -15.5);
    assert.equal(evaluateAmountExpression("0"), 0);
    assert.equal(evaluateAmountExpression("0.00"), 0);
    assert.equal(evaluateAmountExpression("10 - 10"), 0);
    assert.ok(Object.is(evaluateAmountExpression("-0"), 0));
    assert.equal(evaluateAmountExpression("10 / 0"), null);
    assert.equal(evaluateAmountExpression("alert(1)"), null);
  });
});

describe("balances and debit card roll-up", () => {
  it("computes balances across income, expense, transfer, and debit cards", () => {
    const db = createEmptyDb(1000);
    db.accounts.push({
      id: "acc_debit",
      groupId: "grp_debit",
      name: "BofA Debit",
      currencyId: "cur_usd",
      openingBalance: 0,
      linkedAccountId: "acc_checking",
      status: "active",
      order: 10,
      updatedAt: 1000,
    });
    db.transactions.push(
      {
        id: "t1",
        date: "2026-01-01",
        timestamp: 1001,
        type: "income",
        amount: 5000,
        amountMain: 5000,
        currencyIso: "USD",
        accountId: "acc_checking",
        categoryId: "cat_salary_pay",
        note: "Paycheck",
        memo: "",
        updatedAt: 1001,
      },
      {
        id: "t2",
        date: "2026-01-02",
        timestamp: 1002,
        type: "expense",
        amount: 200,
        amountMain: 200,
        currencyIso: "USD",
        accountId: "acc_debit",
        categoryId: "cat_food_groc",
        note: "Groceries on debit",
        memo: "",
        updatedAt: 1002,
      },
      {
        id: "t3",
        date: "2026-01-03",
        timestamp: 1003,
        type: "transfer",
        amount: 1000,
        amountMain: 1000,
        currencyIso: "USD",
        accountId: "acc_checking",
        toAccountId: "acc_savings",
        note: "Move to HYSA",
        memo: "",
        updatedAt: 1003,
      },
    );

    const res = computeBalances(db);
    const checking = res.items.find((i) => i.account.id === "acc_checking");
    const savings = res.items.find((i) => i.account.id === "acc_savings");
    const debit = res.items.find((i) => i.account.id === "acc_debit");

    assert.equal(checking?.balance, 3800);
    assert.equal(savings?.balance, 1000);
    assert.equal(debit?.isDebitRolled, true);
    assert.equal(debit?.linkedBalance, 3800);
    assert.equal(debit?.linkedBalanceMain, 3800);
    assert.equal(debit?.linkedCurrency?.iso, "USD");
    assert.equal(res.totalAssetsMain, 4800);
    assert.equal(res.netMain, 4800);
  });
});

describe("TrackMyStats gains, deposits, net worth, and smoothing", () => {
  it("subtracts brokerage transfers to compute gains and tracks deposits", () => {
    const db = createEmptyDb(1000);
    db.accounts.push({
      id: "acc_rh",
      groupId: "grp_invest",
      name: "Robinhood",
      currencyId: "cur_usd",
      openingBalance: 0,
      status: "active",
      order: 5,
      updatedAt: 1000,
    });
    db.trackedAssets.push(
      {
        id: "tms_rh",
        portfolioId: "pf_me",
        name: "Robinhood Individual",
        kind: "brokerage",
        mmAccountId: "acc_rh",
        isCash: false,
        order: 0,
        updatedAt: 1000,
      },
      {
        id: "tms_401k",
        portfolioId: "pf_me",
        name: "Fidelity 401k",
        kind: "retirement",
        mmAccountId: null,
        isCash: false,
        order: 1,
        updatedAt: 1000,
      },
      {
        id: "tms_hysa",
        portfolioId: "pf_me",
        name: "Amex HYSA",
        kind: "cash",
        mmAccountId: null,
        isCash: true,
        order: 2,
        updatedAt: 1000,
      },
    );
    db.valuations.push(
      { id: "v1", assetId: "tms_rh", date: "2026-01-31", quantity: 10000, debt: 0, updatedAt: 1000 },
      { id: "v2", assetId: "tms_rh", date: "2026-02-28", quantity: 12500, debt: 500, updatedAt: 1000 },
      { id: "v3", assetId: "tms_401k", date: "2026-01-31", quantity: 50000, debt: 0, updatedAt: 1000 },
      { id: "v4", assetId: "tms_hysa", date: "2026-01-31", quantity: 20000, debt: 0, updatedAt: 1000 },
    );
    db.transactions.push(
      {
        id: "dep1",
        date: "2026-02-10",
        timestamp: 2000,
        type: "transfer",
        amount: 1500,
        amountMain: 1500,
        currencyIso: "USD",
        accountId: "acc_checking",
        toAccountId: "acc_rh",
        note: "Invest",
        memo: "",
        updatedAt: 2000,
      },
      {
        id: "car1",
        date: "2026-01-15",
        timestamp: 1500,
        type: "expense",
        amount: 600,
        amountMain: 600,
        currencyIso: "USD",
        accountId: "acc_checking",
        categoryId: "cat_transport_car",
        note: "Car lump",
        memo: "",
        updatedAt: 1500,
      },
    );
    db.settings.smoothingRules.push({
      id: "smooth_car",
      label: "Car payments",
      subcategory: "car payment",
      matchStart: "2026-01-01",
      matchEnd: "2026-03-31",
      fromMonth: "2026-01",
      toMonth: "2026-03",
      enabled: true,
    });

    const mdb = migrateEquityAccounts(db);
    const ds = buildAccountingDataset(mdb, { applySmoothing: true, includeTms: true });
    // Robinhood Feb net value = 12500 - 500 = 12000; prev = 10000; deposit = 1500 -> gain = 500
    const febGain = ds.personalRows.find((r) => r.id === "tms_v2");
    assert.equal(febGain?.amount, 500);
    assert.equal(ds.deposits.length, 1);
    assert.equal(ds.deposits[0].amount, 1500);
    // HYSA isCash -> no accounting income row
    assert.equal(ds.personalRows.some((r) => r.id === "tms_v4"), false);
    // Car lump $600 spread over Jan..Mar = $200/month
    const janAgg = aggregateRows(ds.personalRows, ["2026-01-01", "2026-01-31"]);
    const marAgg = aggregateRows(ds.personalRows, ["2026-03-01", "2026-03-31"]);
    assert.equal(janAgg.expense, 200);
    assert.equal(marAgg.expense, 200);

    // Net Worth uses live ledger cash accounts (excluding brokerage cash like acc_rh)
    // plus equity accounts (ignoring cash/HYSA snapshots so savings aren't double-counted)
    mdb.accounts.find((a) => a.id === "acc_checking")!.openingBalance = 25000;
    const nw = buildNetWorthSeries(mdb);
    assert.ok(nw);
    assert.equal(nw.months.length, 2);
    const febTotal = nw.accounts.reduce((s, a) => s + a.values[1], 0);
    // Checking: 25000 - 600 (Jan car) - 1500 (Feb transfer to RH) = 22900
    // RH ledger cash (acc_rh) is EXCLUDED because its snapshots include cash + holdings!
    // Brokerage snapshots: 12000 (RH) + 50000 (401k carried) = 62000; tms_hysa (isCash) is EXCLUDED!
    // Total = 22900 + 62000 = 84900
    assert.equal(febTotal, 84900);
    assert.equal(nw.accounts.some((a) => a.id === "tms_hysa"), false);
    assert.equal(nw.accounts.some((a) => a.id === "ledger_acc_rh"), false);
    const chkSeries = nw.accounts.find((a) => a.id === "ledger_acc_checking");
    assert.equal(chkSeries?.values[0], 24400);
    assert.equal(chkSeries?.values[1], 22900);
    assert.equal(chkSeries?.currencyIso, "USD");
    const k401Series = nw.accounts.find((a) => a.id === "tms_401k");
    assert.equal(k401Series?.asof[1], "2026-01-31");
    assert.equal(k401Series?.currencyIso, "USD");
  });
});

describe("LWW merge engine for git pull", () => {
  it("merges concurrent edits and honors soft-delete tombstones", () => {
    const base = createEmptyDb(1000);
    const local: FinDb = structuredClone(base);
    const remote: FinDb = structuredClone(base);

    // Local adds tx_local, edits tx_shared (older), deletes tx_del (newer)
    local.transactions.push(
      {
        id: "tx_local",
        date: "2026-05-01",
        timestamp: 5000,
        type: "expense",
        amount: 20,
        amountMain: 20,
        currencyIso: "USD",
        accountId: "acc_card",
        categoryId: "cat_food_dine",
        note: "Local coffee",
        memo: "",
        updatedAt: 5000,
      },
      {
        id: "tx_shared",
        date: "2026-05-01",
        timestamp: 2000,
        type: "expense",
        amount: 50,
        amountMain: 50,
        currencyIso: "USD",
        accountId: "acc_card",
        categoryId: "cat_food_dine",
        note: "Old note",
        memo: "",
        updatedAt: 2000,
      },
      {
        id: "tx_del",
        date: "2026-05-01",
        timestamp: 2000,
        type: "expense",
        amount: 10,
        amountMain: 10,
        currencyIso: "USD",
        accountId: "acc_card",
        categoryId: "cat_food_dine",
        note: "Deleted locally",
        memo: "",
        updatedAt: 9000,
        deletedAt: 9000,
      },
    );

    // Remote adds tx_remote, edits tx_shared (newer), still has tx_del alive (older)
    remote.transactions.push(
      {
        id: "tx_remote",
        date: "2026-05-02",
        timestamp: 6000,
        type: "expense",
        amount: 35,
        amountMain: 35,
        currencyIso: "USD",
        accountId: "acc_card",
        categoryId: "cat_food_groc",
        note: "Remote groceries",
        memo: "",
        updatedAt: 6000,
      },
      {
        id: "tx_shared",
        date: "2026-05-01",
        timestamp: 2000,
        type: "expense",
        amount: 55,
        amountMain: 55,
        currencyIso: "USD",
        accountId: "acc_card",
        categoryId: "cat_food_dine",
        note: "Newer remote note",
        memo: "",
        updatedAt: 7000,
      },
      {
        id: "tx_del",
        date: "2026-05-01",
        timestamp: 2000,
        type: "expense",
        amount: 10,
        amountMain: 10,
        currencyIso: "USD",
        accountId: "acc_card",
        categoryId: "cat_food_dine",
        note: "Deleted locally",
        memo: "",
        updatedAt: 2000,
      },
    );

    const res = mergeDb(local, remote);
    assert.equal(res.details.transactionsAdded, 1);
    assert.equal(res.details.transactionsUpdated, 1);
    assert.ok(res.localChangesToPush >= 2);

    const byId = new Map(res.db.transactions.map((t) => [t.id, t]));
    assert.equal(byId.get("tx_local")?.note, "Local coffee");
    assert.equal(byId.get("tx_remote")?.note, "Remote groceries");
    assert.equal(byId.get("tx_shared")?.note, "Newer remote note");
    assert.equal(byId.get("tx_shared")?.amount, 55);
    assert.equal(byId.get("tx_del")?.deletedAt, 9000);
  });
});

describe("FIRE calculator & importers", () => {
  it("projects FIRE age cleanly", () => {
    const r = projectFire({
      currentAge: 30,
      endAge: 60,
      currentNetWorth: 300_000,
      annualReturn: 8,
      inflationRate: 3,
      retirementSpending: 60_000,
      withdrawalRate: 4,
      preTax401k: 24_500,
      employerMatch: 50,
      country: "US",
      state: "CA",
      filingStatus: "single",
      yearlyIncome: [{ startAge: 30, endAge: 60, amount: 220_000 }],
      yearlySpending: [{ startAge: 30, endAge: 60, amount: 60_000 }],
      stopAtFire: true,
    });
    assert.equal(r.requiredSavings, 1_500_000);
    assert.ok(r.fireAge !== null && r.fireAge > 30 && r.fireAge < 50);
  });

  it("parses TrackMyStats JSON and MMBAK SQLite structure", () => {
    const tmsJson = JSON.stringify({
      portfolios: [
        {
          Name: "me",
          Ownership: 100,
          Assets: [
            {
              Name: "Vanguard Roth IRA",
              Valuations: [{ Date: "2026-01-31", Quantity: 42000, Debt: 0 }],
            },
          ],
        },
      ],
    });
    const parsed = parseTrackMyStatsJson(tmsJson, undefined, 1000);
    assert.equal(parsed.stats.assets, 1);
    assert.equal(parsed.trackedAssets[0].kind, "retirement");
    assert.equal(parsed.valuations[0].quantity, 42000);

    const fakeSql: SqlDatabaseLike = {
      exec(sql) {
        if (sql.includes("FROM CURRENCY")) {
          return [{ columns: ["uid", "ISO", "NAME", "SYMBOL", "RATE", "IS_MAIN_CURRENCY", "ORDER_SEQ", "IS_DEL"], values: [["u1", "USD", "Dollar", "$", 1, 1, 0, 0]] }];
        }
        if (sql.includes("FROM ASSETGROUP")) {
          return [{ columns: ["uid", "ACC_GROUP_NAME", "TYPE", "ORDERSEQ", "IS_DEL"], values: [["g1", "Bank", 2, 0, 0]] }];
        }
        if (sql.includes("FROM ASSETS")) {
          return [{ columns: ["uid", "groupUid", "NIC_NAME", "currencyUid", "ZDATA", "cardAssetUid", "ZDATA1", "ORDERSEQ"], values: [["a1", "g1", "Chase", "u1", "0", "", "", 0]] }];
        }
        if (sql.includes("FROM ZCATEGORY")) {
          return [{ columns: ["uid", "TYPE", "pUid", "NAME", "ORDERSEQ", "C_IS_DEL"], values: [["c1", 1, null, "Food", 0, 0]] }];
        }
        if (sql.includes("FROM INOUTCOME")) {
          return [{ columns: ["uid", "WDATE", "ZDATE", "DO_TYPE", "AMOUNT_ACCOUNT", "ZMONEY", "assetUid", "toAssetUid", "ctgUid", "currencyUid", "ZCONTENT", "ZDATA"], values: [["tx1", "2026-06-01", 1780272000000, "1", 12.5, 12.5, "a1", null, "c1", "u1", "Lunch", ""]] }];
        }
        return [];
      },
    };
    const mm = parseMmbakDatabase(fakeSql, 1000);
    assert.equal(mm.stats.transactions, 1);
    assert.equal(mm.transactions[0].note, "Lunch");

    const win = resolveAccountingWindow({
      range: "YTD",
      scopeStart: "2020-01-01",
      scopeEnd: "2026-12-31",
      through: "2026-08-15",
    });
    assert.deepEqual(win, ["2026-01-01", "2026-08-15"]);
  });
});

describe("box plot statistics", () => {
  it("computes Tukey quartiles, whiskers, and mean cleanly", () => {
    assert.equal(computeBoxPlotStats([]), null);

    const single = computeBoxPlotStats([8.24]);
    assert.deepEqual(single, {
      count: 1,
      min: 8.24,
      whiskerLow: 8.24,
      q1: 8.24,
      median: 8.24,
      mean: 8.24,
      q3: 8.24,
      whiskerHigh: 8.24,
      max: 8.24,
      iqr: 0,
    });

    const withOutlier = computeBoxPlotStats([10, 12, 14, 15, 16, 18, 20, 100]);
    assert.ok(withOutlier);
    assert.equal(withOutlier.count, 8);
    assert.equal(withOutlier.min, 10);
    assert.equal(withOutlier.whiskerLow, 10);
    assert.equal(withOutlier.median, 15.5);
    assert.equal(withOutlier.whiskerHigh, 20);
    assert.equal(withOutlier.max, 100);
    assert.equal(withOutlier.mean, 25.63);
  });
});

describe("account running balances", () => {
  it("computes exact running balance after each tx including refunds and debit roll-up", () => {
    const db = createEmptyDb(1000);
    db.accounts.push({
      id: "acc_debit",
      groupId: "grp_debit",
      name: "BofA Debit",
      currencyId: "cur_usd",
      openingBalance: 0,
      linkedAccountId: "acc_checking",
      status: "active",
      order: 10,
      updatedAt: 1000,
      deletedAt: null,
    });
    const checking = db.accounts.find((a) => a.id === "acc_checking")!;
    checking.openingBalance = 100;

    db.transactions.push(
      {
        id: "t1",
        date: "2026-01-01",
        timestamp: 1000,
        type: "income",
        amount: 500,
        amountMain: 500,
        currencyIso: "USD",
        accountId: "acc_checking",
        categoryId: "cat_salary",
        note: "Pay",
        memo: "",
        updatedAt: 1000,
        deletedAt: null,
      },
      {
        id: "t2",
        date: "2026-01-02",
        timestamp: 2000,
        type: "expense",
        amount: 40,
        amountMain: 40,
        currencyIso: "USD",
        accountId: "acc_debit",
        categoryId: "cat_food",
        note: "Lunch",
        memo: "",
        updatedAt: 2000,
        deletedAt: null,
      },
      {
        id: "t3",
        date: "2026-01-03",
        timestamp: 3000,
        type: "expense",
        amount: -15,
        amountMain: -15,
        currencyIso: "USD",
        accountId: "acc_checking",
        categoryId: "cat_food",
        note: "Refund",
        memo: "",
        updatedAt: 3000,
        deletedAt: null,
      },
    );

    const summary = computeBalances(db);
    const checkingItem = summary.items.find((i) => i.account.id === "acc_checking")!;
    const rows = computeAccountRunningBalances(db, "acc_checking");

    assert.equal(rows.length, 3);
    // Newest first
    assert.equal(rows[0].tx.id, "t3");
    assert.equal(rows[0].delta, 15);
    assert.equal(rows[0].balanceAfter, 575);
    assert.equal(rows[0].balanceAfter, checkingItem.balance);

    assert.equal(rows[1].tx.id, "t2");
    assert.equal(rows[1].delta, -40);
    assert.equal(rows[1].balanceAfter, 560);
    assert.equal(rows[1].viaDebitAccountName, "BofA Debit");

    assert.equal(rows[2].tx.id, "t1");
    assert.equal(rows[2].delta, 500);
    assert.equal(rows[2].balanceAfter, 600);
  });
});

describe("generalized custom transaction groups", () => {
  it("starts with no hardcoded custom groups and classifies by account, category, portfolio, and tx override", () => {
    const db = createEmptyDb(1000);
    assert.deepEqual(resolveCustomGroups(db), []);
    assert.equal(db.portfolios.length, 1);
    assert.equal(db.portfolios[0].id, "pf_me");

    db.portfolios.push({ id: "pf_biz", name: "Business", ownership: 100, order: 1, updatedAt: 1000 });
    db.accounts.push({
      id: "acc_biz",
      groupId: "grp_bank",
      name: "Biz Checking",
      currencyId: "cur_usd",
      openingBalance: 1000,
      ownerId: "pf_biz",
      status: "active",
      order: 10,
      updatedAt: 1000,
    });
    db.categories.push({
      id: "cat_client",
      type: "expense",
      name: "Client Ops",
      order: 20,
      updatedAt: 1000,
    });
    db.categories.push({
      id: "cat_client_sub",
      type: "expense",
      parentId: "cat_client",
      name: "Software",
      order: 0,
      updatedAt: 1000,
    });

    db.settings.groupRules = {
      defaultGroupName: "Personal",
      customGroups: [
        {
          id: "grp_biz",
          name: "Business",
          accountIds: ["acc_biz"],
          categoryIds: ["cat_client"],
          portfolioIds: ["pf_biz"],
          txIds: ["tx_by_rule"],
        },
      ],
    };

    db.trackedAssets.push({
      id: "ta_biz",
      portfolioId: "pf_biz",
      name: "Biz Brokerage",
      kind: "brokerage",
      isCash: false,
      order: 0,
      updatedAt: 1000,
    });
    db.valuations.push({
      id: "v_biz",
      assetId: "ta_biz",
      date: "2026-01-31",
      quantity: 5000,
      debt: 0,
      updatedAt: 1000,
    });

    const mkTx = (id: string, accountId: string, categoryId: string, amount: number, groupId?: string | null) => ({
      id,
      date: "2026-01-15",
      timestamp: 1000,
      type: "expense" as const,
      amount,
      amountMain: amount,
      currencyIso: "USD",
      accountId,
      categoryId,
      groupId,
      note: id,
      memo: "",
      updatedAt: 1000,
      deletedAt: null,
    });

    db.transactions.push(
      mkTx("tx_acc", "acc_biz", "cat_food", 100),
      mkTx("tx_subcat", "acc_checking", "cat_client_sub", 50),
      mkTx("tx_by_rule", "acc_checking", "cat_food", 25),
      mkTx("tx_by_field", "acc_checking", "cat_food", 30, "grp_biz"),
      mkTx("tx_force_personal", "acc_biz", "cat_food", 40, "personal"),
    );

    const accMap = new Map(db.accounts.map((a) => [a.id, a]));
    const catMap = new Map(db.categories.map((c) => [c.id, c]));
    const customGroups = resolveCustomGroups(db);

    assert.equal(classifyTransaction(db.transactions[0], accMap, catMap, db.settings.groupRules, customGroups), "grp_biz");
    assert.equal(classifyTransaction(db.transactions[1], accMap, catMap, db.settings.groupRules, customGroups), "grp_biz");
    assert.equal(classifyTransaction(db.transactions[2], accMap, catMap, db.settings.groupRules, customGroups), "grp_biz");
    assert.equal(classifyTransaction(db.transactions[3], accMap, catMap, db.settings.groupRules, customGroups), "grp_biz");
    assert.equal(classifyTransaction(db.transactions[4], accMap, catMap, db.settings.groupRules, customGroups), "personal");

    const ds = buildAccountingDataset(migrateEquityAccounts(db));
    assert.equal(ds.customGroups.length, 1);
    assert.equal(ds.customGroups[0].id, "grp_biz");
    assert.equal(ds.customGroups[0].expense, 205); // 100 + 50 + 25 + 30
    assert.equal(ds.customGroups[0].income, 5000); // portfolio snapshot gain
    assert.equal(ds.groups.personal.expense, 40);

    const nw = buildNetWorthSeries(migrateEquityAccounts(db));
    assert.ok(nw);
    const bizCash = nw.accounts.find((a) => a.id === "ledger_acc_biz");
    assert.ok(bizCash);
    assert.equal(bizCash.ownerId, "pf_biz");
    assert.equal(bizCash.ownerName, "Business");
    assert.equal(bizCash.group, "Business Cash");
    const bizSnap = nw.accounts.find((a) => a.id === "ta_biz");
    assert.ok(bizSnap);
    assert.equal(bizSnap.ownerId, "pf_biz");
    assert.equal(bizSnap.ownerName, "Business");
    assert.equal(bizSnap.group, "Business Brokerage");
    assert.deepEqual(
      nw.owners.map((o) => o.id),
      ["pf_me", "pf_biz"],
    );
  });

  it("auto-migrates legacy dadTerms / dadAccountIds / dadTxIds backups seamlessly", () => {
    const db = createEmptyDb(1000);
    db.accounts.push({
      id: "acc_legacy_1",
      groupId: "grp_bank",
      name: "Shared Dad Account",
      currencyId: "cur_usd",
      openingBalance: 0,
      status: "active",
      order: 10,
      updatedAt: 1000,
    });
    db.settings.groupRules = {
      dadTerms: ["dad"],
      dadAccountIds: ["acc_legacy_explicit"],
      dadTxIds: ["tx_legacy_1"],
      investingCategoryTerm: "investing",
    };

    const resolved = resolveCustomGroups(db);
    assert.equal(resolved.length, 2);
    assert.equal(resolved[0].id, "dad");
    assert.ok(resolved[0].accountIds.includes("acc_legacy_1"));
    assert.ok(resolved[0].accountIds.includes("acc_legacy_explicit"));
    assert.ok(resolved[0].txIds.includes("tx_legacy_1"));
    assert.equal(resolved[1].id, "personal_investing");
    assert.ok(resolved[1].categoryIds.includes("cat_investing"));
  });

  it("evaluates ordered groups as if / else if and supports configurable fallback name", () => {
    const db = createEmptyDb(1000);
    db.settings.groupRules = {
      defaultGroupName: "Household",
      customGroups: [
        {
          id: "g_first",
          name: "First",
          accountIds: ["acc_checking"],
          categoryIds: [],
          portfolioIds: [],
          txIds: [],
        },
        {
          id: "g_second",
          name: "Second",
          accountIds: [],
          categoryIds: ["cat_investing"],
          portfolioIds: [],
          txIds: [],
        },
      ],
    };
    assert.equal(resolveDefaultGroupName(db.settings.groupRules), "Household");
    const accMap = new Map(db.accounts.map((a) => [a.id, a]));
    const catMap = new Map(db.categories.map((c) => [c.id, c]));
    const groups = resolveCustomGroups(db);

    // Matches both #1 (acc_checking) and #2 (cat_investing) -> #1 wins!
    const bothTx = {
      id: "t_both",
      date: "2026-01-10",
      timestamp: 1000,
      type: "expense" as const,
      amount: 100,
      amountMain: 100,
      currencyIso: "USD",
      accountId: "acc_checking",
      categoryId: "cat_investing",
      note: "",
      memo: "",
      updatedAt: 1000,
      deletedAt: null,
    };
    assert.equal(classifyTransaction(bothTx, accMap, catMap, db.settings.groupRules, groups), "g_first");

    // Does not match #1 (acc_cash), matches #2 (cat_investing) -> #2 wins!
    const secondTx = { ...bothTx, id: "t_sec", accountId: "acc_cash" };
    assert.equal(classifyTransaction(secondTx, accMap, catMap, db.settings.groupRules, groups), "g_second");

    // Matches neither -> fallback "personal" (displayed as "Household")
    const fallbackTx = { ...bothTx, id: "t_fb", accountId: "acc_cash", categoryId: "cat_food" };
    assert.equal(classifyTransaction(fallbackTx, accMap, catMap, db.settings.groupRules, groups), "personal");
    const ds = buildAccountingDataset(migrateEquityAccounts(db));
    assert.equal(ds.defaultGroupName, "Household");
  });

  it("partitions Net Worth strictly by Owner and lets Stats Transaction Groups match by Owner cleanly", () => {
    const db = createEmptyDb(1000);
    // Rename primary owner away from default to prove zero hardcoded name assumptions
    db.portfolios[0].name = "Household";
    db.portfolios.push({ id: "pf_joint", name: "Joint", ownership: 100, order: 1, updatedAt: 1000 });
    db.accounts.push({
      id: "acc_joint",
      groupId: "grp_bank",
      name: "Joint Checking",
      currencyId: "cur_usd",
      openingBalance: 1500,
      ownerId: "pf_joint",
      status: "active",
      order: 10,
      updatedAt: 1000,
    });
    db.accounts.find((a) => a.id === "acc_checking")!.openingBalance = 2000; // ownerId unset -> primary owner
    db.trackedAssets.push(
      {
        id: "ta_main",
        portfolioId: db.portfolios[0].id,
        name: "Robinhood",
        kind: "brokerage",
        isCash: false,
        mmAccountId: null,
        order: 0,
        updatedAt: 1000,
      },
      {
        id: "ta_joint_ira",
        portfolioId: "pf_joint",
        name: "Joint Roth IRA",
        kind: "retirement",
        isCash: false,
        mmAccountId: null,
        order: 1,
        updatedAt: 1000,
      },
    );
    db.valuations.push(
      { id: "v_main", assetId: "ta_main", date: "2026-01-31", quantity: 10_000, debt: 0, updatedAt: 1000 },
      { id: "v_joint", assetId: "ta_joint_ira", date: "2026-01-31", quantity: 5_000, debt: 0, updatedAt: 1000 },
    );
    // Transaction Group matching Owner "pf_joint" covers BOTH Joint Checking txs AND Joint Roth IRA in Stats,
    // while category-only group never creates a Net Worth tab or leaks into Net Worth
    db.transactions.push({
      id: "tx_joint_exp",
      date: "2026-01-15",
      timestamp: 1000,
      type: "expense",
      amount: 200,
      amountMain: 200,
      currencyIso: "USD",
      accountId: "acc_joint",
      categoryId: "cat_food",
      note: "Joint dinner",
      memo: "",
      updatedAt: 1000,
      deletedAt: null,
    });
    db.settings.groupRules = {
      defaultGroupName: "Household",
      customGroups: [
        {
          id: "grp_joint",
          name: "Joint",
          accountIds: [],
          categoryIds: [],
          portfolioIds: ["pf_joint"],
          txIds: [],
        },
        {
          id: "grp_cat_only",
          name: "Category Only",
          accountIds: [],
          categoryIds: ["cat_investing"],
          portfolioIds: [],
          txIds: [],
        },
      ],
    };

    const nw = buildNetWorthSeries(migrateEquityAccounts(db));
    assert.ok(nw);
    assert.deepEqual(nw.owners, [
      { id: db.portfolios[0].id, name: "Household" },
      { id: "pf_joint", name: "Joint" },
    ]);

    const mainSnap = nw.accounts.find((a) => a.id === "ta_main");
    assert.ok(mainSnap);
    assert.equal(mainSnap.ownerId, db.portfolios[0].id);
    assert.equal(mainSnap.ownerName, "Household");
    assert.equal(mainSnap.group, "Brokerage");
    assert.equal(mainSnap.label, "Robinhood");

    const jointCash = nw.accounts.find((a) => a.id === "ledger_acc_joint");
    assert.ok(jointCash);
    assert.equal(jointCash.ownerId, "pf_joint");
    assert.equal(jointCash.ownerName, "Joint");
    assert.equal(jointCash.group, "Joint Cash");
    assert.equal(jointCash.label, "Joint Checking (Joint)");

    const jointSnap = nw.accounts.find((a) => a.id === "ta_joint_ira");
    assert.ok(jointSnap);
    assert.equal(jointSnap.ownerId, "pf_joint");
    assert.equal(jointSnap.ownerName, "Joint");
    assert.equal(jointSnap.group, "Joint Retirement");
    assert.equal(jointSnap.label, "Joint Roth IRA (Joint)");

    // Stats: tx on Joint Checking matches grp_joint purely via Owner (portfolioIds: ["pf_joint"])!
    const ds = buildAccountingDataset(migrateEquityAccounts(db));
    const jointGrp = ds.customGroups.find((g) => g.id === "grp_joint");
    assert.ok(jointGrp);
    assert.equal(jointGrp.expense, 200);
    assert.equal(jointGrp.income, 5_000);

    // FIRE live prefill uses primary owner (Household: 10,000 Robinhood + 2,000 Checking)
    const liveInfo = currentInfoFromDb(migrateEquityAccounts(db), "USD");
    assert.equal(liveInfo.netWorth?.value, 12_000);
  });

  it("treats account hidden status as UI-only in Net Worth history and balance totals", () => {
    const db = createEmptyDb(1000);
    const bankGroupId = db.accounts.find((a) => a.id === "acc_checking")!.groupId;
    const cardGroupId = db.accounts.find((a) => a.id === "acc_card")!.groupId;
    db.accounts = [
      {
        id: "acc_chk",
        groupId: bankGroupId,
        name: "Checking",
        currencyId: "cur_usd",
        openingBalance: 10_000,
        status: "active",
        order: 0,
        updatedAt: 1000,
      },
      {
        id: "acc_old_cc",
        groupId: cardGroupId,
        name: "Old Amex (Hidden)",
        currencyId: "cur_usd",
        openingBalance: 0,
        status: "hidden",
        order: 1,
        updatedAt: 1000,
      },
      {
        id: "acc_hidden_wallet",
        groupId: bankGroupId,
        name: "Hidden Wallet",
        currencyId: "cur_usd",
        openingBalance: 250,
        status: "hidden",
        order: 2,
        updatedAt: 1000,
      },
      {
        id: "acc_deleted",
        groupId: bankGroupId,
        name: "Deleted Acc",
        currencyId: "cur_usd",
        openingBalance: 9_999,
        status: "deleted",
        order: 3,
        updatedAt: 1000,
      },
    ];
    // Dec 2025: spend $1,500 on Old Amex; Jan 2026: pay it off from Checking and hide card
    db.transactions.push(
      {
        id: "tx_spend",
        date: "2025-12-15",
        timestamp: Date.parse("2025-12-15T12:00:00Z"),
        type: "expense",
        amount: 1_500,
        amountMain: 1_500,
        currencyIso: "USD",
        accountId: "acc_old_cc",
        note: "Holiday spend",
        memo: "",
        updatedAt: 1000,
      },
      {
        id: "tx_pay",
        date: "2026-01-10",
        timestamp: Date.parse("2026-01-10T12:00:00Z"),
        type: "transfer",
        amount: 1_500,
        amountMain: 1_500,
        currencyIso: "USD",
        accountId: "acc_chk",
        toAccountId: "acc_old_cc",
        note: "Pay off old card",
        memo: "",
        updatedAt: 1000,
      },
    );

    // Balances: hidden accounts omitted from default items (UI), but included in totals!
    const vis = computeBalances(db, false);
    assert.deepEqual(vis.items.map((i) => i.account.id), ["acc_chk"]);
    assert.equal(vis.totalAssetsMain, 8_750);
    assert.equal(vis.totalLiabilitiesMain, 0);
    assert.equal(vis.netMain, 8_750);
    const all = computeBalances(db, true);
    assert.equal(all.netMain, 8_750);
    assert.equal(all.items.some((i) => i.account.id === "acc_deleted"), false);

    // Net Worth history: 2025-12 includes Old Amex (-1,500) so paying it off in 2026-01 is NW-neutral (8,750 -> 8,750)
    const nw = buildNetWorthSeries(db)!;
    const iDec = nw.months.findIndex((m) => m.m === "2025-12");
    const iJan = nw.months.findIndex((m) => m.m === "2026-01");
    const totalAt = (idx: number) => nw.accounts.reduce((s, a) => s + (a.values[idx] || 0), 0);
    assert.equal(totalAt(iDec), 8_750);
    assert.equal(totalAt(iJan), 8_750);
    assert.equal(nw.accounts.some((a) => a.id === "acc_deleted"), false);
  });
});

describe("credit card credit tracker", () => {
  it("tracks calendar, member-year, recorded negative fees, benefits real values, expiring credits, and LWW merges", () => {
    const db = createEmptyDb(1000);
    db.categories.push(
      { id: "cat_cc", type: "income", name: "💳 Credit Card", order: 10, updatedAt: 1000 },
      { id: "cat_cc_cashback", type: "income", parentId: "cat_cc", name: "cashback", order: 0, updatedAt: 1000 },
      { id: "cat_cc_credit", type: "income", parentId: "cat_cc", name: "credit", order: 1, updatedAt: 1000 },
      { id: "cat_cc_fee", type: "income", parentId: "cat_cc", name: "fee", order: 2, updatedAt: 1000 },
      { id: "cat_cc_benefits", type: "income", parentId: "cat_cc", name: "benefits", order: 3, updatedAt: 1000 },
    );

    assert.equal(isCashbackCreditCategory("cat_cc_credit", db.categories), true);
    assert.equal(isCashbackCreditCategory("cat_cc_cashback", db.categories), false);
    assert.equal(isCardBenefitsCategory("cat_cc_benefits", db.categories), true);
    assert.equal(isCardBenefitsCategory("cat_cc_credit", db.categories), false);
    assert.equal(isCardFeeCategory("cat_cc_fee", db.categories), true);
    assert.equal(findCashbackCreditCategoryId(db.categories), "cat_cc_credit");

    db.creditCards.push(
      {
        id: "cc_gold",
        name: "Amex Gold",
        issuer: "Amex",
        annualFee: 325,
        order: 0,
        updatedAt: 1000,
        credits: [
          { id: "ben_gold_dining", name: "Dining Credit", amount: 10, cadence: "monthly", resetType: "calendar", defaultRealValue: 5 },
          { id: "ben_gold_resy", name: "Resy Credit", amount: 50, cadence: "semiannual", resetType: "calendar" },
        ],
      },
      {
        id: "cc_csp",
        name: "Chase Sapphire Preferred",
        issuer: "Chase",
        annualFee: 95,
        order: 1,
        updatedAt: 1000,
        credits: [
          { id: "ben_csp_hotel", name: "Chase Travel Hotel Credit", amount: 100, cadence: "annual", resetType: "member_year" },
        ],
      },
      {
        id: "cc_bilt",
        name: "Bilt Palladium",
        issuer: "Cardless",
        annualFee: 495,
        order: 2,
        updatedAt: 1000,
        credits: [
          { id: "ben_bilt_hotel", name: "Travel Portal Hotel Credit", amount: 200, cadence: "semiannual", resetType: "calendar" },
          { id: "ben_bilt_cash", name: "Annual Bilt Cash", amount: 200, cadence: "annual", resetType: "member_year" },
        ],
      },
      {
        id: "cc_no_credits",
        name: "No Credits AF Card",
        issuer: "BofA",
        annualFee: 95,
        order: 3,
        updatedAt: 1000,
        credits: [],
      },
    );

    db.accounts.push(
      {
        id: "acc_gold",
        groupId: "grp_credit",
        name: "Amex Gold",
        currencyId: "cur_usd",
        openingBalance: 0,
        creditCardId: "cc_gold",
        startDate: "2026-05-01",
        status: "active",
        order: 10,
        updatedAt: 1000,
      },
      {
        id: "acc_csp",
        groupId: "grp_credit",
        name: "Chase CSP",
        currencyId: "cur_usd",
        openingBalance: 0,
        creditCardId: "cc_csp",
        startDate: "2026-07-25",
        status: "active",
        order: 11,
        updatedAt: 1000,
      },
      {
        id: "acc_bilt",
        groupId: "grp_credit",
        name: "Bilt Palladium",
        currencyId: "cur_usd",
        openingBalance: 0,
        creditCardId: "cc_bilt",
        startDate: "2026-02-07",
        status: "active",
        order: 12,
        updatedAt: 1000,
      },
      {
        id: "acc_nocredits",
        groupId: "grp_credit",
        name: "Atmos Ascent",
        currencyId: "cur_usd",
        openingBalance: 0,
        creditCardId: "cc_no_credits",
        startDate: "2026-11-23",
        status: "active",
        order: 13,
        updatedAt: 1000,
      },
    );

    db.transactions.push(
      // Actual recorded annual fees (negative income under Credit Card / fee)
      {
        id: "tx_af_gold",
        date: "2026-05-13",
        timestamp: 1990,
        type: "income",
        amount: -305.67,
        amountMain: -305.67,
        currencyIso: "USD",
        accountId: "acc_gold",
        categoryId: "cat_cc_fee",
        note: "Amex Gold prorated AF",
        memo: "",
        updatedAt: 1990,
      },
      {
        id: "tx_af_csp",
        date: "2026-08-01",
        timestamp: 1991,
        type: "income",
        amount: -95,
        amountMain: -95,
        currencyIso: "USD",
        accountId: "acc_csp",
        categoryId: "cat_cc_fee",
        note: "CSP annual fee",
        memo: "",
        updatedAt: 1991,
      },
      {
        id: "tx_af_bilt",
        date: "2026-03-16",
        timestamp: 1992,
        type: "income",
        amount: -495,
        amountMain: -495,
        currencyIso: "USD",
        accountId: "acc_bilt",
        categoryId: "cat_cc_fee",
        note: "Bilt Palladium annual fee",
        memo: "",
        updatedAt: 1992,
      },
      // Non-credit card benefit with real value ($0 face, $35 real value)
      {
        id: "tx_ben_lounge",
        date: "2026-09-10",
        timestamp: 1995,
        type: "income",
        amount: 0,
        amountMain: 0,
        currencyIso: "USD",
        accountId: "acc_bilt",
        categoryId: "cat_cc_benefits",
        creditRealValue: 35,
        note: "Priority Pass lounge visit",
        memo: "",
        updatedAt: 1995,
      },
      // Amex Gold Nov dining credit: $10 face, $6 real value
      {
        id: "tx_c1",
        date: "2026-11-27",
        timestamp: 2001,
        type: "income",
        amount: 10,
        amountMain: 10,
        currencyIso: "USD",
        accountId: "acc_gold",
        categoryId: "cat_cc_credit",
        creditBenefitId: "ben_gold_dining",
        creditRealValue: 6,
        note: "amex gold dining credit",
        memo: "",
        updatedAt: 2001,
      },
      // Amex Gold H2 Resy credit: $50 face, no real value override -> falls back to $50
      {
        id: "tx_c2",
        date: "2026-10-23",
        timestamp: 2002,
        type: "income",
        amount: 50,
        amountMain: 50,
        currencyIso: "USD",
        accountId: "acc_gold",
        categoryId: "cat_cc_credit",
        creditBenefitId: "ben_gold_resy",
        note: "Resy Credit",
        memo: "",
        updatedAt: 2002,
      },
      // CSP member-year hotel credit used Dec 13, 2026 (within 2026-07-25..2027-07-24)
      {
        id: "tx_c3",
        date: "2026-12-13",
        timestamp: 2003,
        type: "income",
        amount: 100,
        amountMain: 100,
        currencyIso: "USD",
        accountId: "acc_csp",
        categoryId: "cat_cc_credit",
        creditBenefitId: "ben_csp_hotel",
        creditRealValue: 95,
        note: "Chase CSP hotel credit",
        memo: "",
        updatedAt: 2003,
      },
      // Bilt Cash ($100) logged under Credit Card / credit
      {
        id: "tx_c4",
        date: "2026-05-15",
        timestamp: 2004,
        type: "income",
        amount: 100,
        amountMain: 100,
        currencyIso: "USD",
        accountId: "acc_bilt",
        categoryId: "cat_cc_credit",
        creditBenefitId: "ben_bilt_cash",
        note: "bilt cash used",
        memo: "",
        updatedAt: 2004,
      },
    );

    const dash = computeCreditCardDashboard(db, { year: 2026, asOf: "2026-12-18" });
    // Only the 3 cards with credits are included (acc_nocredits excluded)
    assert.equal(dash.cards.length, 3);
    // Uses actual recorded AF (305.67 + 95 + 495 = 895.67), NOT stock AF (325 + 95 + 495 = 915)
    assert.equal(dash.totalAnnualFees, 895.67);
    assert.equal(dash.totalUsedFace, 10 + 50 + 100 + 100);
    // Real value includes $35 lounge benefit under Credit Card / benefits
    assert.equal(dash.totalUsedReal, 6 + 50 + 95 + 100 + 35);
    assert.equal(dash.netFeeReal, Math.round((895.67 - 286) * 100) / 100);

    const gold = dash.cards.find((c) => c.account.id === "acc_gold")!;
    assert.equal(gold.annualFee, 305.67);
    const dining = gold.benefits.find((b) => b.benefit.id === "ben_gold_dining")!;
    // Opened 2026-05-01 -> Jan..Apr are before_start, so 8 active months (May..Dec) = $80 available
    assert.equal(dining.activePeriodCount, 8);
    assert.equal(dining.availableFace, 80);
    assert.equal(dining.currentPeriod?.label, "Dec");
    assert.equal(dining.currentPeriod?.remainingFace, 10);
    assert.equal(dining.currentPeriod?.daysLeft, 13);

    const csp = dash.cards.find((c) => c.account.id === "acc_csp")!;
    const cspHotel = csp.benefits[0];
    assert.equal(cspHotel.cycleStartDate, "2026-07-25");
    assert.equal(cspHotel.cycleEndDate, "2027-07-24");
    assert.equal(cspHotel.usedFace, 100);
    assert.equal(cspHotel.usedReal, 95);
    assert.equal(cspHotel.remainingCurrentFace, 0);

    // Checking on 2027-01-10 still stays inside CSP's 2026-07-25..2027-07-24 member year!
    const dash2027 = computeCreditCardDashboard(db, { year: 2027, asOf: "2027-01-10" });
    const csp2027 = dash2027.cards.find((c) => c.account.id === "acc_csp")!;
    assert.equal(csp2027.benefits[0].cycleStartDate, "2026-07-25");
    assert.equal(csp2027.benefits[0].usedFace, 100);

    const bilt = dash.cards.find((c) => c.account.id === "acc_bilt")!;
    const biltCash = bilt.benefits.find((b) => b.benefit.id === "ben_bilt_cash")!;
    assert.equal(biltCash.usedFace, 100);
    assert.equal(biltCash.remainingCurrentFace, 100);
    assert.equal(bilt.benefitsReal, 35);

    // Expiring on 2026-12-18: Dec Dining ($10, 13d), H2 Bilt Hotel ($200, 13d), Bilt Cash ($100, 50d)
    assert.equal(dash.expiringCredits.length, 3);
    assert.equal(dash.expiringCredits.filter((e) => e.isExpiringSoon).length, 2);

    // LWW merge of creditCards
    const remote = structuredClone(db);
    remote.creditCards[0] = { ...remote.creditCards[0], annualFee: 350, updatedAt: 5000 };
    const merged = mergeDb(db, remote);
    assert.equal(merged.db.creditCards.find((c) => c.id === "cc_gold")?.annualFee, 350);
    assert.equal(merged.remoteChanges, 1);

    // Built-in card catalog contains only cards with credits and works with empty db.creditCards
    const freshDb = createEmptyDb(1000);
    assert.equal(freshDb.creditCards.length, 0);
    const catalog = resolveCreditCardCatalog(freshDb.creditCards);
    assert.ok(catalog.every((c) => c.credits.length > 0));
    assert.ok(catalog.some((c) => c.id === "cc_bilt_palladium" && c.credits.some((b) => b.id === "ben_bilt_palladium_cash")));
    assert.ok(catalog.some((c) => c.id === "cc_amex_gold"));
    assert.ok(catalog.some((c) => c.id === "cc_chase_csp" && c.credits[0].resetType === "member_year"));
    freshDb.accounts.push({
      id: "acc_builtin_bilt",
      groupId: "grp_credit",
      name: "My Bilt Palladium",
      currencyId: "cur_usd",
      openingBalance: 0,
      creditCardId: "cc_bilt_palladium",
      startDate: "2026-02-07",
      status: "active",
      order: 10,
      updatedAt: 1000,
    });
    const builtInDash = computeCreditCardDashboard(freshDb, { year: 2026, asOf: "2026-12-18" });
    assert.equal(builtInDash.cards.length, 1);
    // No fee transaction recorded yet -> actual recorded AF is 0 (stock AF is 495)
    assert.equal(builtInDash.cards[0].annualFee, 0);
    assert.equal(builtInDash.cards[0].stockAnnualFee, 495);
    assert.equal(builtInDash.cards[0].benefits.length, 2);

    // Timezone cutoff test: 2027-01-01T05:30:00Z = 2027-01-01 00:30 EST (ET expired),
    // 2026-12-31 22:30 MST (MT active), 2026-12-31 21:30 PST (PT active), 2026-12-31 19:30 HST (HST active)
    const tzDb = createEmptyDb(1000);
    tzDb.accounts.push(
      {
        id: "acc_tz_gold",
        groupId: "grp_credit",
        name: "Amex Gold",
        currencyId: "cur_usd",
        openingBalance: 0,
        creditCardId: "cc_amex_gold",
        startDate: "2026-05-01",
        status: "active",
        order: 1,
        updatedAt: 1000,
      },
      {
        id: "acc_tz_citi",
        groupId: "grp_credit",
        name: "Citi Premier",
        currencyId: "cur_usd",
        openingBalance: 0,
        creditCardId: "cc_citi_strata_premier",
        startDate: "2026-01-01",
        status: "active",
        order: 2,
        updatedAt: 1000,
      },
    );
    const tzDash = computeCreditCardDashboard(tzDb, {
      year: 2026,
      now: new Date("2027-01-01T05:30:00Z"),
    });
    const tzGold = tzDash.cards.find((c) => c.account.id === "acc_tz_gold")!;
    const tzUber = tzGold.benefits.find((b) => b.benefit.id === "ben_amex_gold_uber")!;
    const tzDining = tzGold.benefits.find((b) => b.benefit.id === "ben_amex_gold_dining")!;
    const tzCiti = tzDash.cards.find((c) => c.account.id === "acc_tz_citi")!;
    // Uber Cash uses ET (so 2027-01-01 00:30 EST is already expired for 2026 Dec!)
    assert.equal(tzUber.expirationTzLabel, "ET");
    assert.equal(tzUber.currentPeriod, null);
    assert.equal(tzUber.periods[11].isExpired, true);
    // Dining uses MT (2026-12-31 22:30 MST -> still Dec, 0 days left)
    assert.equal(tzDining.expirationTzLabel, "MT");
    assert.equal(tzDining.currentPeriod?.label, "Dec");
    assert.equal(tzDining.currentPeriod?.daysLeft, 0);
    // Citi Premier (ET) is already 2027-01-01 in ET -> 2026 period is expired!
    assert.equal(tzCiti.benefits[0].expirationTzLabel, "ET");
    assert.equal(tzCiti.benefits[0].currentPeriod, null);
    assert.equal(tzCiti.benefits[0].periods[0].isExpired, true);

    // creditPeriodKey override: 2026-10-31 Uber Cash assigned to Nov 2026 counts for Nov, not Oct
    tzDb.categories.push(
      { id: "cat_cc", type: "income", name: "💳 Credit Card", order: 10, updatedAt: 1000 },
      { id: "cat_cc_credit", type: "income", parentId: "cat_cc", name: "credit", order: 0, updatedAt: 1000 },
    );
    tzDb.transactions.push({
      id: "tx_oct31_nov_uber",
      date: "2026-10-31",
      timestamp: 3000,
      type: "income",
      amount: 10,
      amountMain: 10,
      currencyIso: "USD",
      accountId: "acc_tz_gold",
      categoryId: "cat_cc_credit",
      creditBenefitId: "ben_amex_gold_uber",
      creditPeriodKey: "2026-11-01_2026-11-30",
      note: "Uber cash",
      memo: "",
      updatedAt: 3000,
    });
    const ovDash = computeCreditCardDashboard(tzDb, { year: 2026, asOf: "2026-12-18" });
    const ovUber = ovDash.cards[0].benefits.find((b) => b.benefit.id === "ben_amex_gold_uber")!;
    assert.equal(ovUber.periods.find((p) => p.label === "Oct")?.usedFace, 0);
    assert.equal(ovUber.periods.find((p) => p.label === "Nov")?.usedFace, 10);
  });
});

describe("stats category and subcategory filters", () => {
  const sampleRows: LedgerRow[] = [
    { id: "r1", source: "mm", date: "2026-01-10", kind: "e", amount: 50, category: "Food", subcategory: "Dining", account: "Card", note: "Lunch", group: "personal" },
    { id: "r2", source: "mm", date: "2026-01-12", kind: "e", amount: 30, category: "Food", subcategory: "Alcohol", account: "Card", note: "Wine", group: "personal" },
    { id: "r3", source: "mm", date: "2026-01-15", kind: "e", amount: 20, category: "Food", subcategory: "no subcategory", account: "Card", note: "Misc", group: "personal" },
    { id: "r4", source: "mm", date: "2026-02-01", kind: "e", amount: 400, category: "Travel › Trips", subcategory: "Flights", account: "Card", note: "Flight", group: "personal" },
    { id: "r5", source: "mm", date: "2026-02-05", kind: "i", amount: 5000, category: "Salary", subcategory: "Paycheck", account: "Checking", note: "Pay", group: "personal" },
    { id: "r6", source: "mm", date: "2026-02-10", kind: "i", amount: 250, category: "Food", subcategory: "Refund", account: "Card", note: "Rebate", group: "personal" },
  ];

  it("filters by category, subcategory, kind, and names containing separator glyphs", () => {
    const foodCat: CategoryFilter = { kind: "spend", category: "Food" };
    assert.deepEqual(
      filterLedgerRows(sampleRows, foodCat).map((r) => r.id),
      ["r1", "r2", "r3"],
    );
    assert.equal(aggregateRows(filterLedgerRows(sampleRows, foodCat)).expense, 100);
    assert.equal(aggregateRows(filterLedgerRows(sampleRows, foodCat)).income, 0);

    const foodAlcohol: CategoryFilter = { kind: "spend", category: "Food", subcategory: "Alcohol" };
    assert.deepEqual(
      filterLedgerRows(sampleRows, foodAlcohol).map((r) => r.id),
      ["r2"],
    );
    assert.equal(formatCategoryFilterLabel(foodAlcohol), "Food › Alcohol");

    const foodNoSub: CategoryFilter = { kind: "spend", category: "Food", subcategory: "no subcategory" };
    assert.deepEqual(
      filterLedgerRows(sampleRows, foodNoSub).map((r) => r.id),
      ["r3"],
    );
    assert.equal(formatCategoryFilterLabel(foodNoSub), "Food (no sub)");

    const sepName: CategoryFilter = { kind: "spend", category: "Travel › Trips", subcategory: "Flights" };
    assert.deepEqual(
      filterLedgerRows(sampleRows, sepName).map((r) => r.id),
      ["r4"],
    );

    const incomeFood: CategoryFilter = { kind: "income", category: "Food" };
    assert.deepEqual(
      filterLedgerRows(sampleRows, incomeFood).map((r) => r.id),
      ["r6"],
    );
  });

  it("toggles selection off on repeat click and switches cleanly between category and subcategory", () => {
    const cat: CategoryFilter = { kind: "spend", category: "Food" };
    const sub: CategoryFilter = { kind: "spend", category: "Food", subcategory: "Dining" };

    const s1 = toggleCategoryFilter(null, cat);
    assert.equal(isSameCategoryFilter(s1, cat), true);

    // Clicking a subcategory switches from parent category to subcategory
    const s2 = toggleCategoryFilter(s1, sub);
    assert.equal(isSameCategoryFilter(s2, sub), true);

    // Clicking the same subcategory again deselects completely
    const s3 = toggleCategoryFilter(s2, sub);
    assert.equal(s3, null);

    // Clicking the same category twice toggles off
    assert.equal(toggleCategoryFilter(cat, cat), null);
  });

  it("matches folded Other pie slices across multiple targets", () => {
    const other: CategoryFilter = {
      kind: "spend",
      category: "__other",
      label: "Other (2 categories)",
      folded: [
        { category: "Food", subcategory: "Alcohol" },
        { category: "Travel › Trips" },
      ],
    };
    assert.equal(formatCategoryFilterLabel(other), "Other (2 categories)");
    assert.equal(matchesCategoryFilter(sampleRows[0], other), false);
    assert.equal(matchesCategoryFilter(sampleRows[1], other), true);
    assert.equal(matchesCategoryFilter(sampleRows[3], other), true);
    assert.equal(matchesCategoryFilter(sampleRows[4], other), false);
    assert.equal(toggleCategoryFilter(other, { ...other }), null);
  });
});
