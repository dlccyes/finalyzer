import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { centsPerPoint, transactionCpp } from "../src/index";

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
