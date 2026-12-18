import type { CreditCardProduct } from "./model";

const BUILTIN_TS = 0;

/**
 * Built-in catalog of popular credit cards and their statement credit mechanisms.
 * Users only need to link their credit card accounts to an underlying card here;
 * any card can still be customized (stored as an override in `db.creditCards`) or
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
        notes: "min 2-night stay ($200 x2/yr)",
        active: true,
      },
      {
        id: "ben_bilt_palladium_cash",
        name: "Annual Bilt Cash",
        amount: 200,
        cadence: "annual",
        resetType: "member_year",
        notes: "Annual $200 Bilt Cash (card anniversary / 12-month expiry)",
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
        notes: "$50 per half-year at US Resy restaurants",
        active: true,
      },
      {
        id: "ben_amex_gold_dining",
        name: "Selected Dining Credit",
        amount: 10,
        cadence: "monthly",
        resetType: "calendar",
        notes: "Grubhub, Cheesecake Factory, Goldbelly, Wine.com, Five Guys",
        active: true,
      },
      {
        id: "ben_amex_gold_uber",
        name: "Uber Cash",
        amount: 10,
        cadence: "monthly",
        resetType: "calendar",
        notes: "Uber & Uber Eats",
        active: true,
      },
      {
        id: "ben_amex_gold_dunkin",
        name: "Dunkin' Credit",
        amount: 7,
        cadence: "monthly",
        resetType: "calendar",
        notes: "$7/mo at Dunkin'",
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
        notes: "Incidental fees on selected airline",
        active: true,
      },
      {
        id: "ben_amex_plat_hotel",
        name: "FHR / Hotel Collection Credit",
        amount: 200,
        cadence: "annual",
        resetType: "calendar",
        notes: "Prepaid Fine Hotels + Resorts or The Hotel Collection",
        active: true,
      },
      {
        id: "ben_amex_plat_digital",
        name: "Digital Entertainment Credit",
        amount: 20,
        cadence: "monthly",
        resetType: "calendar",
        notes: "Disney+, Hulu, ESPN+, NYT, Peacock, WSJ",
        active: true,
      },
      {
        id: "ben_amex_plat_uber",
        name: "Uber Cash",
        amount: 15,
        cadence: "monthly",
        resetType: "calendar",
        notes: "$15/mo (+ $20 bonus in Dec)",
        active: true,
      },
      {
        id: "ben_amex_plat_saks",
        name: "Saks Fifth Avenue Credit",
        amount: 50,
        cadence: "semiannual",
        resetType: "calendar",
        notes: "$50 Jan-Jun & $50 Jul-Dec",
        active: true,
      },
      {
        id: "ben_amex_plat_clear",
        name: "CLEAR Plus Credit",
        amount: 199,
        cadence: "annual",
        resetType: "calendar",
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
        notes: "Prepaid hotel stays on delta.com",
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
        active: true,
      },
      {
        id: "ben_amex_delta_plat_resy",
        name: "Resy Credit",
        amount: 10,
        cadence: "monthly",
        resetType: "calendar",
        active: true,
      },
      {
        id: "ben_amex_delta_plat_rideshare",
        name: "Rideshare Credit",
        amount: 10,
        cadence: "monthly",
        resetType: "calendar",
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
        active: true,
      },
    ],
  },
  {
    id: "cc_amex_bcp",
    name: "Amex Blue Cash Preferred",
    issuer: "Amex",
    annualFee: 95,
    order: 6,
    updatedAt: BUILTIN_TS,
    credits: [],
  },
  {
    id: "cc_amex_hilton_aspire",
    name: "Amex Hilton Honors Aspire",
    issuer: "Amex",
    annualFee: 550,
    order: 7,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_aspire_resort",
        name: "Hilton Resort Credit",
        amount: 200,
        cadence: "semiannual",
        resetType: "calendar",
        active: true,
      },
      {
        id: "ben_aspire_flight",
        name: "Flight Credit",
        amount: 50,
        cadence: "quarterly",
        resetType: "calendar",
        active: true,
      },
      {
        id: "ben_aspire_clear",
        name: "CLEAR Plus Credit",
        amount: 199,
        cadence: "annual",
        resetType: "calendar",
        active: true,
      },
    ],
  },
  {
    id: "cc_chase_csp",
    name: "Chase Sapphire Preferred",
    issuer: "Chase",
    annualFee: 95,
    order: 8,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_chase_csp_hotel",
        name: "Chase Travel Hotel Credit",
        amount: 100,
        cadence: "annual",
        resetType: "member_year",
        notes: "Chase Travel hotel stay (member year)",
        active: true,
      },
    ],
  },
  {
    id: "cc_chase_csr",
    name: "Chase Sapphire Reserve",
    issuer: "Chase",
    annualFee: 550,
    order: 9,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_chase_csr_travel",
        name: "Annual Travel Credit",
        amount: 300,
        cadence: "annual",
        resetType: "member_year",
        notes: "Automatic on travel purchases (member year)",
        active: true,
      },
    ],
  },
  {
    id: "cc_capone_vx",
    name: "Capital One Venture X",
    issuer: "Capital One",
    annualFee: 395,
    order: 10,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_capone_vx_travel",
        name: "Capital One Travel Credit",
        amount: 300,
        cadence: "annual",
        resetType: "member_year",
        notes: "Bookings via Capital One Travel (member year)",
        active: true,
      },
    ],
  },
  {
    id: "cc_citi_strata_elite",
    name: "Citi Strata Elite",
    issuer: "Citi",
    annualFee: 595,
    order: 11,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_citi_elite_hotel",
        name: "Annual Hotel Credit",
        amount: 300,
        cadence: "annual",
        resetType: "calendar",
        notes: "Citi Travel 2+ night stay",
        active: true,
      },
      {
        id: "ben_citi_elite_splurge",
        name: "Splurge Credit",
        amount: 200,
        cadence: "annual",
        resetType: "calendar",
        active: true,
      },
      {
        id: "ben_citi_elite_blacklane",
        name: "Blacklane Credit",
        amount: 100,
        cadence: "semiannual",
        resetType: "calendar",
        active: true,
      },
    ],
  },
  {
    id: "cc_citi_strata_premier",
    name: "Citi Strata Premier",
    issuer: "Citi",
    annualFee: 95,
    order: 12,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_citi_premier_hotel",
        name: "Annual Hotel Savings",
        amount: 100,
        cadence: "annual",
        resetType: "calendar",
        notes: "$100 off single $500+ hotel stay via Citi Travel",
        active: true,
      },
    ],
  },
  {
    id: "cc_bofa_atmos_ascent",
    name: "BofA Atmos Rewards Ascent",
    issuer: "BofA",
    annualFee: 95,
    order: 13,
    updatedAt: BUILTIN_TS,
    credits: [],
  },
  {
    id: "cc_bofa_atmos_summit",
    name: "BofA Atmos Rewards Summit",
    issuer: "BofA",
    annualFee: 395,
    order: 14,
    updatedAt: BUILTIN_TS,
    credits: [],
  },
  {
    id: "cc_wf_autograph_journey",
    name: "Wells Fargo Autograph Journey",
    issuer: "Wells Fargo",
    annualFee: 95,
    order: 15,
    updatedAt: BUILTIN_TS,
    credits: [
      {
        id: "ben_wf_journey_airline",
        name: "Annual Airline Credit",
        amount: 50,
        cadence: "annual",
        resetType: "member_year",
        notes: "$50+ direct airline purchase",
        active: true,
      },
    ],
  },
  {
    id: "cc_robinhood_gold",
    name: "Robinhood Gold Card",
    issuer: "Robinhood",
    annualFee: 50,
    order: 16,
    updatedAt: BUILTIN_TS,
    notes: "Requires Robinhood Gold membership ($50/yr)",
    credits: [],
  },
  {
    id: "cc_amex_bbp",
    name: "Amex Blue Business Plus",
    issuer: "Amex",
    annualFee: 0,
    order: 17,
    updatedAt: BUILTIN_TS,
    credits: [],
  },
  {
    id: "cc_chase_cff",
    name: "Chase Freedom Flex",
    issuer: "Chase",
    annualFee: 0,
    order: 18,
    updatedAt: BUILTIN_TS,
    credits: [],
  },
  {
    id: "cc_bofa_ccr",
    name: "BofA Customized Cash Rewards",
    issuer: "BofA",
    annualFee: 0,
    order: 19,
    updatedAt: BUILTIN_TS,
    credits: [],
  },
  {
    id: "cc_usbank_amazon_biz",
    name: "US Bank Amazon Business",
    issuer: "US Bank",
    annualFee: 0,
    order: 20,
    updatedAt: BUILTIN_TS,
    credits: [],
  },
  {
    id: "cc_usbank_biz_triple",
    name: "US Bank Business Triple Cash",
    issuer: "US Bank",
    annualFee: 0,
    order: 21,
    updatedAt: BUILTIN_TS,
    credits: [],
  },
  {
    id: "cc_booking_imprint",
    name: "Booking.com Genius Visa",
    issuer: "Imprint",
    annualFee: 0,
    order: 22,
    updatedAt: BUILTIN_TS,
    credits: [],
  },
  {
    id: "cc_c1_quicksilver",
    name: "Capital One Quicksilver",
    issuer: "Capital One",
    annualFee: 0,
    order: 23,
    updatedAt: BUILTIN_TS,
    credits: [],
  },
  {
    id: "cc_discover_it",
    name: "Discover it Cash Back",
    issuer: "Discover",
    annualFee: 0,
    order: 24,
    updatedAt: BUILTIN_TS,
    credits: [],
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
