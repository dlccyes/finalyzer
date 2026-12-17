import usTaxConfig from "./tax-rates/US.json";
import twTaxConfig from "./tax-rates/TW.json";
import type { FinDb } from "./model";
import { addDaysIso, buildAccountingDataset, buildNetWorthSeries, resolvePrimaryOwner } from "./analytics";

export const US_PRE_TAX_401K_LIMIT = 24_500;

export interface TaxBracket {
  min: number;
  max: number | null;
  rate: number;
}

export interface FilingSection {
  standard_deduction?: number;
  brackets?: TaxBracket[];
}

export interface TaxConfig {
  federal?: Record<string, FilingSection> | FilingSection;
  states?: Record<string, Record<string, FilingSection> | FilingSection>;
  payroll_taxes?: {
    social_security?: { rate?: number; wage_base?: number };
    medicare?: { rate?: number; additional_rate?: number; additional_threshold?: number; additional_threshold_married?: number };
    labor_insurance?: { rate?: number };
    health_insurance?: { rate?: number; annual_cap?: number; annual_cap_married?: number };
  };
}

export const TAX_CONFIGS: Record<"US" | "TW", TaxConfig> = {
  US: usTaxConfig as TaxConfig,
  TW: twTaxConfig as TaxConfig,
};

export interface FirePhase {
  startAge: number;
  endAge: number;
  amount: number;
}

export interface FireInputs {
  currentAge: number;
  endAge: number;
  currentNetWorth: number;
  annualReturn: number;
  inflationRate: number;
  retirementSpending: number;
  withdrawalRate: number;
  preTax401k: number;
  employerMatch: number;
  country: "US" | "TW";
  state: string;
  filingStatus: "single" | "married";
  yearlyIncome: FirePhase[];
  yearlySpending: FirePhase[];
  stopAtFire: boolean;
}

export interface FireProjection {
  years: number[];
  nominalNetWorth: number[];
  realNetWorth: number[];
  yearlyPreTaxIncome: number[];
  yearlyAfterTaxIncome: number[];
  yearlySpending: number[];
  yearlyTaxRates: number[];
  yearlySavings: number[];
  yearlyRealInterest: number[];
  fireAge: number | null;
  requiredSavings: number;
  realReturnRate: number;
  error?: string;
}

export function bracketTax(income: number, brackets: TaxBracket[]): number {
  let tax = 0;
  for (const { min, max, rate } of brackets) {
    if (income <= min) continue;
    tax += (max === null ? income - min : Math.min(income - min, max - min)) * rate;
  }
  return tax;
}

function byFiling(
  section: Record<string, FilingSection> | FilingSection | undefined,
  filingStatus: string,
): FilingSection {
  if (!section) return {};
  if (filingStatus in section) {
    return (section as Record<string, FilingSection>)[filingStatus] || {};
  }
  return section as FilingSection;
}

export function incomeTax(
  income: number,
  state: string,
  preTax401k: number,
  employerMatch: number,
  country: "US" | "TW",
  filingStatus: "single" | "married",
  config: TaxConfig = TAX_CONFIGS[country],
) {
  if (income <= 0) {
    return {
      available: 0,
      effectiveRate: 0,
      breakdown: {
        federalTax: 0,
        stateTax: 0,
        socialSecurity: 0,
        medicare: 0,
        additionalMedicare: 0,
        totalTax: 0,
        afterTaxIncome: 0,
        employerMatch: 0,
      },
    };
  }
  const federal = byFiling(config.federal, filingStatus);
  const payroll = config.payroll_taxes || {};
  const stateConfig =
    country === "US"
      ? byFiling((config.states || {})[state], filingStatus)
      : { standard_deduction: 0, brackets: [] };

  const matchAmount = preTax401k * employerMatch;
  const federalTaxable = Math.max(0, income - preTax401k - (federal.standard_deduction || 0));
  const stateTaxable = Math.max(0, income - preTax401k - (stateConfig.standard_deduction || 0));
  const federalTax = bracketTax(federalTaxable, federal.brackets || []);
  const stateTax = bracketTax(stateTaxable, stateConfig.brackets || []);

  let socialSecurity = 0;
  let medicare = 0;
  let additionalMedicare = 0;

  if (country === "US") {
    const ss = payroll.social_security || {};
    const med = payroll.medicare || {};
    const threshold =
      filingStatus === "married"
        ? (med.additional_threshold_married ?? med.additional_threshold ?? 0)
        : (med.additional_threshold ?? 0);
    socialSecurity = Math.min(income * (ss.rate || 0), (ss.wage_base || 0) * (ss.rate || 0));
    medicare = income * (med.rate || 0);
    additionalMedicare = Math.max(0, income - threshold) * (med.additional_rate || 0);
  } else if (country === "TW") {
    const labor = payroll.labor_insurance || {};
    const health = payroll.health_insurance || {};
    socialSecurity = income * (labor.rate || 0);
    const cap =
      filingStatus === "married"
        ? (health.annual_cap_married ?? (health.annual_cap || 0) * 2)
        : (health.annual_cap || 0);
    medicare = income * (health.rate || 0);
    if (cap > 0) medicare = Math.min(medicare, cap);
  }

  const totalTax = federalTax + stateTax + socialSecurity + medicare + additionalMedicare;
  const afterTax = income - totalTax;
  return {
    available: afterTax + matchAmount,
    effectiveRate: (totalTax / income) * 100,
    breakdown: {
      federalTax,
      stateTax,
      socialSecurity,
      medicare,
      additionalMedicare,
      totalTax,
      afterTaxIncome: afterTax,
      employerMatch: matchAmount,
    },
  };
}

export function validateFireInputs(d: FireInputs): void {
  const num = (name: string, v: number, min?: number) => {
    if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${name} must be a number`);
    if (min !== undefined && v < min) throw new Error(`${name} must be >= ${min}`);
  };
  if (!Number.isInteger(d.currentAge) || d.currentAge < 0) {
    throw new Error("Current age must be a whole number >= 0");
  }
  if (!Number.isInteger(d.endAge) || d.endAge < d.currentAge) {
    throw new Error(`End age must be a whole number >= ${d.currentAge}`);
  }
  num("Net worth", d.currentNetWorth, 0);
  num("Annual return", d.annualReturn);
  num("Inflation", d.inflationRate);
  num("Retirement spending", d.retirementSpending, 0);
  num("Withdrawal rate", d.withdrawalRate);
  num("Pre-tax 401(k)", d.preTax401k, 0);
  num("Employer match", d.employerMatch, 0);
  if (!(d.withdrawalRate > 0)) throw new Error("Withdrawal rate must be > 0");
  if (d.country === "US" && d.preTax401k > US_PRE_TAX_401K_LIMIT) {
    throw new Error(`Pre-tax 401(k) must be <= ${US_PRE_TAX_401K_LIMIT.toLocaleString()}`);
  }
}

export function projectFire(
  d: FireInputs,
  config: TaxConfig = TAX_CONFIGS[d.country],
): FireProjection {
  const {
    currentAge,
    endAge,
    currentNetWorth,
    retirementSpending,
    preTax401k,
    country,
    state,
    filingStatus,
    stopAtFire,
  } = d;
  const annualReturn = d.annualReturn / 100;
  const inflation = d.inflationRate / 100;
  const withdrawal = d.withdrawalRate / 100;
  const match = d.employerMatch / 100;
  const realReturn = (1 + annualReturn) / (1 + inflation) - 1;
  const requiredSavings = retirementSpending / withdrawal;

  const ages: number[] = [];
  for (let a = currentAge; a <= endAge; a++) ages.push(a);

  const incomePhases = d.yearlyIncome || [];
  const spendingPhases = d.yearlySpending || [];
  const sumPhases = (phases: FirePhase[], age: number) =>
    phases
      .filter((p) => p.startAge <= age && age <= p.endAge)
      .reduce((s, p) => s + p.amount, 0);

  const run = (fireAge: number | null) => {
    const out = {
      realNetWorth: [] as number[],
      preTaxIncome: [] as number[],
      afterTaxIncome: [] as number[],
      spending: [] as number[],
      taxRate: [] as number[],
      savings: [] as number[],
      interest: [] as number[],
    };
    let balance = currentNetWorth;
    for (const age of ages) {
      const stopped = stopAtFire && fireAge !== null && age >= fireAge;
      const gross = stopped ? 0 : sumPhases(incomePhases, age);
      const spend = stopped ? retirementSpending : sumPhases(spendingPhases, age);
      const { available, effectiveRate } = incomeTax(
        gross,
        state,
        preTax401k,
        match,
        country,
        filingStatus,
        config,
      );
      const interest = balance * realReturn;
      const savings = available - spend;
      balance = balance + savings + interest;
      out.realNetWorth.push(balance);
      out.preTaxIncome.push(gross);
      out.afterTaxIncome.push(available);
      out.spending.push(spend);
      out.taxRate.push(effectiveRate);
      out.savings.push(savings);
      out.interest.push(interest);
    }
    return out;
  };

  let fireAge: number | null = null;
  const first = run(null);
  for (let i = 0; i < ages.length; i++) {
    if (first.realNetWorth[i] >= requiredSavings) {
      fireAge = ages[i];
      break;
    }
  }
  const final = stopAtFire && fireAge !== null ? run(fireAge) : first;

  const result: FireProjection = {
    years: ages,
    nominalNetWorth: final.realNetWorth.map((real, i) => real * (1 + inflation) ** i),
    realNetWorth: final.realNetWorth,
    yearlyPreTaxIncome: final.preTaxIncome,
    yearlyAfterTaxIncome: final.afterTaxIncome,
    yearlySpending: final.spending,
    yearlyTaxRates: final.taxRate,
    yearlySavings: final.savings,
    yearlyRealInterest: final.interest,
    fireAge,
    requiredSavings,
    realReturnRate: realReturn,
  };

  if (!(withdrawal <= realReturn)) {
    result.error = `FIRE is not possible: Withdrawal rate (${(withdrawal * 100).toFixed(1)}%) exceeds real return rate (${(realReturn * 100).toFixed(1)}%)`;
    result.fireAge = null;
  }

  return result;
}

export function ageOn(birthday: string, today = new Date()): number {
  const [y, m, d] = birthday.split("-").map(Number);
  if (!y || !m || !d) return 30;
  const month = today.getMonth() + 1;
  return today.getFullYear() - y - (month < m || (month === m && today.getDate() < d) ? 1 : 0);
}

export interface LiveFirePrefill {
  netWorth: { value: number; asOf: string } | null;
  spending: { value: number; from: string; to: string } | null;
}

export function currentInfoFromDb(db: FinDb, currencyIso: string = "USD"): LiveFirePrefill {
  const nw = buildNetWorthSeries(db);
  const primaryOwnerId = resolvePrimaryOwner(db).id;
  const targetCur = currencyIso.toUpperCase();
  const netWorth =
    nw && nw.months.length > 0
      ? {
          value:
            Math.round(
              nw.accounts
                .filter(
                  (a) =>
                    a.ownerId === primaryOwnerId &&
                    (targetCur === "ALL" || a.currencyIso === targetCur),
                )
                .reduce((s, a) => s + (a.values[a.values.length - 1] || 0), 0) * 100,
            ) / 100,
          asOf: nw.months[nw.months.length - 1].d,
        }
      : null;

  const acct = buildAccountingDataset(db, { includeTms: false, applySmoothing: false });
  let spending: { value: number; from: string; to: string } | null = null;
  if (acct.personalRows.length > 0) {
    const to = acct.dataThrough;
    const from = addDaysIso(to, -364);
    const value = acct.personalRows
      .filter((r) => r.kind === "e" && r.date >= from && r.date <= to)
      .reduce((s, r) => s + r.amount, 0);
    spending = { value: Math.round(value * 100) / 100, from, to };
  }

  return { netWorth, spending };
}

export const US_STATE_CODES = Object.keys(TAX_CONFIGS.US.states || {}).sort();
