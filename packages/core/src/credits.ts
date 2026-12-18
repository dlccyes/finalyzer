import { resolveCreditCardCatalog } from "./card-catalog";
import type {
  Account,
  Category,
  CreditBenefit,
  CreditCadence,
  CreditCardProduct,
  FinDb,
  Transaction,
} from "./model";

export type CreditPeriodStatus = "before_start" | "used" | "partial" | "unused";

export interface CreditPeriodWindow {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
  beforeStart: boolean;
}

export interface CreditPeriodProgress extends CreditPeriodWindow {
  targetAmount: number;
  usedFace: number;
  usedReal: number;
  remainingFace: number;
  status: CreditPeriodStatus;
  isCurrent: boolean;
  isExpired: boolean;
  daysLeft: number;
  transactions: Transaction[];
}

export interface CreditBenefitSummary {
  benefit: CreditBenefit;
  expirationTzLabel: string | null;
  needsStartDate: boolean;
  cycleStartDate: string;
  cycleEndDate: string;
  periods: CreditPeriodProgress[];
  currentPeriod: CreditPeriodProgress | null;
  availableFace: number;
  usedFace: number;
  usedReal: number;
  remainingCurrentFace: number;
  completedCount: number;
  activePeriodCount: number;
}

export interface CreditCardAccountSummary {
  account: Account;
  product: CreditCardProduct;
  startDate: string | null;
  nextRenewalDate: string | null;
  daysUntilRenewal: number | null;
  /** Actual recorded annual fee for `year` from `Credit Card / fee` transactions */
  annualFee: number;
  /** Reference stock annual fee from the underlying card product */
  stockAnnualFee: number;
  feeTransactions: Transaction[];
  availableFace: number;
  usedFace: number;
  usedReal: number;
  benefitsFace: number;
  benefitsReal: number;
  benefitTransactions: Transaction[];
  remainingCurrentFace: number;
  netFeeFace: number;
  netFeeReal: number;
  benefits: CreditBenefitSummary[];
}

export interface ExpiringCreditItem {
  account: Account;
  product: CreditCardProduct;
  benefit: CreditBenefit;
  expirationTzLabel: string | null;
  period: CreditPeriodProgress;
  daysLeft: number;
  isExpiringSoon: boolean;
}

export interface CreditDashboardSummary {
  year: number;
  asOf: string;
  totalAnnualFees: number;
  totalAvailableFace: number;
  totalUsedFace: number;
  totalUsedReal: number;
  totalRemainingCurrentFace: number;
  netFeeFace: number;
  netFeeReal: number;
  cards: CreditCardAccountSummary[];
  unlinkedAccounts: Account[];
  expiringCredits: ExpiringCreditItem[];
  unlinkedCreditTxCount: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parseIsoDate(iso: string | null | undefined): { y: number; m: number; d: number } | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  if (!Number.isFinite(y) || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function fmtIso(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function clampIso(y: number, m: number, d: number): string {
  const maxD = daysInMonth(y, m);
  return fmtIso(y, m, Math.min(d, maxD));
}

function addMonthsClamped(y: number, m: number, d: number, deltaMonths: number): { y: number; m: number; d: number } {
  const total = (y * 12 + (m - 1)) + deltaMonths;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12 + 1;
  const nd = Math.min(d, daysInMonth(ny, nm));
  return { y: ny, m: nm, d: nd };
}

function addDaysIso(iso: string, deltaDays: number): string {
  const p = parseIsoDate(iso);
  if (!p) return iso;
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + deltaDays));
  return fmtIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = parseIsoDate(fromIso);
  const b = parseIsoDate(toIso);
  if (!a || !b) return 0;
  const msA = Date.UTC(a.y, a.m - 1, a.d);
  const msB = Date.UTC(b.y, b.m - 1, b.d);
  return Math.round((msB - msA) / 86_400_000);
}

/** Format a Date instant as YYYY-MM-DD in the given IANA timezone (falling back to local time). */
export function todayIsoInTimeZone(timeZone?: string | null, now = new Date()): string {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(now);
      const y = parts.find((p) => p.type === "year")?.value;
      const m = parts.find((p) => p.type === "month")?.value;
      const d = parts.find((p) => p.type === "day")?.value;
      if (y && m && d) return `${y}-${m}-${d}`;
    } catch {
      // fall through to local date
    }
  }
  return fmtIso(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** Short human-readable timezone badge for a credit's expiration cutoff timezone. */
export function shortTimeZoneLabel(timeZone?: string | null): string | null {
  if (!timeZone) return null;
  switch (timeZone) {
    case "America/New_York":
      return "ET";
    case "America/Chicago":
      return "CT";
    case "America/Denver":
      return "MT";
    case "America/Los_Angeles":
      return "PT";
    case "Pacific/Honolulu":
      return "HST";
    case "UTC":
    case "Etc/UTC":
      return "UTC";
    default:
      return timeZone.split("/").pop()?.replace(/_/g, " ") ?? timeZone;
  }
}

function isCreditCardParentName(parentName: string): boolean {
  return (
    parentName.includes("credit card") ||
    parentName.includes("cashback") ||
    parentName.includes("reward")
  );
}

/**
 * Returns true if the given income category represents a credit card statement credit
 * (e.g. "💳 Credit Card / credit" or legacy "💳 Cashback / credit").
 */
export function isCashbackCreditCategory(
  categoryId: string | null | undefined,
  categories: Category[],
): boolean {
  if (!categoryId) return false;
  const byId = new Map(categories.map((c) => [c.id, c]));
  const cat = byId.get(categoryId);
  if (!cat || cat.deletedAt || cat.type !== "income") return false;
  const name = cat.name.trim().toLowerCase();
  const parent = cat.parentId ? byId.get(cat.parentId) : undefined;
  const parentName = parent?.name.trim().toLowerCase() ?? "";
  if (isCreditCardParentName(parentName) && (name === "credit" || name === "credits")) return true;
  if (parentName.includes("cashback") && name.includes("credit")) return true;
  if (name.includes("cashback") && name.includes("credit")) return true;
  return false;
}

/**
 * Returns true if the given income category represents non-credit card benefits
 * (e.g. "💳 Credit Card / benefits"), which support entering a real value.
 */
export function isCardBenefitsCategory(
  categoryId: string | null | undefined,
  categories: Category[],
): boolean {
  if (!categoryId) return false;
  const byId = new Map(categories.map((c) => [c.id, c]));
  const cat = byId.get(categoryId);
  if (!cat || cat.deletedAt || cat.type !== "income") return false;
  const name = cat.name.trim().toLowerCase();
  const parent = cat.parentId ? byId.get(cat.parentId) : undefined;
  const parentName = parent?.name.trim().toLowerCase() ?? "";
  return isCreditCardParentName(parentName) && (name === "benefits" || name === "benefit");
}

/**
 * Returns true if the given category represents a credit card annual fee
 * (e.g. "💳 Credit Card / fee" recorded as negative income, or legacy expense "CC AF").
 */
export function isCardFeeCategory(
  categoryId: string | null | undefined,
  categories: Category[],
): boolean {
  if (!categoryId) return false;
  const byId = new Map(categories.map((c) => [c.id, c]));
  const cat = byId.get(categoryId);
  if (!cat || cat.deletedAt) return false;
  const name = cat.name.trim().toLowerCase();
  const parent = cat.parentId ? byId.get(cat.parentId) : undefined;
  const parentName = parent?.name.trim().toLowerCase() ?? "";
  if (
    cat.type === "income" &&
    isCreditCardParentName(parentName) &&
    (name === "fee" || name === "fees" || name === "af" || name === "annual fee")
  ) {
    return true;
  }
  if (cat.type === "expense" && (name === "cc af" || name === "annual fee")) {
    return true;
  }
  return false;
}

/** Finds the best matching "Credit Card / credit" (or legacy "Cashback / credit") income category ID. */
export function findCashbackCreditCategoryId(categories: Category[]): string | null {
  const live = categories.filter((c) => !c.deletedAt && c.type === "income");
  const exact = live.find((c) => isCashbackCreditCategory(c.id, categories));
  if (exact) return exact.id;
  const fallback = live.find((c) => {
    const low = c.name.toLowerCase();
    return low.includes("credit card") || low.includes("cashback");
  });
  return fallback?.id ?? null;
}

export function cadenceLabel(cadence: CreditCadence): string {
  switch (cadence) {
    case "monthly":
      return "Monthly";
    case "quarterly":
      return "Quarterly";
    case "semiannual":
      return "Semi-Annual";
    case "annual":
      return "Annual";
  }
}

export function annualFaceValue(benefit: CreditBenefit): number {
  const mult =
    benefit.cadence === "monthly"
      ? 12
      : benefit.cadence === "quarterly"
        ? 4
        : benefit.cadence === "semiannual"
          ? 2
          : 1;
  return r2(benefit.amount * mult);
}

export function computeNextRenewalDate(startDate: string | null | undefined, asOfIso: string): string | null {
  const sp = parseIsoDate(startDate);
  const ap = parseIsoDate(asOfIso);
  if (!sp || !ap) return null;
  let candidateYear = Math.max(sp.y + 1, ap.y);
  let candidate = clampIso(candidateYear, sp.m, sp.d);
  if (candidate < asOfIso) {
    candidateYear += 1;
    candidate = clampIso(candidateYear, sp.m, sp.d);
  }
  return candidate;
}

export function buildCreditPeriods(
  benefit: CreditBenefit,
  year: number,
  asOfIso: string,
  startDate?: string | null,
): {
  periods: CreditPeriodWindow[];
  cycleStartDate: string;
  cycleEndDate: string;
  needsStartDate: boolean;
} {
  const parsedStart = parseIsoDate(startDate);
  const parsedAsOf = parseIsoDate(asOfIso) ?? { y: year, m: 12, d: 31 };

  if (benefit.resetType === "member_year") {
    if (!parsedStart) {
      const cal = buildCalendarPeriods(benefit.cadence, year, null);
      return { ...cal, needsStartDate: true };
    }

    let myStartY: number;
    if (year === parsedAsOf.y) {
      if (asOfIso < startDate!) {
        myStartY = parsedStart.y;
      } else {
        const annivThisYear = clampIso(parsedAsOf.y, parsedStart.m, parsedStart.d);
        myStartY = asOfIso >= annivThisYear ? parsedAsOf.y : parsedAsOf.y - 1;
        if (myStartY < parsedStart.y) myStartY = parsedStart.y;
      }
    } else {
      if (year < parsedStart.y) {
        return {
          periods: [],
          cycleStartDate: `${year}-01-01`,
          cycleEndDate: `${year}-12-31`,
          needsStartDate: false,
        };
      }
      myStartY = year;
    }

    const cycleStart = clampIso(myStartY, parsedStart.m, parsedStart.d);
    const nextAnniv = clampIso(myStartY + 1, parsedStart.m, parsedStart.d);
    const cycleEnd = addDaysIso(nextAnniv, -1);

    const stepMonths =
      benefit.cadence === "monthly"
        ? 1
        : benefit.cadence === "quarterly"
          ? 3
          : benefit.cadence === "semiannual"
            ? 6
            : 12;
    const count = 12 / stepMonths;
    const periods: CreditPeriodWindow[] = [];

    for (let i = 0; i < count; i++) {
      const s = addMonthsClamped(myStartY, parsedStart.m, parsedStart.d, i * stepMonths);
      const next = addMonthsClamped(myStartY, parsedStart.m, parsedStart.d, (i + 1) * stepMonths);
      const pStart = fmtIso(s.y, s.m, s.d);
      const pEnd = i === count - 1 ? cycleEnd : addDaysIso(fmtIso(next.y, next.m, next.d), -1);
      const label =
        benefit.cadence === "annual"
          ? `Yr ${myStartY - parsedStart.y + 1}`
          : benefit.cadence === "semiannual"
            ? `H${i + 1}`
            : benefit.cadence === "quarterly"
              ? `Q${i + 1}`
              : MONTH_SHORT[s.m - 1];
      periods.push({
        key: `${pStart}_${pEnd}`,
        label,
        startDate: pStart,
        endDate: pEnd,
        beforeStart: false,
      });
    }

    return {
      periods,
      cycleStartDate: cycleStart,
      cycleEndDate: cycleEnd,
      needsStartDate: false,
    };
  }

  const cal = buildCalendarPeriods(benefit.cadence, year, startDate ?? null);
  return { ...cal, needsStartDate: false };
}

function buildCalendarPeriods(
  cadence: CreditCadence,
  year: number,
  startDate: string | null,
): { periods: CreditPeriodWindow[]; cycleStartDate: string; cycleEndDate: string } {
  const periods: CreditPeriodWindow[] = [];
  if (cadence === "annual") {
    const start = `${year}-01-01`;
    const end = `${year}-12-31`;
    periods.push({
      key: `${start}_${end}`,
      label: String(year),
      startDate: start,
      endDate: end,
      beforeStart: Boolean(startDate && end < startDate),
    });
  } else if (cadence === "semiannual") {
    const halves: Array<[string, string, string]> = [
      ["H1", `${year}-01-01`, `${year}-06-30`],
      ["H2", `${year}-07-01`, `${year}-12-31`],
    ];
    for (const [label, start, end] of halves) {
      periods.push({
        key: `${start}_${end}`,
        label,
        startDate: start,
        endDate: end,
        beforeStart: Boolean(startDate && end < startDate),
      });
    }
  } else if (cadence === "quarterly") {
    const quarters: Array<[string, string, string]> = [
      ["Q1", `${year}-01-01`, `${year}-03-31`],
      ["Q2", `${year}-04-01`, `${year}-06-30`],
      ["Q3", `${year}-07-01`, `${year}-09-30`],
      ["Q4", `${year}-10-01`, `${year}-12-31`],
    ];
    for (const [label, start, end] of quarters) {
      periods.push({
        key: `${start}_${end}`,
        label,
        startDate: start,
        endDate: end,
        beforeStart: Boolean(startDate && end < startDate),
      });
    }
  } else {
    for (let m = 1; m <= 12; m++) {
      const start = fmtIso(year, m, 1);
      const end = fmtIso(year, m, daysInMonth(year, m));
      periods.push({
        key: `${start}_${end}`,
        label: MONTH_SHORT[m - 1],
        startDate: start,
        endDate: end,
        beforeStart: Boolean(startDate && end < startDate),
      });
    }
  }
  return {
    periods,
    cycleStartDate: `${year}-01-01`,
    cycleEndDate: `${year}-12-31`,
  };
}

export function computeCreditCardDashboard(
  db: FinDb,
  opts: {
    year?: number;
    asOf?: string;
    now?: Date;
    includeHidden?: boolean;
    expiringDays?: number;
  } = {},
): CreditDashboardSummary {
  const nowDate = opts.now ?? new Date();
  const defaultAsOf = fmtIso(nowDate.getFullYear(), nowDate.getMonth() + 1, nowDate.getDate());
  const asOf = opts.asOf ?? defaultAsOf;
  const year = opts.year ?? (parseIsoDate(asOf)?.y ?? nowDate.getFullYear());
  const includeHidden = opts.includeHidden ?? false;
  const expiringDays = opts.expiringDays ?? 31;

  const creditGroupIds = new Set(
    db.assetGroups.filter((g) => !g.deletedAt && g.type === "credit").map((g) => g.id),
  );
  const products = resolveCreditCardCatalog(db.creditCards);
  const productById = new Map(products.map((p) => [p.id, p]));

  const creditAccounts = db.accounts
    .filter(
      (a) =>
        !a.deletedAt &&
        a.status !== "deleted" &&
        creditGroupIds.has(a.groupId) &&
        (includeHidden || a.status === "active"),
    )
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));

  // Count how many active accounts link to each product so single-instance products
  // still pick up credits logged on a different card account (e.g., Bilt Cash logged on Amex Gold).
  const productAccountCount = new Map<string, number>();
  for (const acc of creditAccounts) {
    if (acc.creditCardId && productById.has(acc.creditCardId)) {
      productAccountCount.set(acc.creditCardId, (productAccountCount.get(acc.creditCardId) ?? 0) + 1);
    }
  }

  const liveTxs = db.transactions.filter((t) => !t.deletedAt);
  const linkedTxsByBenefit = new Map<string, Transaction[]>();
  const feeTxsByAccount = new Map<string, Transaction[]>();
  const benefitTxsByAccount = new Map<string, Transaction[]>();
  let unlinkedCreditTxCount = 0;

  for (const tx of liveTxs) {
    const isCreditCat = isCashbackCreditCategory(tx.categoryId, db.categories);
    if (tx.creditBenefitId && isCreditCat) {
      let arr = linkedTxsByBenefit.get(tx.creditBenefitId);
      if (!arr) {
        arr = [];
        linkedTxsByBenefit.set(tx.creditBenefitId, arr);
      }
      arr.push(tx);
    } else if (tx.date.startsWith(`${year}-`) && isCreditCat) {
      unlinkedCreditTxCount++;
    }

    if (tx.date.startsWith(`${year}-`)) {
      if (isCardFeeCategory(tx.categoryId, db.categories)) {
        let arr = feeTxsByAccount.get(tx.accountId);
        if (!arr) {
          arr = [];
          feeTxsByAccount.set(tx.accountId, arr);
        }
        arr.push(tx);
      } else if (isCardBenefitsCategory(tx.categoryId, db.categories)) {
        let arr = benefitTxsByAccount.get(tx.accountId);
        if (!arr) {
          arr = [];
          benefitTxsByAccount.set(tx.accountId, arr);
        }
        arr.push(tx);
      }
    }
  }

  const cards: CreditCardAccountSummary[] = [];
  const unlinkedAccounts: Account[] = [];
  const expiringCredits: ExpiringCreditItem[] = [];

  for (const account of creditAccounts) {
    const product = account.creditCardId ? productById.get(account.creditCardId) : undefined;
    const activeBenefits = (product?.credits ?? []).filter((b) => b.active !== false);
    // Only cards with statement credits need to be linked and displayed in the Cards tab
    if (!product || activeBenefits.length === 0) {
      unlinkedAccounts.push(account);
      continue;
    }

    const multiInstance = (productAccountCount.get(product.id) ?? 0) > 1;
    const startDate = parseIsoDate(account.startDate) ? account.startDate! : null;
    const nextRenewalDate = computeNextRenewalDate(startDate, asOf);
    const daysUntilRenewal = nextRenewalDate ? daysBetweenIso(asOf, nextRenewalDate) : null;

    // Actual recorded annual fee for `year` from `Credit Card / fee` (negative income) or legacy expense `CC AF`
    const feeTransactions = (feeTxsByAccount.get(account.id) ?? []).sort((a, b) =>
      a.date !== b.date ? (a.date > b.date ? -1 : 1) : b.timestamp - a.timestamp,
    );
    const recordedAnnualFee = r2(
      feeTransactions.reduce((sum, tx) => {
        if (tx.type === "income" || tx.type === "adjust_in") return sum + -tx.amountMain;
        return sum + tx.amountMain;
      }, 0),
    );

    // Non-credit card benefits recorded under `Credit Card / benefits` for `year`
    const benefitTransactions = (benefitTxsByAccount.get(account.id) ?? []).sort((a, b) =>
      a.date !== b.date ? (a.date > b.date ? -1 : 1) : b.timestamp - a.timestamp,
    );
    const benefitsFace = r2(benefitTransactions.reduce((s, t) => s + t.amountMain, 0));
    const benefitsReal = r2(
      benefitTransactions.reduce(
        (s, t) =>
          s + (t.creditRealValue != null && Number.isFinite(t.creditRealValue) ? t.creditRealValue : t.amountMain),
        0,
      ),
    );

    let cardAvailable = 0;
    let cardUsedFace = 0;
    let cardUsedReal = 0;
    let cardRemainingCurrent = 0;
    const benefits: CreditBenefitSummary[] = [];

    for (const benefit of activeBenefits) {
      const benefitAsOf =
        opts.asOf ?? (benefit.expirationTimeZone ? todayIsoInTimeZone(benefit.expirationTimeZone, nowDate) : asOf);
      const tzLabel = shortTimeZoneLabel(benefit.expirationTimeZone);
      const built = buildCreditPeriods(benefit, year, benefitAsOf, startDate);
      const candidates = (linkedTxsByBenefit.get(benefit.id) ?? []).filter(
        (tx) => !multiInstance || tx.accountId === account.id,
      );

      let benAvailable = 0;
      let benUsedFace = 0;
      let benUsedReal = 0;
      let benRemainingCurrent = 0;
      let completedCount = 0;
      let activePeriodCount = 0;
      let currentPeriod: CreditPeriodProgress | null = null;

      const periods: CreditPeriodProgress[] = built.periods.map((win) => {
        const matched = candidates
          .filter((tx) =>
            tx.creditPeriodKey
              ? tx.creditPeriodKey === win.key
              : tx.date >= win.startDate && tx.date <= win.endDate,
          )
          .sort((a, b) => (a.date !== b.date ? (a.date > b.date ? -1 : 1) : b.timestamp - a.timestamp));

        const usedFace = r2(matched.reduce((s, t) => s + t.amountMain, 0));
        const usedReal = r2(
          matched.reduce(
            (s, t) => s + (t.creditRealValue != null && Number.isFinite(t.creditRealValue) ? t.creditRealValue : t.amountMain),
            0,
          ),
        );
        const remainingFace = win.beforeStart ? 0 : r2(Math.max(0, benefit.amount - usedFace));
        const status: CreditPeriodStatus = win.beforeStart
          ? "before_start"
          : remainingFace <= 0.005
            ? "used"
            : usedFace > 0
              ? "partial"
              : "unused";
        const isCurrent = !win.beforeStart && benefitAsOf >= win.startDate && benefitAsOf <= win.endDate;
        const isExpired = !win.beforeStart && benefitAsOf > win.endDate;
        const daysLeft = daysBetweenIso(benefitAsOf, win.endDate);

        const prog: CreditPeriodProgress = {
          ...win,
          targetAmount: benefit.amount,
          usedFace,
          usedReal,
          remainingFace,
          status,
          isCurrent,
          isExpired,
          daysLeft,
          transactions: matched,
        };

        if (!win.beforeStart) {
          activePeriodCount++;
          benAvailable += benefit.amount;
          benUsedFace += usedFace;
          benUsedReal += usedReal;
          if (status === "used") completedCount++;
          if (isCurrent) {
            currentPeriod = prog;
            benRemainingCurrent += remainingFace;
            if (remainingFace > 0.005) {
              expiringCredits.push({
                account,
                product,
                benefit,
                expirationTzLabel: tzLabel,
                period: prog,
                daysLeft,
                isExpiringSoon: daysLeft <= expiringDays,
              });
            }
          }
        }

        return prog;
      });

      benAvailable = r2(benAvailable);
      benUsedFace = r2(benUsedFace);
      benUsedReal = r2(benUsedReal);
      benRemainingCurrent = r2(benRemainingCurrent);

      cardAvailable += benAvailable;
      cardUsedFace += benUsedFace;
      cardUsedReal += benUsedReal;
      cardRemainingCurrent += benRemainingCurrent;

      benefits.push({
        benefit,
        expirationTzLabel: tzLabel,
        needsStartDate: built.needsStartDate,
        cycleStartDate: built.cycleStartDate,
        cycleEndDate: built.cycleEndDate,
        periods,
        currentPeriod,
        availableFace: benAvailable,
        usedFace: benUsedFace,
        usedReal: benUsedReal,
        remainingCurrentFace: benRemainingCurrent,
        completedCount,
        activePeriodCount,
      });
    }

    cardAvailable = r2(cardAvailable);
    cardUsedFace = r2(cardUsedFace);
    cardUsedReal = r2(cardUsedReal);
    cardRemainingCurrent = r2(cardRemainingCurrent);

    cards.push({
      account,
      product,
      startDate,
      nextRenewalDate,
      daysUntilRenewal,
      annualFee: recordedAnnualFee,
      stockAnnualFee: product.annualFee,
      feeTransactions,
      availableFace: cardAvailable,
      usedFace: cardUsedFace,
      usedReal: r2(cardUsedReal + benefitsReal),
      benefitsFace,
      benefitsReal,
      benefitTransactions,
      remainingCurrentFace: cardRemainingCurrent,
      netFeeFace: r2(recordedAnnualFee - (cardUsedFace + benefitsFace)),
      netFeeReal: r2(recordedAnnualFee - (cardUsedReal + benefitsReal)),
      benefits,
    });
  }

  expiringCredits.sort((a, b) => a.daysLeft - b.daysLeft || b.period.remainingFace - a.period.remainingFace);

  const totalAnnualFees = r2(cards.reduce((s, c) => s + c.annualFee, 0));
  const totalAvailableFace = r2(cards.reduce((s, c) => s + c.availableFace, 0));
  const totalUsedFace = r2(cards.reduce((s, c) => s + c.usedFace, 0));
  const totalUsedReal = r2(cards.reduce((s, c) => s + c.usedReal, 0));
  const totalRemainingCurrentFace = r2(cards.reduce((s, c) => s + c.remainingCurrentFace, 0));

  return {
    year,
    asOf,
    totalAnnualFees,
    totalAvailableFace,
    totalUsedFace,
    totalUsedReal,
    totalRemainingCurrentFace,
    netFeeFace: r2(totalAnnualFees - totalUsedFace),
    netFeeReal: r2(totalAnnualFees - totalUsedReal),
    cards,
    unlinkedAccounts,
    expiringCredits,
    unlinkedCreditTxCount,
  };
}
