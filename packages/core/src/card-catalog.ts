import type { CreditCardProduct } from "./model";

const BUILTIN_TS = 0;

const TZ_ET = "America/New_York";
const TZ_MT = "America/Denver";
const TZ_PT = "America/Los_Angeles";

/**
 * Built-in catalog of credit cards that offer trackable statement credits.
 * Only cards with credits need to be linked and displayed in the Cards tracker.
 * Any card can still be customized (stored as an override in `db.creditCards`) or
 * extended with custom card products.
 */
export const BUILTIN_CREDIT_CARDS: readonly CreditCardProduct[] = [
  {
    id: "cc_bilt_palladium",
    name: "Bilt Palladium",
    issuer: "Cardless",
    annualFee: 495,
    order: 0,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_bilt_palladium_hotel",
        name: "Travel Portal Hotel Credit",
        amount: 200,
        cadence: "semiannual",
        resetType: "calendar",
        expirationTimeZone: TZ_PT,
        notes: "min 2-night stay ($200 x2/yr, 11:59 PM PT cutoff)",
        active: true,
      },
      {
        id: "ben_bilt_palladium_cash",
        name: "Annual Bilt Cash",
        amount: 200,
        cadence: "annual",
        resetType: "member_year",
        expirationTimeZone: TZ_PT,
        notes: "Annual $200 Bilt Cash (card anniversary / 12-month expiry, PT)",
        active: true,
      },
    ],
  },
  {
    id: "cc_amex_gold",
    name: "Amex Gold",
    issuer: "Amex",
    annualFee: 325,
    order: 1,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_amex_gold_resy",
        name: "Resy Credit",
        amount: 50,
        cadence: "semiannual",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        notes: "$50 per half-year at US Resy restaurants (11:59 PM MT)",
        active: true,
      },
      {
        id: "ben_amex_gold_dining",
        name: "Selected Dining Credit",
        amount: 10,
        cadence: "monthly",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        notes: "Grubhub, Cheesecake Factory, Goldbelly, Wine.com, Five Guys (11:59 PM MT)",
        active: true,
      },
      {
        id: "ben_amex_gold_uber",
        name: "Uber Cash",
        amount: 10,
        cadence: "monthly",
        resetType: "calendar",
        expirationTimeZone: TZ_ET,
        notes: "Uber & Uber Eats (use before evening of last day; Uber refreshes early by ET/UTC)",
        active: true,
      },
      {
        id: "ben_amex_gold_dunkin",
        name: "Dunkin' Credit",
        amount: 7,
        cadence: "monthly",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        notes: "$7/mo at Dunkin' (11:59 PM MT)",
        active: true,
      },
    ],
  },
  {
    id: "cc_amex_platinum",
    name: "Amex Platinum",
    issuer: "Amex",
    annualFee: 695,
    order: 2,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_amex_plat_airline",
        name: "Airline Fee Credit",
        amount: 200,
        cadence: "annual",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        notes: "Incidental fees on selected airline (11:59 PM MT)",
        active: true,
      },
      {
        id: "ben_amex_plat_hotel",
        name: "FHR / Hotel Collection Credit",
        amount: 200,
        cadence: "annual",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        notes: "Prepaid Fine Hotels + Resorts or The Hotel Collection (11:59 PM MT)",
        active: true,
      },
      {
        id: "ben_amex_plat_digital",
        name: "Digital Entertainment Credit",
        amount: 20,
        cadence: "monthly",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        notes: "Disney+, Hulu, ESPN+, NYT, Peacock, WSJ (11:59 PM MT)",
        active: true,
      },
      {
        id: "ben_amex_plat_uber",
        name: "Uber Cash",
        amount: 15,
        cadence: "monthly",
        resetType: "calendar",
        expirationTimeZone: TZ_ET,
        notes: "$15/mo + $20 Dec bonus (use before evening of last day; Uber refreshes early by ET/UTC)",
        active: true,
      },
      {
        id: "ben_amex_plat_saks",
        name: "Saks Fifth Avenue Credit",
        amount: 50,
        cadence: "semiannual",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        notes: "$50 Jan-Jun & $50 Jul-Dec (11:59 PM MT)",
        active: true,
      },
      {
        id: "ben_amex_plat_clear",
        name: "CLEAR Plus Credit",
        amount: 199,
        cadence: "annual",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        active: true,
      },
    ],
  },
  {
    id: "cc_amex_delta_gold",
    name: "Amex Delta SkyMiles Gold",
    issuer: "Amex",
    annualFee: 150,
    order: 3,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_amex_delta_gold_hotel",
        name: "Delta Stays Hotel Credit",
        amount: 100,
        cadence: "annual",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        notes: "Prepaid hotel stays on delta.com (11:59 PM MT)",
        active: true,
      },
    ],
  },
  {
    id: "cc_amex_delta_plat",
    name: "Amex Delta SkyMiles Platinum",
    issuer: "Amex",
    annualFee: 350,
    order: 4,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_amex_delta_plat_stays",
        name: "Delta Stays Credit",
        amount: 150,
        cadence: "annual",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        active: true,
      },
      {
        id: "ben_amex_delta_plat_resy",
        name: "Resy Credit",
        amount: 10,
        cadence: "monthly",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        active: true,
      },
      {
        id: "ben_amex_delta_plat_rideshare",
        name: "Rideshare Credit",
        amount: 10,
        cadence: "monthly",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        active: true,
      },
    ],
  },
  {
    id: "cc_amex_green",
    name: "Amex Green",
    issuer: "Amex",
    annualFee: 150,
    order: 5,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_amex_green_clear",
        name: "CLEAR Plus Credit",
        amount: 199,
        cadence: "annual",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        active: true,
      },
    ],
  },
  {
    id: "cc_amex_hilton_aspire",
    name: "Amex Hilton Honors Aspire",
    issuer: "Amex",
    annualFee: 550,
    order: 6,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_aspire_resort",
        name: "Hilton Resort Credit",
        amount: 200,
        cadence: "semiannual",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        active: true,
      },
      {
        id: "ben_aspire_flight",
        name: "Flight Credit",
        amount: 50,
        cadence: "quarterly",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        active: true,
      },
      {
        id: "ben_aspire_clear",
        name: "CLEAR Plus Credit",
        amount: 199,
        cadence: "annual",
        resetType: "calendar",
        expirationTimeZone: TZ_MT,
        active: true,
      },
    ],
  },
  {
    id: "cc_chase_csp",
    name: "Chase Sapphire Preferred",
    issuer: "Chase",
    annualFee: 95,
    order: 7,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_chase_csp_hotel",
        name: "Chase Travel Hotel Credit",
        amount: 100,
        cadence: "annual",
        resetType: "member_year",
        expirationTimeZone: TZ_ET,
        notes: "Chase Travel hotel stay (member year, ET)",
        active: true,
      },
    ],
  },
  {
    id: "cc_chase_csr",
    name: "Chase Sapphire Reserve",
    issuer: "Chase",
    annualFee: 550,
    order: 8,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_chase_csr_travel",
        name: "Annual Travel Credit",
        amount: 300,
        cadence: "annual",
        resetType: "member_year",
        expirationTimeZone: TZ_ET,
        notes: "Automatic on travel purchases (member year, ET)",
        active: true,
      },
    ],
  },
  {
    id: "cc_capone_vx",
    name: "Capital One Venture X",
    issuer: "Capital One",
    annualFee: 395,
    order: 9,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_capone_vx_travel",
        name: "Capital One Travel Credit",
        amount: 300,
        cadence: "annual",
        resetType: "member_year",
        expirationTimeZone: TZ_ET,
        notes: "Bookings via Capital One Travel (member year, ET)",
        active: true,
      },
    ],
  },
  {
    id: "cc_citi_strata_elite",
    name: "Citi Strata Elite",
    issuer: "Citi",
    annualFee: 595,
    order: 10,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_citi_elite_hotel",
        name: "Annual Hotel Credit",
        amount: 300,
        cadence: "annual",
        resetType: "calendar",
        expirationTimeZone: TZ_ET,
        notes: "Citi Travel 2+ night stay (ET)",
        active: true,
      },
      {
        id: "ben_citi_elite_splurge",
        name: "Splurge Credit",
        amount: 200,
        cadence: "annual",
        resetType: "calendar",
        expirationTimeZone: TZ_ET,
        active: true,
      },
      {
        id: "ben_citi_elite_blacklane",
        name: "Blacklane Credit",
        amount: 100,
        cadence: "semiannual",
        resetType: "calendar",
        expirationTimeZone: TZ_ET,
        active: true,
      },
    ],
  },
  {
    id: "cc_citi_strata_premier",
    name: "Citi Strata Premier",
    issuer: "Citi",
    annualFee: 95,
    order: 11,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_citi_premier_hotel",
        name: "Annual Hotel Savings",
        amount: 100,
        cadence: "annual",
        resetType: "calendar",
        expirationTimeZone: TZ_ET,
        notes: "$100 off single $500+ hotel stay via Citi Travel (ET)",
        active: true,
      },
    ],
  },
  {
    id: "cc_wf_autograph_journey",
    name: "Wells Fargo Autograph Journey",
    issuer: "Wells Fargo",
    annualFee: 95,
    order: 12,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_wf_journey_airline",
        name: "Annual Airline Credit",
        amount: 50,
        cadence: "annual",
        resetType: "member_year",
        expirationTimeZone: TZ_ET,
        notes: "$50+ direct airline purchase (ET)",
        active: true,
      },
    ],
  },
];

const BUILTIN_BY_ID = new Map(BUILTIN_CREDIT_CARDS.map((c) => [c.id, c]));

export function isBuiltInCreditCardId(id: string): boolean {
  return BUILTIN_BY_ID.has(id);
}

export function getBuiltInCreditCard(id: string): CreditCardProduct | undefined {
  return BUILTIN_BY_ID.get(id);
}

/**
 * Merge built-in credit card definitions with user overrides & custom cards from `db.creditCards`.
 * - Built-in cards are always present unless explicitly soft-deleted in `db.creditCards`.
 * - User entries sharing a built-in `id` override the built-in definition.
 * - Custom user cards are appended cleanly.
 */
export function resolveCreditCardCatalog(
  userCards?: CreditCardProduct[] | null,
): CreditCardProduct[] {
  const byId = new Map<string, CreditCardProduct>();
  for (const c of BUILTIN_CREDIT_CARDS) {
    byId.set(c.id, c);
  }
  for (const c of userCards ?? []) {
    if (c.deletedAt) {
      byId.delete(c.id);
    } else {
      byId.set(c.id, c);
    }
  }
  return [...byId.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}
