import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  categoryIdsWithRole,
  isCardBenefitsCategory,
  pinCategoryRoles,
  resolveInvestingCategory,
  type Category,
} from "../src/index";

const cat = (id: string, type: Category["type"], name: string, parentId: string | null = null): Category => ({
  id,
  type,
  name,
  parentId,
  order: 0,
  updatedAt: 1,
});

const sample = () => [
  cat("cc", "income", "💳 Credit Card"),
  cat("credit", "income", "credit", "cc"),
  cat("perks", "income", "benefits", "cc"),
  cat("fee", "income", "fee", "cc"),
  cat("cashback", "income", "cashback", "cc"),
  cat("inv", "income", "📈 Investing"),
  cat("trip", "expense", "✈️ Travel"),
  cat("air", "expense", "airfare", "trip"),
  cat("food", "expense", "Food"),
];

const ids = (cats: Category[], role: Parameters<typeof categoryIdsWithRole>[1]) => [
  ...categoryIdsWithRole(cats, role),
];

describe("category roles", () => {
  it("finds categories by name until a role is stored", () => {
    const cats = sample();
    assert.deepEqual(ids(cats, "card_credit"), ["credit"]);
    assert.deepEqual(ids(cats, "card_fee"), ["fee"]);
    assert.deepEqual(ids(cats, "travel"), ["trip", "air"]);
  });

  it("keeps working after categories and their parents are renamed or moved", () => {
    const cats = sample();
    pinCategoryRoles(cats, 50);
    for (const c of cats) {
      c.name = `renamed ${c.id}`;
      if (c.parentId === "cc") c.parentId = null;
    }
    assert.deepEqual(ids(cats, "card_credit"), ["credit"]);
    assert.equal(isCardBenefitsCategory("perks", cats), true);
    assert.deepEqual(ids(cats, "card_fee"), ["fee"]);
    assert.deepEqual(ids(cats, "travel"), ["trip", "air"]);
    assert.equal(resolveInvestingCategory(cats)?.id, "inv");
  });

  it("does not give the role to a new category that takes the old name", () => {
    const cats = sample();
    pinCategoryRoles(cats, 50);
    cats.find((c) => c.id === "trip")!.name = "Trips";
    cats.push(cat("other", "expense", "Travel gear"));
    assert.deepEqual(ids(cats, "travel"), ["trip", "air"]);
  });

  it("only touches matching categories, once", () => {
    const cats = sample();
    pinCategoryRoles(cats, 50);
    assert.equal(cats.find((c) => c.id === "food")!.updatedAt, 1);
    pinCategoryRoles(cats, 99);
    assert.equal(cats.find((c) => c.id === "trip")!.updatedAt, 50);
  });

  it("falls back to names again when the category holding the role is deleted", () => {
    const cats = sample();
    pinCategoryRoles(cats, 50);
    cats.find((c) => c.id === "trip")!.deletedAt = 60;
    cats.push(cat("trip2", "expense", "Travel"));
    assert.deepEqual(ids(cats, "travel"), ["trip2"]);
  });
});
