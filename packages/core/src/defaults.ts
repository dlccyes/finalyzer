import type { FinDb, GroupRules, SimulatorProfile } from "./model";

export const DEFAULT_GROUP_RULES: GroupRules = {
  dadTerms: ["dad", "爸", "父親"],
  dadAccountIds: [],
  dadTxIds: [],
  investingCategoryTerm: "investing",
};

export const DEFAULT_SIMULATOR_PROFILE: SimulatorProfile = {
  birthday: "1996-01-01",
  endAge: 65,
  grossIncome: 180_000,
  annualReturn: 8,
  inflationRate: 3,
  withdrawalRate: 4,
  country: "US",
  state: "CA",
  preTax401k: 24_500,
  employerMatch: 50,
  filingStatus: "single",
};

export function createEmptyDb(now = Date.now()): FinDb {
  return {
    version: 1,
    currencies: [
      { id: "cur_usd", iso: "USD", name: "US Dollar", symbol: "$", rateToMain: 1, isMain: true, order: 0, updatedAt: now },
      { id: "cur_twd", iso: "TWD", name: "New Taiwan Dollar", symbol: "NT$", rateToMain: 0.031, isMain: false, order: 1, updatedAt: now },
      { id: "cur_eur", iso: "EUR", name: "Euro", symbol: "€", rateToMain: 1.08, isMain: false, order: 2, updatedAt: now },
      { id: "cur_jpy", iso: "JPY", name: "Japanese Yen", symbol: "¥", rateToMain: 0.0067, isMain: false, order: 3, updatedAt: now },
    ],
    assetGroups: [
      { id: "grp_cash", name: "Cash", type: "cash", order: 0, updatedAt: now },
      { id: "grp_bank", name: "Bank Accounts", type: "bank", order: 1, updatedAt: now },
      { id: "grp_credit", name: "Credit Cards", type: "credit", order: 2, updatedAt: now },
      { id: "grp_debit", name: "Debit Cards", type: "debit", order: 3, updatedAt: now },
      { id: "grp_invest", name: "Investments", type: "investment", order: 4, updatedAt: now },
    ],
    accounts: [
      { id: "acc_cash", groupId: "grp_cash", name: "Cash", currencyId: "cur_usd", openingBalance: 0, status: "active", order: 0, updatedAt: now },
      { id: "acc_checking", groupId: "grp_bank", name: "Checking", currencyId: "cur_usd", openingBalance: 0, status: "active", order: 1, updatedAt: now },
      { id: "acc_savings", groupId: "grp_bank", name: "High-Yield Savings", currencyId: "cur_usd", openingBalance: 0, status: "active", order: 2, updatedAt: now },
      { id: "acc_card", groupId: "grp_credit", name: "Credit Card", currencyId: "cur_usd", openingBalance: 0, linkedAccountId: "acc_checking", status: "active", order: 3, updatedAt: now },
    ],
    categories: [
      // Expense categories
      { id: "cat_food", type: "expense", name: "🍜 Food", order: 0, updatedAt: now },
      { id: "cat_food_groc", type: "expense", parentId: "cat_food", name: "Groceries", order: 0, updatedAt: now },
      { id: "cat_food_dine", type: "expense", parentId: "cat_food", name: "Dining out", order: 1, updatedAt: now },
      { id: "cat_housing", type: "expense", name: "🏠 Housing", order: 1, updatedAt: now },
      { id: "cat_housing_rent", type: "expense", parentId: "cat_housing", name: "Rent", order: 0, updatedAt: now },
      { id: "cat_housing_util", type: "expense", parentId: "cat_housing", name: "Utilities", order: 1, updatedAt: now },
      { id: "cat_transport", type: "expense", name: "🚗 Transport", order: 2, updatedAt: now },
      { id: "cat_transport_gas", type: "expense", parentId: "cat_transport", name: "Gas", order: 0, updatedAt: now },
      { id: "cat_transport_car", type: "expense", parentId: "cat_transport", name: "car payment", order: 1, updatedAt: now },
      { id: "cat_travel", type: "expense", name: "✈️ Travel", order: 3, updatedAt: now },
      { id: "cat_shopping", type: "expense", name: "🛍️ Shopping", order: 4, updatedAt: now },
      { id: "cat_ent", type: "expense", name: "🎮 Entertainment", order: 5, updatedAt: now },
      { id: "cat_health", type: "expense", name: "🩺 Health", order: 6, updatedAt: now },
      { id: "cat_investing", type: "expense", name: "📈 Investing", order: 7, updatedAt: now },
      { id: "cat_other_e", type: "expense", name: "Other", order: 8, updatedAt: now },
      // Income categories
      { id: "cat_salary", type: "income", name: "🥜 Comp", order: 0, updatedAt: now },
      { id: "cat_salary_pay", type: "income", parentId: "cat_salary", name: "Salary", order: 0, updatedAt: now },
      { id: "cat_salary_bonus", type: "income", parentId: "cat_salary", name: "Bonus", order: 1, updatedAt: now },
      { id: "cat_interest", type: "income", name: "🏦 Interest & Cashback", order: 1, updatedAt: now },
      { id: "cat_inc_other", type: "income", name: "Other Income", order: 2, updatedAt: now },
    ],
    transactions: [],
    portfolios: [
      { id: "pf_me", name: "me", ownership: 100, order: 0, updatedAt: now },
      { id: "pf_dad", name: "dad", ownership: 100, order: 1, updatedAt: now },
    ],
    trackedAssets: [],
    valuations: [],
    settings: {
      theme: "system",
      mainCurrencyIso: "USD",
      groupRules: { ...DEFAULT_GROUP_RULES, dadTerms: [...DEFAULT_GROUP_RULES.dadTerms], dadAccountIds: [], dadTxIds: [] },
      smoothingRules: [],
      simulatorProfile: { ...DEFAULT_SIMULATOR_PROFILE },
      lastModifiedAt: 0,
      updatedAt: now,
    },
  };
}
