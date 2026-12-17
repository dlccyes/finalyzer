export interface SyncEntity {
  id: string;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface Currency extends SyncEntity {
  iso: string;
  name: string;
  symbol: string;
  rateToMain: number;
  isMain: boolean;
  order: number;
}

export type AssetGroupType =
  | "cash"
  | "bank"
  | "credit"
  | "debit"
  | "investment"
  | "loan"
  | "other";

export interface AssetGroup extends SyncEntity {
  name: string;
  type: AssetGroupType;
  order: number;
}

export type AccountStatus = "active" | "hidden" | "deleted";

export interface Account extends SyncEntity {
  groupId: string;
  name: string;
  currencyId: string;
  openingBalance: number;
  /** Owner ID (references `db.portfolios`; null/undefined defaults to the primary owner) */
  ownerId?: string | null;
  /** For debit cards: the bank account they draw from. For credit cards: payment account. */
  linkedAccountId?: string | null;
  memo?: string;
  status: AccountStatus;
  order: number;
}

export type CategoryKind = "income" | "expense";

export interface Category extends SyncEntity {
  type: CategoryKind;
  parentId?: string | null;
  name: string;
  order: number;
}

export type TxType = "income" | "expense" | "transfer" | "adjust_in" | "adjust_out";

export interface Transaction extends SyncEntity {
  /** YYYY-MM-DD */
  date: string;
  /** Epoch milliseconds for ordering within a day */
  timestamp: number;
  type: TxType;
  /** Amount in the account's native currency (negative expense = refund) */
  amount: number;
  /** Amount converted to main currency (USD) */
  amountMain: number;
  currencyIso: string;
  accountId: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  /** Optional explicit per-transaction group override (null/undefined = auto from GroupRules) */
  groupId?: string | null;
  note: string;
  memo: string;
}

export interface Portfolio extends SyncEntity {
  name: string;
  /** Legacy ownership share 0..100 (always 100 in UI) */
  ownership: number;
  order: number;
}

/** Semantic alias: Owners govern Net Worth across both ledger accounts and snapshot accounts. */
export type Owner = Portfolio;

export type TrackedAssetKind =
  | "brokerage"
  | "retirement"
  | "stock"
  | "crypto"
  | "cash"
  | "other";

export interface TrackedAsset extends SyncEntity {
  portfolioId: string;
  name: string;
  kind: TrackedAssetKind;
  /** Optional Money Manager account ID this asset replaces for brokerage gain calculation */
  mmAccountId?: string | null;
  /** If true, included in Net Worth but skipped in Accounting income (Money Manager tracks cash) */
  isCash: boolean;
  order: number;
}

export interface Valuation extends SyncEntity {
  assetId: string;
  /** YYYY-MM-DD */
  date: string;
  /** Holdings value */
  quantity: number;
  /** Margin or linked debt subtracted from holdings */
  debt: number;
  note?: string;
}

export type TxGroup = string;

export interface CustomGroup {
  id: string;
  name: string;
  accountIds: string[];
  categoryIds: string[];
  portfolioIds: string[];
  txIds: string[];
  /** Optional case-insensitive keywords matched against category or account names */
  terms?: string[];
}

export interface GroupRules {
  /** Configurable name for the fallback ("else") group when no ordered group matches (default: "Personal") */
  defaultGroupName?: string;
  /** Ordered groups evaluated top-to-bottom (if / else if); unmatched entries fall back to "personal" */
  customGroups?: CustomGroup[];
  /** Legacy fields kept optional for automatic migration from older backups */
  investingCategoryTerm?: string;
  dadTerms?: string[];
  dadAccountIds?: string[];
  dadTxIds?: string[];
}

export interface SmoothingRule {
  id: string;
  label: string;
  subcategory: string;
  matchStart: string;
  matchEnd: string;
  fromMonth: string;
  toMonth: string;
  enabled: boolean;
}

export interface SimulatorProfile {
  birthday: string;
  endAge: number;
  grossIncome: number;
  annualReturn: number;
  inflationRate: number;
  withdrawalRate: number;
  country: "US" | "TW";
  state: string;
  preTax401k: number;
  employerMatch: number;
  filingStatus: "single" | "married";
}

export interface GitHubConfig {
  connected: boolean;
  repo: string;
  branch: string;
  connectedAt?: number;
  lastBackupAt?: number;
  lastPullAt?: number;
  lastSyncedSha?: string;
}

export type ThemeMode = "system" | "light" | "dark";

export interface AppSettings {
  theme: ThemeMode;
  mainCurrencyIso: string;
  groupRules: GroupRules;
  smoothingRules: SmoothingRule[];
  simulatorProfile: SimulatorProfile;
  github?: GitHubConfig;
  lastModifiedAt: number;
  updatedAt: number;
}

export interface FinDb {
  version: 1;
  currencies: Currency[];
  assetGroups: AssetGroup[];
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  portfolios: Portfolio[];
  trackedAssets: TrackedAsset[];
  valuations: Valuation[];
  settings: AppSettings;
}
