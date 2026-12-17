import type {
  Account,
  Category,
  CustomGroup,
  FinDb,
  GroupRules,
  Owner,
  Portfolio,
  SmoothingRule,
  TrackedAsset,
  Transaction,
  TxGroup,
} from "./model";

const r2 = (v: number) => Math.round(v * 100) / 100;

export type DateRange = [string, string];
export type PeriodPreset = "1M" | "6M" | "YTD" | "1Y" | "ALL" | "CUSTOM";

export interface LedgerRow {
  id: string;
  txId?: string;
  source: "mm" | "tms" | "smooth";
  date: string;
  timestamp?: number;
  kind: "i" | "e";
  amount: number;
  category: string;
  subcategory: string;
  account: string;
  note: string;
  group: TxGroup;
  opening?: boolean;
}

export interface DepositRow {
  date: string;
  amount: number;
  account: string;
  from: string;
  note: string;
  group: TxGroup;
}

export interface CategorySubNode {
  name: string;
  total: number;
  n: number;
}

export interface CategoryTreeNode {
  name: string;
  total: number;
  n: number;
  subs: CategorySubNode[];
}

export interface PeriodAggregate {
  income: number;
  expense: number;
  nIncome: number;
  nExpense: number;
  spend: CategoryTreeNode[];
  incomeTree: CategoryTreeNode[];
  refunds: { n: number; total: number };
  topExpenses: LedgerRow[];
  topIncome: LedgerRow[];
}

export interface MonthSpan {
  m: string;
  start: string;
  end: string;
  weeks: DateRange[];
}

export interface YearSpan {
  y: string;
  start: string;
  end: string;
}

export interface GroupTotal {
  income: number;
  expense: number;
}

export interface CustomGroupSummary {
  id: string;
  name: string;
  income: number;
  expense: number;
  rows: LedgerRow[];
  deposits: DepositRow[];
  spend: CategoryTreeNode[];
  incomeTree: CategoryTreeNode[];
}

export interface AccountingDataset {
  scopeStart: string;
  scopeEnd: string;
  dataThrough: string;
  defaultGroupName: string;
  years: YearSpan[];
  months: MonthSpan[];
  personalRows: LedgerRow[];
  allRows: LedgerRow[];
  deposits: DepositRow[];
  allDeposits: DepositRow[];
  openings: Array<{ acc: string; d: string; a: number }>;
  groups: Record<TxGroup, GroupTotal>;
  customGroups: CustomGroupSummary[];
  tmsThrough: string;
  appliedSmoothing: Array<{
    rule: SmoothingRule;
    total: number;
    months: number;
    entries: number;
    accounts: number;
  }>;
}

export interface NetWorthMonth {
  m: string;
  d: string;
}

export interface NetWorthOwnerMeta {
  id: string;
  name: string;
}

export interface NetWorthAccountSeries {
  id: string;
  /** Owner ID (`db.portfolios` record; partitions Net Worth across accounts + snapshots) */
  ownerId: string;
  /** Display name of the owner (e.g. "Personal", "Dad") */
  ownerName: string;
  group: string;
  name: string;
  label: string;
  currencyIso: string;
  source?: "snapshot" | "ledger";
  first: string;
  last: string;
  values: number[];
  asof: Array<string | null>;
}

export interface NetWorthSeries {
  through: string;
  months: NetWorthMonth[];
  owners: NetWorthOwnerMeta[];
  accounts: NetWorthAccountSeries[];
}

/* ---------- Date helpers (UTC-safe YYYY-MM-DD) ---------- */

export function isIsoDate(s: string): boolean {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function todayIso(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDaysIso(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function clampDate(s: string, min: string, max: string): string {
  return s < min ? min : s > max ? max : s;
}

export function lastDayOfMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export function shiftMonths(iso: string, delta: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + delta, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d, last)))
    .toISOString()
    .slice(0, 10);
}

export function weeksIn(first: string, last: string): DateRange[] {
  const out: DateRange[] = [];
  let a = first;
  while (a <= last) {
    const dt = new Date(`${a}T00:00:00Z`);
    const weekdayMon0 = (dt.getUTCDay() + 6) % 7; // Mon=0..Sun=6
    const bCand = addDaysIso(a, 6 - weekdayMon0);
    const b = bCand < last ? bCand : last;
    out.push([a, b]);
    a = addDaysIso(b, 1);
  }
  return out;
}

export function monthsIn(start: string, end: string): MonthSpan[] {
  const out: MonthSpan[] = [];
  let y = Number(start.slice(0, 4));
  let m = Number(start.slice(5, 7));
  const endY = Number(end.slice(0, 4));
  const endM = Number(end.slice(5, 7));
  while (y < endY || (y === endY && m <= endM)) {
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    const first = `${ym}-01` < start ? start : `${ym}-01`;
    const moEnd = lastDayOfMonth(ym);
    const last = moEnd > end ? end : moEnd;
    out.push({ m: ym, start: first, end: last, weeks: weeksIn(first, last) });
    if (m === 12) {
      y++;
      m = 1;
    } else {
      m++;
    }
  }
  return out;
}

export function yearsIn(start: string, end: string): YearSpan[] {
  const out: YearSpan[] = [];
  const y0 = Number(start.slice(0, 4));
  const y1 = Number(end.slice(0, 4));
  for (let y = y0; y <= y1; y++) {
    const ys = `${y}-01-01`;
    const ye = `${y}-12-31`;
    out.push({
      y: String(y),
      start: ys < start ? start : ys,
      end: ye > end ? end : ye,
    });
  }
  return out;
}

export function resolveAccountingWindow(opts: {
  range: PeriodPreset;
  cfrom?: string;
  cto?: string;
  scopeStart: string;
  scopeEnd: string;
  through: string;
}): DateRange {
  const { range, cfrom, cto, scopeStart, scopeEnd, through } = opts;
  const end = clampDate(through || scopeEnd, scopeStart, scopeEnd);
  if (range === "1M") return [clampDate(shiftMonths(end, -1), scopeStart, end), end];
  if (range === "6M") return [clampDate(shiftMonths(end, -6), scopeStart, end), end];
  if (range === "1Y") return [clampDate(shiftMonths(end, -12), scopeStart, end), end];
  if (range === "YTD") return [clampDate(`${end.slice(0, 4)}-01-01`, scopeStart, end), end];
  if (range === "CUSTOM") {
    let a = cfrom && isIsoDate(cfrom) ? clampDate(cfrom, scopeStart, scopeEnd) : scopeStart;
    let b = cto && isIsoDate(cto) ? clampDate(cto, scopeStart, scopeEnd) : end;
    if (a > b) [a, b] = [b, a];
    return [a, b];
  }
  return [scopeStart, scopeEnd];
}

export function clipRange(a: DateRange, win: DateRange): DateRange | null {
  if (a[0] > win[1] || a[1] < win[0]) return null;
  return [a[0] > win[0] ? a[0] : win[0], a[1] < win[1] ? a[1] : win[1]];
}

export function clipAccountingTimeline(
  years: YearSpan[],
  months: MonthSpan[],
  win: DateRange,
): { years: YearSpan[]; months: MonthSpan[] } {
  const cy: YearSpan[] = [];
  const cm: MonthSpan[] = [];
  for (const y of years) {
    const r = clipRange([y.start, y.end], win);
    if (r) cy.push({ ...y, start: r[0], end: r[1] });
  }
  for (const m of months) {
    const r = clipRange([m.start, m.end], win);
    if (r) {
      cm.push({
        ...m,
        start: r[0],
        end: r[1],
        weeks: m.weeks.map((w) => clipRange(w, r)).filter((w): w is DateRange => Boolean(w)),
      });
    }
  }
  return { years: cy, months: cm };
}

/* ---------- Classification ---------- */

const RETIREMENT_RE = /\b(IRA|401k|HSA)\b/i;
const STOCK_RE = /\bstock$/i;

export const DEFAULT_GROUP_ID: TxGroup = "personal";

export function resolveDefaultGroupName(rules?: GroupRules): string {
  const raw = rules?.defaultGroupName;
  return typeof raw === "string" && raw.trim() ? raw.trim() : "Personal";
}

function buildLegacyInvestingGroup(invTerm: string, categories?: Category[]): CustomGroup {
  const needle = invTerm.trim().toLowerCase();
  const catIds: string[] = [];
  for (const c of categories ?? []) {
    if (c.deletedAt) continue;
    if (c.name.toLowerCase().includes(needle)) catIds.push(c.id);
  }
  return {
    id: "personal_investing",
    name: "Personal Investing",
    accountIds: [],
    categoryIds: catIds,
    portfolioIds: [],
    txIds: [],
    // Only retain keyword fallback when categories were not provided to resolve IDs
    ...(catIds.length === 0 && !(categories && categories.length > 0) ? { terms: [invTerm.trim()] } : {}),
  };
}

/**
 * Resolve effective ordered custom groups from GroupRules.
 * Groups are evaluated top-to-bottom as an if / else if chain; anything unmatched
 * falls into the configurable fallback ("else") group (`DEFAULT_GROUP_ID`).
 *
 * Automatically migrates legacy `dadTerms` / `dadAccountIds` / `dadTxIds` and
 * legacy `investingCategoryTerm` from older backups.
 */
export function resolveCustomGroups(source: {
  settings?: { groupRules?: GroupRules };
  accounts?: Account[];
  categories?: Category[];
  portfolios?: Portfolio[];
}): CustomGroup[] {
  const rules = source.settings?.groupRules;
  const legacyInvTerm =
    typeof rules?.investingCategoryTerm === "string" ? rules.investingCategoryTerm.trim() : "";

  if (rules && Array.isArray(rules.customGroups)) {
    const out: CustomGroup[] = rules.customGroups
      .filter((g) => g && typeof g.id === "string" && g.id.trim() !== "")
      .map((g) => ({
        id: g.id,
        name: (g.name || g.id).trim(),
        accountIds: Array.isArray(g.accountIds) ? g.accountIds : [],
        categoryIds: Array.isArray(g.categoryIds) ? g.categoryIds : [],
        portfolioIds: Array.isArray(g.portfolioIds) ? g.portfolioIds : [],
        txIds: Array.isArray(g.txIds) ? g.txIds : [],
        ...(Array.isArray(g.terms) && g.terms.length > 0 ? { terms: g.terms } : {}),
      }));
    if (legacyInvTerm && !out.some((g) => g.id === "personal_investing")) {
      out.push(buildLegacyInvestingGroup(legacyInvTerm, source.categories));
    }
    return out;
  }

  // Automatic backwards-compatible synthesis for older backups without `customGroups`
  const legacyTerms = Array.isArray(rules?.dadTerms) ? rules.dadTerms.filter(Boolean) : [];
  const legacyAccIds = Array.isArray(rules?.dadAccountIds) ? rules.dadAccountIds.filter(Boolean) : [];
  const legacyTxIds = Array.isArray(rules?.dadTxIds) ? rules.dadTxIds.filter(Boolean) : [];
  const lowerTerms = legacyTerms.map((t) => t.toLowerCase());

  const accSet = new Set<string>(legacyAccIds);
  for (const a of source.accounts ?? []) {
    if (a.deletedAt) continue;
    const low = a.name.toLowerCase();
    if (lowerTerms.some((t) => low.includes(t))) accSet.add(a.id);
  }

  const catSet = new Set<string>();
  for (const c of source.categories ?? []) {
    if (c.deletedAt) continue;
    const low = c.name.toLowerCase();
    if (lowerTerms.some((t) => low.includes(t))) catSet.add(c.id);
  }

  const pfSet = new Set<string>();
  for (const p of source.portfolios ?? []) {
    if (p.deletedAt) continue;
    const low = p.name.toLowerCase();
    if (lowerTerms.some((t) => low === t || low.includes(t))) pfSet.add(p.id);
  }

  const synthesized: CustomGroup[] = [];
  if (
    accSet.size > 0 ||
    catSet.size > 0 ||
    pfSet.size > 0 ||
    legacyTxIds.length > 0 ||
    legacyTerms.length > 0
  ) {
    synthesized.push({
      id: "dad",
      name: "Dad",
      accountIds: [...accSet],
      categoryIds: [...catSet],
      portfolioIds: [...pfSet],
      txIds: [...legacyTxIds],
      ...(legacyTerms.length > 0 ? { terms: [...legacyTerms] } : {}),
    });
  }
  if (legacyInvTerm) {
    synthesized.push(buildLegacyInvestingGroup(legacyInvTerm, source.categories));
  }
  return synthesized;
}

const FALLBACK_PRIMARY_OWNER: Owner = {
  id: "pf_me",
  name: "Personal",
  ownership: 100,
  order: 0,
  updatedAt: 0,
};

/** Ordered list of active Owners (stored in `db.portfolios`), always non-empty. */
export function resolveOwners(db: Pick<FinDb, "portfolios">): Owner[] {
  const live = db.portfolios
    .filter((p) => !p.deletedAt)
    .sort((a, b) => a.order - b.order);
  return live.length > 0 ? live : [FALLBACK_PRIMARY_OWNER];
}

/** Primary (default) Owner — first ordered active Owner; unassigned ledger accounts belong here. */
export function resolvePrimaryOwner(db: Pick<FinDb, "portfolios">): Owner {
  return resolveOwners(db)[0];
}

/** Effective Owner of a ledger Account (defaults to the primary owner when `ownerId` is unset). */
export function resolveAccountOwner(
  acc: Pick<Account, "ownerId"> | undefined,
  owners: Owner[],
): Owner {
  const fallback = owners[0] ?? FALLBACK_PRIMARY_OWNER;
  if (!acc?.ownerId) return fallback;
  return owners.find((o) => o.id === acc.ownerId) ?? fallback;
}

/** Effective Owner of a snapshot TrackedAsset (defaults to the primary owner if its portfolio was removed). */
export function resolveAssetOwner(
  asset: Pick<TrackedAsset, "portfolioId">,
  owners: Owner[],
): Owner {
  const fallback = owners[0] ?? FALLBACK_PRIMARY_OWNER;
  return owners.find((o) => o.id === asset.portfolioId) ?? fallback;
}

/**
 * Classify a transaction for Stats using the explicit ordered protocol:
 *   0. Per-transaction override (`tx.groupId`), if valid -> that group (including fallback default).
 *   1..N. Ordered custom groups (first match wins: Group 1 `if`, Group 2 `else if`, ..., Group N `else if`).
 *         Within a group, conditions are OR (any matching owner, account, category, tx override, or legacy term).
 *   Fallback (`else`): `DEFAULT_GROUP_ID` ("personal").
 */
export function classifyTransaction(
  tx: Transaction,
  accMap: Map<string, Account>,
  catMap: Map<string, Category>,
  rules: GroupRules,
  customGroups?: CustomGroup[],
  owners?: Owner[],
): TxGroup {
  const groups = customGroups ?? resolveCustomGroups({ settings: { groupRules: rules } });

  if (tx.groupId) {
    if (tx.groupId === DEFAULT_GROUP_ID || groups.some((g) => g.id === tx.groupId)) {
      return tx.groupId;
    }
  }

  const cat = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
  const parent = cat?.parentId ? catMap.get(cat.parentId) : undefined;
  const acc = accMap.get(tx.accountId);
  const toAcc = tx.toAccountId ? accMap.get(tx.toAccountId) : undefined;
  const accOwnerId = acc
    ? (owners && owners.length > 0 ? resolveAccountOwner(acc, owners).id : (acc.ownerId ?? null))
    : null;
  const toAccOwnerId = toAcc
    ? (owners && owners.length > 0 ? resolveAccountOwner(toAcc, owners).id : (toAcc.ownerId ?? null))
    : null;

  const texts = [cat?.name, parent?.name, acc?.name, toAcc?.name]
    .filter((s): s is string => Boolean(s))
    .map((s) => s.toLowerCase());

  for (const g of groups) {
    if (g.txIds.includes(tx.id)) return g.id;
    if (g.accountIds.includes(tx.accountId)) return g.id;
    if (tx.toAccountId && g.accountIds.includes(tx.toAccountId)) return g.id;
    if (accOwnerId && g.portfolioIds.includes(accOwnerId)) return g.id;
    if (toAccOwnerId && g.portfolioIds.includes(toAccOwnerId)) return g.id;
    if (tx.categoryId && g.categoryIds.includes(tx.categoryId)) return g.id;
    if (parent && g.categoryIds.includes(parent.id)) return g.id;
    if (g.terms && g.terms.length > 0) {
      for (const term of g.terms) {
        const needle = term.toLowerCase();
        if (needle && texts.some((t) => t.includes(needle))) return g.id;
      }
    }
  }

  return DEFAULT_GROUP_ID;
}

export function classifyTrackedAsset(
  portfolio: Portfolio,
  asset: TrackedAsset,
  customGroups: CustomGroup[] = [],
): { group: TxGroup; category: string } | null {
  if (asset.isCash || asset.kind === "cash") return null;
  for (const g of customGroups) {
    if (
      g.portfolioIds.includes(portfolio.id) ||
      (asset.mmAccountId != null && g.accountIds.includes(asset.mmAccountId))
    ) {
      return { group: g.id, category: "📈 Investment gains" };
    }
  }
  if (asset.kind === "retirement" || RETIREMENT_RE.test(asset.name)) {
    return { group: "personal", category: "🏦 Retirement" };
  }
  if (asset.kind === "stock" || STOCK_RE.test(asset.name)) {
    return { group: "personal", category: "📊 Stock" };
  }
  return { group: "personal", category: "📈 Investment gains" };
}

export function trackedAssetLabel(nonPrimaryOwnerName: string | null, assetName: string): string {
  return nonPrimaryOwnerName ? `${assetName} (${nonPrimaryOwnerName})` : assetName;
}

export function netWorthGroup(nonPrimaryOwnerName: string | null, asset: TrackedAsset): string {
  const isRet = asset.kind === "retirement" || RETIREMENT_RE.test(asset.name);
  if (nonPrimaryOwnerName) {
    return `${nonPrimaryOwnerName} ${isRet ? "Retirement" : "Brokerage"}`;
  }
  return isRet ? "Retirement" : "Brokerage";
}

/* ---------- Tree & Period Aggregation ---------- */

export function treeFromRows(rows: LedgerRow[]): CategoryTreeNode[] {
  const cats = new Map<
    string,
    { name: string; total: number; n: number; subs: Map<string, CategorySubNode> }
  >();
  for (const row of rows) {
    let c = cats.get(row.category);
    if (!c) {
      c = { name: row.category, total: 0, n: 0, subs: new Map() };
      cats.set(row.category, c);
    }
    c.total += row.amount;
    c.n += 1;
    let s = c.subs.get(row.subcategory);
    if (!s) {
      s = { name: row.subcategory, total: 0, n: 0 };
      c.subs.set(row.subcategory, s);
    }
    s.total += row.amount;
    s.n += 1;
  }
  return [...cats.values()]
    .map((c) => ({
      name: c.name,
      total: r2(c.total),
      n: c.n,
      subs: [...c.subs.values()]
        .map((s) => ({ ...s, total: r2(s.total) }))
        .sort((a, b) => b.total - a.total),
    }))
    .sort((a, b) => b.total - a.total);
}

export function aggregateRows(rows: LedgerRow[], range?: DateRange): PeriodAggregate {
  const filtered = range
    ? rows.filter((x) => x.date >= range[0] && x.date <= range[1])
    : rows;
  const exp = filtered.filter((x) => x.kind === "e");
  const inc = filtered.filter((x) => x.kind === "i");
  const refunds = exp.filter((x) => x.amount < 0);
  return {
    income: r2(inc.reduce((s, x) => s + x.amount, 0)),
    expense: r2(exp.reduce((s, x) => s + x.amount, 0)),
    nIncome: inc.length,
    nExpense: exp.length,
    spend: treeFromRows(exp),
    incomeTree: treeFromRows(inc),
    refunds: { n: refunds.length, total: r2(refunds.reduce((s, x) => s + x.amount, 0)) },
    topExpenses: [...exp].filter((x) => x.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 10),
    topIncome: [...inc].filter((x) => x.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 10),
  };
}

/* ---------- Full Accounting Dataset Builder ---------- */

export function buildAccountingDataset(
  db: FinDb,
  opts?: { applySmoothing?: boolean; includeTms?: boolean },
): AccountingDataset {
  const includeTms = opts?.includeTms ?? true;
  const applySmoothing = opts?.applySmoothing ?? false;

  const accMap = new Map(db.accounts.filter((a) => !a.deletedAt).map((a) => [a.id, a]));
  const catMap = new Map(db.categories.filter((c) => !c.deletedAt).map((c) => [c.id, c]));
  const owners = resolveOwners(db);
  const pfMap = new Map<string, Portfolio>(owners.map((p) => [p.id, p]));
  const customGroupDefs = resolveCustomGroups(db);

  // Build TrackMyStats derived rows & replaced Money Manager account IDs
  const replacedAccIds = new Set<string>();
  const tmsRows: LedgerRow[] = [];
  const deposits: DepositRow[] = [];
  const customDepositsByGroup = new Map<string, DepositRow[]>();
  const openings: Array<{ acc: string; d: string; a: number }> = [];
  let tmsThrough = "";

  const liveTxs = db.transactions.filter((t) => !t.deletedAt);

  if (includeTms) {
    const liveAssets = db.trackedAssets.filter((a) => !a.deletedAt);
    const liveVals = db.valuations.filter((v) => !v.deletedAt);

    for (const asset of liveAssets) {
      const pf = pfMap.get(asset.portfolioId);
      if (!pf) continue;
      const role = classifyTrackedAsset(pf, asset, customGroupDefs);
      if (!role) continue;
      if (asset.mmAccountId) replacedAccIds.add(asset.mmAccountId);

      const customGrp =
        role.group === DEFAULT_GROUP_ID
          ? null
          : (customGroupDefs.find((g) => g.id === role.group) ?? null);
      const label = trackedAssetLabel(customGrp?.name ?? null, asset.name);
      const share = (pf.ownership ?? 100) / 100;

      // Transfers into (+) or out of (-) the linked Money Manager brokerage account
      const moves: Array<{ date: string; amount: number; other: string; note: string }> = [];
      if (asset.mmAccountId) {
        for (const tx of liveTxs) {
          if (tx.type !== "transfer") continue;
          if (tx.accountId === tx.toAccountId) continue;
          if (tx.toAccountId === asset.mmAccountId) {
            moves.push({
              date: tx.date,
              amount: r2(tx.amountMain),
              other: accMap.get(tx.accountId)?.name ?? "",
              note: tx.note,
            });
          } else if (tx.accountId === asset.mmAccountId) {
            moves.push({
              date: tx.date,
              amount: r2(-tx.amountMain),
              other: (tx.toAccountId && accMap.get(tx.toAccountId)?.name) || "",
              note: tx.note,
            });
          }
        }
        moves.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
        for (const m of moves) {
          const dep: DepositRow = {
            date: m.date,
            amount: m.amount,
            account: label,
            from: m.other,
            note: m.note,
            group: role.group,
          };
          if (role.group === "personal") {
            deposits.push(dep);
          } else {
            const arr = customDepositsByGroup.get(role.group) ?? [];
            arr.push(dep);
            customDepositsByGroup.set(role.group, arr);
          }
        }
      }

      const vals = liveVals
        .filter((v) => v.assetId === asset.id)
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

      let prev: number | null = null;
      let prevDate = "";
      for (const v of vals) {
        const netVal = r2((v.quantity - (v.debt || 0)) * share);
        if (v.date > tmsThrough) tmsThrough = v.date;
        const moved = r2(
          moves
            .filter((m) => m.date > prevDate && m.date <= v.date)
            .reduce((s, m) => s + m.amount, 0),
        );
        const delta = r2(netVal - (prev ?? 0) - moved);
        const opening = prev === null && netVal !== 0;
        if (delta !== 0) {
          let note =
            prev === null
              ? `First snapshot: $${netVal.toLocaleString("en-US", { minimumFractionDigits: 2 })}`
              : `Snapshot $${prev.toLocaleString("en-US", { minimumFractionDigits: 2 })} → $${netVal.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
          if (asset.mmAccountId) {
            note +=
              moved >= 0
                ? `, less $${moved.toLocaleString("en-US", { minimumFractionDigits: 2 })} deposited`
                : `, plus $${(-moved).toLocaleString("en-US", { minimumFractionDigits: 2 })} withdrawn`;
          }
          tmsRows.push({
            id: `tms_${v.id}`,
            source: "tms",
            date: v.date,
            kind: "i",
            amount: delta,
            category: role.category,
            subcategory: label,
            account: label,
            note,
            group: role.group,
            opening,
          });
          if (opening) openings.push({ acc: label, d: v.date, a: delta });
        }
        prev = netVal;
        prevDate = v.date;
      }
    }
  }

  deposits.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const arr of customDepositsByGroup.values()) {
    arr.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  // Build Money Manager income/expense rows (skipping accounts replaced by TrackMyStats)
  const mmRows: LedgerRow[] = [];
  let maxMmDate = "";
  let minDate = "";

  for (const tx of liveTxs) {
    if (tx.date > maxMmDate) maxMmDate = tx.date;
    if (tx.type !== "income" && tx.type !== "expense") continue;
    if (replacedAccIds.has(tx.accountId)) continue;
    if (!minDate || tx.date < minDate) minDate = tx.date;

    const group = classifyTransaction(tx, accMap, catMap, db.settings.groupRules, customGroupDefs, owners);
    const cat = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
    const parent = cat?.parentId ? catMap.get(cat.parentId) : undefined;
    const category = parent?.name ?? cat?.name ?? "(none)";
    const subcategory = parent ? (cat?.name ?? "no subcategory") : "no subcategory";
    const account = accMap.get(tx.accountId)?.name ?? "";

    mmRows.push({
      id: tx.id,
      txId: tx.id,
      source: "mm",
      date: tx.date,
      timestamp: tx.timestamp,
      kind: tx.type === "income" ? "i" : "e",
      amount: r2(tx.amountMain),
      category,
      subcategory,
      account,
      note: tx.note || "",
      group,
    });
  }

  for (const r of tmsRows) {
    if (!minDate || r.date < minDate) minDate = r.date;
  }

  const today = todayIso();
  const dataThrough = maxMmDate || tmsThrough || today;
  const firstYear = minDate ? Number(minDate.slice(0, 4)) : Number(today.slice(0, 4));
  const lastYear = Math.max(firstYear, Number((dataThrough > today ? dataThrough : today).slice(0, 4)));
  const scopeStart = `${firstYear}-01-01`;
  const scopeEnd = `${lastYear}-12-31`;

  let allRows = [...mmRows, ...tmsRows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // Smoothing rules (e.g., spreading lumpy car payments over ownership months)
  const appliedSmoothing: AccountingDataset["appliedSmoothing"] = [];
  const activeRules = (db.settings.smoothingRules || []).filter((r) => r.enabled);
  if (activeRules.length > 0) {
    const dropIds = new Set<string>();
    const syntheticRows: LedgerRow[] = [];

    for (const rule of activeRules) {
      const subLower = rule.subcategory.trim().toLowerCase();
      const matched = allRows.filter(
        (r) =>
          r.source === "mm" &&
          r.group === "personal" &&
          r.kind === "e" &&
          (r.subcategory.toLowerCase() === subLower || r.category.toLowerCase() === subLower) &&
          r.date >= rule.matchStart &&
          r.date <= rule.matchEnd,
      );
      if (matched.length === 0) continue;

      const [y0, m0] = rule.fromMonth.split("-").map(Number);
      const [y1, m1] = rule.toMonth.split("-").map(Number);
      const targetMonths: Array<[number, number]> = [];
      let y = y0;
      let m = m0;
      while (y < y1 || (y === y1 && m <= m1)) {
        targetMonths.push([y, m]);
        if (m === 12) {
          y++;
          m = 1;
        } else {
          m++;
        }
      }
      const n = targetMonths.length;
      if (n <= 0) continue;

      const totals = new Map<string, { acc: string; cat: string; sub: string; total: number }>();
      for (const r of matched) {
        const key = `${r.account}|${r.category}|${r.subcategory}`;
        const cur = totals.get(key) ?? { acc: r.account, cat: r.category, sub: r.subcategory, total: 0 };
        cur.total = r2(cur.total + r.amount);
        totals.set(key, cur);
      }

      const nonZeroAccounts = [...totals.values()].filter((t) => t.total !== 0);
      const grandTotal = r2(matched.reduce((s, r) => s + r.amount, 0));

      appliedSmoothing.push({
        rule,
        total: grandTotal,
        months: n,
        entries: matched.length,
        accounts: nonZeroAccounts.length,
      });

      if (applySmoothing) {
        for (const r of matched) dropIds.add(r.id);
        for (const item of nonZeroAccounts) {
          const share = r2(item.total / n);
          const lastShare = r2(item.total - share * (n - 1));
          targetMonths.forEach(([yr, mo], idx) => {
            const d = `${yr}-${String(mo).padStart(2, "0")}-01`;
            syntheticRows.push({
              id: `smooth_${rule.id}_${item.acc}_${yr}_${mo}`,
              source: "smooth",
              date: d,
              kind: "e",
              amount: idx === n - 1 ? lastShare : share,
              category: item.cat,
              subcategory: item.sub,
              account: item.acc,
              note: `${rule.label} (${item.total >= 0 ? "$" : "-$"}${Math.abs(item.total).toFixed(2)}), spread ${idx + 1}/${n}`,
              group: "personal",
            });
          });
        }
      }
    }

    if (applySmoothing && (dropIds.size > 0 || syntheticRows.length > 0)) {
      allRows = allRows
        .filter((r) => !dropIds.has(r.id))
        .concat(syntheticRows)
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    }
  }

  const defaultGroupName = resolveDefaultGroupName(db.settings.groupRules);
  const personalRows = allRows.filter((r) => r.group === DEFAULT_GROUP_ID);

  const sumKind = (arr: LedgerRow[], k: "i" | "e") =>
    r2(arr.filter((r) => r.kind === k).reduce((s, r) => s + r.amount, 0));

  const groups: Record<TxGroup, GroupTotal> = {
    [DEFAULT_GROUP_ID]: { income: sumKind(personalRows, "i"), expense: sumKind(personalRows, "e") },
  };

  const customGroups: CustomGroupSummary[] = customGroupDefs.map((g) => {
    const rows = allRows.filter((r) => r.group === g.id);
    const income = sumKind(rows, "i");
    const expense = sumKind(rows, "e");
    groups[g.id] = { income, expense };
    return {
      id: g.id,
      name: g.name,
      income,
      expense,
      rows,
      deposits: customDepositsByGroup.get(g.id) ?? [],
      spend: treeFromRows(rows.filter((r) => r.kind === "e")),
      incomeTree: treeFromRows(rows.filter((r) => r.kind === "i")),
    };
  });

  const allDeposits = [
    ...deposits,
    ...customGroups.flatMap((cg) => cg.deposits),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  return {
    scopeStart,
    scopeEnd,
    dataThrough,
    defaultGroupName,
    years: yearsIn(scopeStart, scopeEnd),
    months: monthsIn(scopeStart, scopeEnd),
    personalRows,
    allRows,
    deposits,
    allDeposits,
    openings,
    groups,
    customGroups,
    tmsThrough,
    appliedSmoothing,
  };
}

/* ---------- Net Worth Monthly Series ---------- */

export function buildNetWorthSeries(db: FinDb): NetWorthSeries | null {
  const pfMap = new Map(db.portfolios.filter((p) => !p.deletedAt).map((p) => [p.id, p]));
  // Only brokerage/investment/retirement/stock/crypto snapshots are used here;
  // cash & savings accounts come live from transaction balances.
  const liveAssets = db.trackedAssets.filter(
    (a) => !a.deletedAt && !a.isCash && a.kind !== "cash",
  );
  const liveVals = db.valuations.filter((v) => !v.deletedAt);

  const curById = new Map(db.currencies.filter((c) => !c.deletedAt).map((c) => [c.id, c]));
  const grpById = new Map(db.assetGroups.filter((g) => !g.deletedAt).map((g) => [g.id, g]));
  const liveLedgerAccs = db.accounts.filter((a) => !a.deletedAt);
  const accById = new Map(liveLedgerAccs.map((a) => [a.id, a]));

  // Ledger accounts excluded from Net Worth cash because brokerage snapshots include cash + holdings
  const excludedLedgerIds = new Set<string>();
  for (const a of liveAssets) {
    if (a.mmAccountId) excludedLedgerIds.add(a.mmAccountId);
  }
  for (const a of liveLedgerAccs) {
    const g = grpById.get(a.groupId);
    if (g?.type === "investment") excludedLedgerIds.add(a.id);
  }

  const isDebitRolled = (a: Account): boolean => {
    const g = grpById.get(a.groupId);
    return g?.type === "debit" && Boolean(a.linkedAccountId);
  };

  // Eligible active non-investment, non-debit-rolled ledger accounts
  const includedLedgerAccs = liveLedgerAccs.filter(
    (a) => a.status === "active" && grpById.has(a.groupId) && !excludedLedgerIds.has(a.id) && !isDebitRolled(a),
  );
  const includedLedgerSet = new Set(includedLedgerAccs.map((a) => a.id));

  // Map debit card IDs to their parent bank account
  const debitTarget = new Map<string, string>();
  for (const a of liveLedgerAccs) {
    if (isDebitRolled(a) && a.linkedAccountId) {
      debitTarget.set(a.id, a.linkedAccountId);
    }
  }
  const resolveTargetAcc = (id: string): string => debitTarget.get(id) ?? id;

  const owners = resolveOwners(db);
  const primaryOwner = owners[0];

  interface TempAcct {
    id: string;
    ownerId: string;
    ownerName: string;
    group: string;
    name: string;
    label: string;
    currencyIso: string;
    first: string;
    last: string;
    pts: Array<{ d: string; v: number }>;
  }

  const mainIso = (db.settings.mainCurrencyIso || "USD").toUpperCase();
  const snapAccts: TempAcct[] = [];
  let firstSnap = "9999-99-99";
  let through = "";

  for (const asset of liveAssets) {
    const owner = pfMap.get(asset.portfolioId);
    if (!owner) continue;
    const share = (owner.ownership ?? 100) / 100;
    const pts = liveVals
      .filter((v) => v.assetId === asset.id)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .map((v) => ({ d: v.date, v: r2((v.quantity - (v.debt || 0)) * share) }));

    if (pts.length === 0) continue;
    if (pts[0].d < firstSnap) firstSnap = pts[0].d;
    const lastDate = pts[pts.length - 1].d;
    if (lastDate > through) through = lastDate;

    const linkedAcc = asset.mmAccountId ? accById.get(asset.mmAccountId) : undefined;
    const snapCurIso = (linkedAcc ? curById.get(linkedAcc.currencyId)?.iso : undefined) || mainIso;
    const nonPrimaryName = owner.id === primaryOwner.id ? null : owner.name;

    snapAccts.push({
      id: asset.id,
      ownerId: owner.id,
      ownerName: owner.name,
      group: netWorthGroup(nonPrimaryName, asset),
      name: asset.name,
      label: trackedAssetLabel(nonPrimaryName, asset.name),
      currencyIso: snapCurIso.toUpperCase(),
      first: pts[0].d,
      last: lastDate,
      pts,
    });
  }

  // Chronological non-deleted transactions for ledger cash balances
  const sortedTxs = db.transactions
    .filter((t) => !t.deletedAt)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.timestamp - b.timestamp));

  let firstLedgerTx = "9999-99-99";
  let lastLedgerTx = "";
  const ledgerFirstByAcc = new Map<string, string>();
  const ledgerLastByAcc = new Map<string, string>();

  for (const tx of sortedTxs) {
    const a1 = resolveTargetAcc(tx.accountId);
    if (includedLedgerSet.has(a1)) {
      if (tx.date < firstLedgerTx) firstLedgerTx = tx.date;
      if (tx.date > lastLedgerTx) lastLedgerTx = tx.date;
      if (!ledgerFirstByAcc.has(a1)) ledgerFirstByAcc.set(a1, tx.date);
      ledgerLastByAcc.set(a1, tx.date);
    }
    if (tx.type === "transfer" && tx.toAccountId) {
      const a2 = resolveTargetAcc(tx.toAccountId);
      if (includedLedgerSet.has(a2)) {
        if (tx.date < firstLedgerTx) firstLedgerTx = tx.date;
        if (tx.date > lastLedgerTx) lastLedgerTx = tx.date;
        if (!ledgerFirstByAcc.has(a2)) ledgerFirstByAcc.set(a2, tx.date);
        ledgerLastByAcc.set(a2, tx.date);
      }
    }
  }

  if (lastLedgerTx > through) through = lastLedgerTx;
  // Start timeline at the earliest brokerage snapshot if snapshots exist (so pre-snapshot years
  // don't show a fake jump when brokerage tracking begins), otherwise at earliest ledger tx.
  const first = firstSnap !== "9999-99-99" ? firstSnap : firstLedgerTx;

  if (!through || first === "9999-99-99") return null;

  const months: NetWorthMonth[] = [];
  let y = Number(first.slice(0, 4));
  let m = Number(first.slice(5, 7));
  const endYm = through.slice(0, 7);
  while (`${y}-${String(m).padStart(2, "0")}` <= endYm) {
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    months.push({ m: ym, d: lastDayOfMonth(ym) });
    if (m === 12) {
      y++;
      m = 1;
    } else {
      m++;
    }
  }

  // 1) Brokerage snapshot series (carry forward latest valuation <= month end)
  const accounts: NetWorthAccountSeries[] = snapAccts.map((a) => {
    const values: number[] = [];
    const asof: Array<string | null> = [];
    for (const mo of months) {
      let found: { d: string; v: number } | null = null;
      for (let i = a.pts.length - 1; i >= 0; i--) {
        if (a.pts[i].d <= mo.d) {
          found = a.pts[i];
          break;
        }
      }
      values.push(found ? found.v : 0);
      asof.push(found ? found.d : null);
    }
    return {
      id: a.id,
      ownerId: a.ownerId,
      ownerName: a.ownerName,
      group: a.group,
      name: a.name,
      label: a.label,
      currencyIso: a.currencyIso,
      source: "snapshot",
      first: a.first,
      last: a.last,
      values,
      asof,
    };
  });

  // 2) Live cash / bank / card / virtual account series from ledger transactions
  if (includedLedgerAccs.length > 0) {
    const rateOf = (acc: Account | undefined): number => {
      if (!acc) return 1;
      return curById.get(acc.currencyId)?.rateToMain || 1;
    };

    const runningBal = new Map<string, number>();
    for (const a of liveLedgerAccs) {
      const target = resolveTargetAcc(a.id);
      runningBal.set(target, (runningBal.get(target) ?? 0) + (a.openingBalance || 0));
    }

    const valuesByAcc = new Map<string, number[]>();
    const asofByAcc = new Map<string, Array<string | null>>();
    const latestTxSeenByAcc = new Map<string, string>();
    for (const a of includedLedgerAccs) {
      valuesByAcc.set(a.id, []);
      asofByAcc.set(a.id, []);
    }

    let txIdx = 0;
    for (const mo of months) {
      while (txIdx < sortedTxs.length && sortedTxs[txIdx].date <= mo.d) {
        const tx = sortedTxs[txIdx++];
        const src = resolveTargetAcc(tx.accountId);
        if (includedLedgerSet.has(src)) latestTxSeenByAcc.set(src, tx.date);

        if (tx.type === "income" || tx.type === "adjust_in") {
          runningBal.set(src, (runningBal.get(src) ?? 0) + tx.amount);
        } else if (tx.type === "expense" || tx.type === "adjust_out") {
          runningBal.set(src, (runningBal.get(src) ?? 0) - tx.amount);
        } else if (tx.type === "transfer") {
          runningBal.set(src, (runningBal.get(src) ?? 0) - tx.amount);
          if (tx.toAccountId) {
            const dst = resolveTargetAcc(tx.toAccountId);
            if (includedLedgerSet.has(dst)) latestTxSeenByAcc.set(dst, tx.date);
            const destAcc = accById.get(tx.toAccountId);
            const destRate = rateOf(destAcc);
            const destAmount =
              destAcc && curById.get(destAcc.currencyId)?.iso === tx.currencyIso
                ? tx.amount
                : destRate > 0
                  ? tx.amountMain / destRate
                  : tx.amount;
            runningBal.set(dst, (runningBal.get(dst) ?? 0) + destAmount);
          }
        }
      }

      for (const a of includedLedgerAccs) {
        const curRate = curById.get(a.currencyId)?.rateToMain ?? 1;
        const valMain = r2((runningBal.get(a.id) ?? 0) * curRate);
        valuesByAcc.get(a.id)!.push(valMain);
        asofByAcc.get(a.id)!.push(latestTxSeenByAcc.get(a.id) ?? null);
      }
    }

    for (const a of includedLedgerAccs) {
      const vals = valuesByAcc.get(a.id)!;
      const hasAnyValue = vals.some((v) => Math.abs(v) >= 0.01);
      if (!hasAnyValue) continue;
      const owner = resolveAccountOwner(a, owners);
      const nonPrimaryName = owner.id === primaryOwner.id ? null : owner.name;
      const group = nonPrimaryName ? `${nonPrimaryName} Cash` : "Cash";
      const curIso = (curById.get(a.currencyId)?.iso || mainIso).toUpperCase();
      accounts.push({
        id: `ledger_${a.id}`,
        ownerId: owner.id,
        ownerName: owner.name,
        group,
        name: a.name,
        label: trackedAssetLabel(nonPrimaryName, a.name),
        currencyIso: curIso,
        source: "ledger",
        first: ledgerFirstByAcc.get(a.id) ?? first,
        last: through,
        values: vals,
        asof: asofByAcc.get(a.id)!,
      });
    }
  }

  if (accounts.length === 0) return null;

  const presentOwnerIds = new Set(accounts.map((a) => a.ownerId));
  const nwOwners: NetWorthOwnerMeta[] = owners
    .filter((o) => presentOwnerIds.has(o.id))
    .map((o) => ({ id: o.id, name: o.name }));

  return { through, months, owners: nwOwners, accounts };
}

export interface BoxPlotStats {
  count: number;
  min: number;
  whiskerLow: number;
  q1: number;
  median: number;
  mean: number;
  q3: number;
  whiskerHigh: number;
  max: number;
  iqr: number;
}

/**
 * Compute Tukey 5-number summary + mean for a list of numeric amounts.
 * Uses linear interpolation (R-7 / NumPy default) for quartiles and 1.5*IQR fences for whiskers.
 */
export function computeBoxPlotStats(values: number[]): BoxPlotStats | null {
  const finite = values.filter((v) => Number.isFinite(v));
  const n = finite.length;
  if (n === 0) return null;
  const sorted = [...finite].sort((a, b) => a - b);

  const quantile = (p: number): number => {
    const idx = (n - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
  };

  const q1 = quantile(0.25);
  const median = quantile(0.5);
  const q3 = quantile(0.75);
  const iqr = q3 - q1;
  const lowFence = q1 - 1.5 * iqr;
  const highFence = q3 + 1.5 * iqr;

  let whiskerLow = sorted[0];
  for (let i = 0; i < n; i++) {
    if (sorted[i] >= lowFence) {
      whiskerLow = sorted[i];
      break;
    }
  }
  let whiskerHigh = sorted[n - 1];
  for (let i = n - 1; i >= 0; i--) {
    if (sorted[i] <= highFence) {
      whiskerHigh = sorted[i];
      break;
    }
  }

  let sum = 0;
  for (let i = 0; i < n; i++) sum += sorted[i];

  return {
    count: n,
    min: r2(sorted[0]),
    whiskerLow: r2(whiskerLow),
    q1: r2(q1),
    median: r2(median),
    mean: r2(sum / n),
    q3: r2(q3),
    whiskerHigh: r2(whiskerHigh),
    max: r2(sorted[n - 1]),
    iqr: r2(iqr),
  };
}
