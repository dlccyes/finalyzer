import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  aggregateRows,
  buildAccountingDataset,
  centsPerPoint,
  computePointsStats,
  createEmptyDb,
  summarizePoints,
  transactionCpp,
  type Transaction,
} from "../src/index";

describe("cents per point", () => {
  it("values points at the cash price minus what was still paid", () => {
    assert.equal(centsPerPoint(10000, 210, 10), 2);
    assert.equal(transactionCpp({ points: 20000, pointsCashPrice: 300, amountMain: 0 }), 1.5);
  });

  it("goes negative when cash would have been cheaper", () => {
    assert.equal(centsPerPoint(10000, 50, 100), -0.5);
  });

  it("is unknown without points or a cash price", () => {
    assert.equal(centsPerPoint(0, 100, 0), null);
    assert.equal(centsPerPoint(null, 100, 0), null);
    assert.equal(centsPerPoint(1000, null, 0), null);
    assert.equal(transactionCpp({ amountMain: 25 }), null);
  });
});

describe("points stats", () => {
  const tx = (id: string, date: string, amountMain: number, points: number | null, price: number | null, categoryId = "air") =>
    ({ id, date, timestamp: 0, type: "expense", amount: amountMain, amountMain, points, pointsCashPrice: price, categoryId }) as Transaction;
  const transactions = [
    tx("a", "2025-03-01", 10, 10000, 110),
    tx("b", "2026-01-01", 0, 30000, 900, "hotel"),
    tx("c", "2026-02-01", 5, 5000, null),
    tx("d", "2026-02-02", 20, null, null),
    { ...tx("e", "2026-02-03", 0, 9999, 999), deletedAt: 1 },
  ];

  it("weighs the average by points and leaves out redemptions without a cash price", () => {
    const s = computePointsStats({ transactions });
    assert.deepEqual([s.count, s.points, s.value, s.cpp], [3, 45000, 1000, 2.5]);
    assert.deepEqual(s.redemptions.map((r) => [r.tx.id, r.cpp]), [["c", null], ["b", 3], ["a", 1]]);
    assert.deepEqual(s.byYear.map((y) => [y.key, y.cpp]), [["2026", 3], ["2025", 1]]);
    assert.deepEqual(s.byCategory.map((c) => [c.key, c.points]), [["hotel", 30000], ["air", 15000]]);
  });

  it("filters by year", () => {
    const s = computePointsStats({ transactions }, "2025");
    assert.deepEqual([s.count, s.points, s.cpp], [1, 10000, 1]);
  });

  it("summarizes points across ledger rows and propagates them through accounting aggregates", () => {
    const db = createEmptyDb(1000);
    db.categories.push(
      { id: "cat_trv", type: "expense", name: "Travel", order: 10, updatedAt: 1000 },
      { id: "cat_trv_air", type: "expense", parentId: "cat_trv", name: "Flights", order: 0, updatedAt: 1000 },
      { id: "cat_trv_htl", type: "expense", parentId: "cat_trv", name: "Hotel", order: 1, updatedAt: 1000 },
    );
    db.transactions.push(
      {
        id: "p1",
        date: "2026-05-01",
        timestamp: 1000,
        type: "expense",
        amount: 50,
        amountMain: 50,
        currencyIso: "USD",
        accountId: "acc_checking",
        categoryId: "cat_trv_air",
        points: 15000,
        pointsCashPrice: 275,
        note: "Flight",
        memo: "",
        updatedAt: 1000,
      },
      {
        id: "p2",
        date: "2026-05-02",
        timestamp: 2000,
        type: "expense",
        amount: 0,
        amountMain: 0,
        currencyIso: "USD",
        accountId: "acc_checking",
        categoryId: "cat_trv_htl",
        points: 20000,
        pointsCashPrice: 300,
        note: "Hotel on points",
        memo: "",
        updatedAt: 1000,
      },
    );

    const ds = buildAccountingDataset(db, { includeTms: false });
    const agg = aggregateRows(ds.personalRows, ["2026-05-01", "2026-05-31"]);
    assert.deepEqual(agg.points, { count: 2, points: 35000, value: 525, cpp: 1.5 });
    const travel = agg.spend.find((c) => c.name === "Travel");
    assert.ok(travel);
    assert.deepEqual(travel.points, { count: 2, points: 35000, value: 525, cpp: 1.5 });
    const hotel = travel.subs.find((s) => s.name === "Hotel");
    assert.ok(hotel);
    assert.equal(hotel.total, 0);
    assert.deepEqual(hotel.points, { count: 1, points: 20000, value: 300, cpp: 1.5 });
    assert.deepEqual(summarizePoints(ds.personalRows), agg.points);
  });
});
