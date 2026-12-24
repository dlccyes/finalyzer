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
  /** Cash balance plus shares valued by snapshots (brokerage, retirement, employer stock, crypto) */
  | "equity"
  /** Legacy name of "equity", rewritten by migrateEquityAccounts */
  | "investment"
  | "loan"
  | "other";

export interface AssetGroup extends SyncEntity {
  name: string;
  type: AssetGroupType;
  order: number;
}

export type EquityKind = "brokerage" | "retirement" | "stock" | "crypto" | "other";

/** The side of an equity account a transaction touches */
export type EquityLeg = "cash" | "equity";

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
  /** For credit card accounts: linked underlying CreditCardProduct ID */
  creditCardId?: string | null;
  /** For credit card accounts: card open / product-change start date (YYYY-MM-DD) for member-year credits */
  startDate?: string | null;
  /** For equity accounts: what the account holds */
  equityKind?: EquityKind | null;
  memo?: string;
  status: AccountStatus;
  order: number;
}

export type CategoryKind = "income" | "expense";

/** What the app does with a category beyond grouping. Kept on the category, so renaming it is safe. */
export type CategoryRole = "card_credit" | "card_benefits" | "card_fee" | "travel" | "investing";

export interface Category extends SyncEntity {
  type: CategoryKind;
  parentId?: string | null;
  name: string;
  order: number;
  /** Null/undefined: matched by name while no category holds the role (see category-roles.ts) */
  role?: CategoryRole | null;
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
  /** Side of `accountId` for equity accounts (null/undefined = cash) */
  accountLeg?: EquityLeg | null;
  /** Side of `toAccountId` for equity accounts (null/undefined = cash) */
  toAccountLeg?: EquityLeg | null;
  categoryId?: string | null;
  /** Optional explicit per-transaction group override (null/undefined = auto from GroupRules) */
  groupId?: string | null;
  /** Optional linked CreditBenefit ID (when logging a cashback/credit redemption) */
  creditBenefitId?: string | null;
  /** Optional explicit credit period key override (e.g. "2026-11-01_2026-11-30") when ledger date crosses a period boundary */
  creditPeriodKey?: string | null;
  /** Optional user-entered real value (in main currency) of a redeemed credit */
  creditRealValue?: number | null;
  /** Optional card points or airline/hotel miles spent on top of `amount` (any program) */
  points?: number | null;
  /** What the same thing would have cost in cash (in main currency), for cents per point */
  pointsCashPrice?: number | null;
  note: string;
  memo: string;
}

export type CreditCadence = "monthly" | "quarterly" | "semiannual" | "annual";
export type CreditResetType = "calendar" | "member_year";

export interface CreditBenefit {
  id: string;
  name: string;
  /** Face value per period in main currency (e.g. 10 for $10/mo, 50 for $50/half-year, 100 for $100/yr) */
  amount: number;
  cadence: CreditCadence;
  resetType: CreditResetType;
  /** Optional IANA timezone for period cutoff / expiration (e.g. "America/New_York", "America/Denver", "Pacific/Honolulu") */
  expirationTimeZone?: string | null;
  /** Optional default real value per period in main currency */
  defaultRealValue?: number | null;
  notes?: string;
  active?: boolean;
}

export interface CreditCardProduct extends SyncEntity {
  name: string;
  issuer?: string;
  /** Annual fee in main currency */
  annualFee: number;
  credits: CreditBenefit[];
  notes?: string;
  order: number;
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

/** Legacy TrackMyStats asset, converted into an equity Account by migrateEquityAccounts. */
export interface TrackedAsset extends SyncEntity {
  portfolioId: string;
  name: string;
  kind: TrackedAssetKind;
  /** Optional Money Manager account ID this asset replaces for brokerage gain calculation */
  mmAccountId?: string | null;
  /** If true, included in Net Worth but skipped in Accounting income (Money Manager tracks cash) */
  isCash: boolean;
  order: number;
  /** Set once converted: the equity account that took over its snapshots */
  migratedTo?: string | null;
}

/** Dated snapshot of an equity account's market value (cash + equity) */
export interface Valuation extends SyncEntity {
  /** Equity Account ID */
  assetId: string;
  /** YYYY-MM-DD */
  date: string;
  /** Market value: cash + equity (old snapshots: before margin debt) */
  quantity: number;
  /** Margin debt, only in old snapshots; new ones save 0 because margin is negative cash */
  debt: number;
  /** Epoch ms when recorded, set only on the snapshot's own day. Later moves that day are not in it. */
  at?: number;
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
  creditCards: CreditCardProduct[];
  settings: AppSettings;
}
