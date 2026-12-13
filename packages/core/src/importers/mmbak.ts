import type {
  Account,
  AccountStatus,
  AssetGroup,
  AssetGroupType,
  Category,
  Currency,
  Transaction,
  TxType,
} from "../model";

/** Minimal query interface matching sql.js Database.exec(sql) */
export interface SqlQueryResult {
  columns: string[];
  values: unknown[][];
}

export interface SqlDatabaseLike {
  exec(sql: string): SqlQueryResult[];
}

function queryRows(db: SqlDatabaseLike, sql: string): Record<string, unknown>[] {
  try {
    const res = db.exec(sql);
    if (!res.length) return [];
    const { columns, values } = res[0];
    return values.map((row) => {
      const obj: Record<string, unknown> = {};
      columns.forEach((col, idx) => {
        obj[col] = row[idx];
      });
      return obj;
    });
  } catch {
    return [];
  }
}

function mapAssetGroupType(mmType: unknown, name: string): AssetGroupType {
  const n = Number(mmType);
  if (n === 11) return "cash";
  if (n === 2) return "credit";
  if (n === 3) return "debit";
  if (n === 1 || n === 4) return "bank";
  if (n === 8) return "investment";
  if (n === 5 || n === 9) return "loan";
  const lower = name.toLowerCase();
  if (lower.includes("cash") || lower.includes("現金")) return "cash";
  if (lower.includes("debit")) return "debit";
  if (lower.includes("credit") || lower.includes("card")) return "credit";
  if (lower.includes("checking") || lower.includes("saving") || lower.includes("bank")) return "bank";
  if (lower.includes("invest") || lower.includes("broker") || lower.includes("投資")) return "investment";
  if (lower.includes("loan") || lower.includes("貸款")) return "loan";
  return "other";
}

function mapAccountStatus(zdata: unknown): AccountStatus {
  const s = String(zdata ?? "0");
  if (s === "1") return "deleted";
  if (s === "3") return "hidden";
  return "active";
}

function mapTxType(doType: unknown): TxType | null {
  const s = String(doType ?? "");
  if (s === "0") return "income";
  if (s === "1") return "expense";
  if (s === "3") return "transfer";
  // 4 = transfer_in mirror leg (skipped because 3 already represents the transfer)
  if (s === "7") return "adjust_in";
  if (s === "8") return "adjust_out";
  return null;
}

export interface MmbakImportResult {
  currencies: Currency[];
  assetGroups: AssetGroup[];
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  mainCurrencyIso: string;
  stats: {
    currencies: number;
    assetGroups: number;
    accounts: number;
    categories: number;
    transactions: number;
  };
}

/**
 * Parse a Realbyte Money Manager `.mmbak` SQLite database into Finalyzer records.
 * Preserves native Money Manager `uid`s so re-imports merge cleanly and TrackMyStats
 * `mmAccountId` links resolve seamlessly.
 */
export function parseMmbakDatabase(sqlDb: SqlDatabaseLike, now = Date.now()): MmbakImportResult {
  // 1. Currencies
  const rawCurrencies = queryRows(
    sqlDb,
    `SELECT uid, ISO, NAME, SYMBOL, RATE, IS_MAIN_CURRENCY, ORDER_SEQ, coalesce(IS_DEL, 0) AS IS_DEL
     FROM CURRENCY ORDER BY ORDER_SEQ`,
  );
  const currencies: Currency[] = [];
  const curIsoById = new Map<string, string>();
  let mainCurrencyIso = "USD";

  rawCurrencies.forEach((r, idx) => {
    const id = String(r.uid ?? `cur_${idx}`);
    const iso = String(r.ISO ?? "USD").trim() || "USD";
    const isMain = Number(r.IS_MAIN_CURRENCY ?? 0) === 1;
    if (isMain) mainCurrencyIso = iso;
    curIsoById.set(id, iso);
    const isDel = Number(r.IS_DEL ?? 0) !== 0;
    currencies.push({
      id,
      iso,
      name: String(r.NAME ?? iso),
      symbol: String(r.SYMBOL ?? "$"),
      rateToMain: Number(r.RATE ?? 1) || 1,
      isMain,
      order: Number(r.ORDER_SEQ ?? idx),
      updatedAt: now,
      deletedAt: isDel ? now : null,
    });
  });

  // 2. Asset Groups
  const rawGroups = queryRows(
    sqlDb,
    `SELECT uid, ACC_GROUP_NAME, TYPE, ORDERSEQ, coalesce(IS_DEL, 0) AS IS_DEL
     FROM ASSETGROUP ORDER BY ORDERSEQ`,
  );
  const assetGroups: AssetGroup[] = rawGroups.map((r, idx) => {
    const isDel = Number(r.IS_DEL ?? 0) !== 0;
    const name = String(r.ACC_GROUP_NAME ?? "Other");
    return {
      id: String(r.uid ?? `grp_${idx}`),
      name,
      type: mapAssetGroupType(r.TYPE, name),
      order: Number(r.ORDERSEQ ?? idx),
      updatedAt: now,
      deletedAt: isDel ? now : null,
    };
  });

  // 3. Accounts (ASSETS)
  const rawAccounts = queryRows(
    sqlDb,
    `SELECT uid, groupUid, NIC_NAME, currencyUid, coalesce(ZDATA, '0') AS ZDATA,
            coalesce(cardAssetUid, '') AS cardAssetUid, coalesce(ZDATA1, '') AS ZDATA1, ORDERSEQ
     FROM ASSETS ORDER BY ORDERSEQ`,
  );
  const accCurrencyId = new Map<string, string>();
  const accounts: Account[] = rawAccounts.map((r, idx) => {
    const id = String(r.uid ?? `acc_${idx}`);
    const currencyId = String(r.currencyUid ?? currencies[0]?.id ?? "cur_usd");
    accCurrencyId.set(id, currencyId);
    const linked = String(r.cardAssetUid ?? "").trim();
    const status = mapAccountStatus(r.ZDATA);
    return {
      id,
      groupId: String(r.groupUid ?? assetGroups[0]?.id ?? "grp_other"),
      name: String(r.NIC_NAME ?? "Account"),
      currencyId,
      openingBalance: 0,
      linkedAccountId: linked || null,
      memo: String(r.ZDATA1 ?? ""),
      status,
      order: Number(r.ORDERSEQ ?? idx),
      updatedAt: now,
      deletedAt: status === "deleted" ? now : null,
    };
  });

  // 4. Categories (ZCATEGORY)
  const rawCats = queryRows(
    sqlDb,
    `SELECT uid, TYPE, pUid, NAME, ORDERSEQ, coalesce(C_IS_DEL, 0) AS C_IS_DEL
     FROM ZCATEGORY ORDER BY TYPE, ORDERSEQ`,
  );
  const categories: Category[] = rawCats.map((r, idx) => {
    const parentId = r.pUid ? String(r.pUid).trim() : "";
    const isDel = Number(r.C_IS_DEL ?? 0) !== 0;
    return {
      id: String(r.uid ?? `cat_${idx}`),
      type: Number(r.TYPE ?? 1) === 0 ? "income" : "expense",
      parentId: parentId || null,
      name: String(r.NAME ?? "Category"),
      order: Number(r.ORDERSEQ ?? idx),
      updatedAt: now,
      deletedAt: isDel ? now : null,
    };
  });

  // 5. Transactions (INOUTCOME) — live rows only (coalesce(IS_DEL,0)=0), skip DO_TYPE='4' mirror leg
  const rawTxs = queryRows(
    sqlDb,
    `SELECT uid, WDATE, ZDATE, CAST(DO_TYPE AS TEXT) AS DO_TYPE,
            AMOUNT_ACCOUNT, CAST(ZMONEY AS REAL) AS ZMONEY,
            assetUid, toAssetUid, ctgUid, currencyUid,
            coalesce(ZCONTENT, '') AS ZCONTENT, coalesce(ZDATA, '') AS ZDATA
     FROM INOUTCOME
     WHERE coalesce(IS_DEL, 0) = 0 AND CAST(DO_TYPE AS TEXT) != '4'
     ORDER BY WDATE, ZDATE`,
  );

  const transactions: Transaction[] = [];
  for (let i = 0; i < rawTxs.length; i++) {
    const r = rawTxs[i];
    const type = mapTxType(r.DO_TYPE);
    if (!type) continue;
    const date = String(r.WDATE ?? "").slice(0, 10);
    if (!date) continue;

    const accountId = String(r.assetUid ?? "");
    const toAccountId = type === "transfer" && r.toAssetUid ? String(r.toAssetUid) : null;
    const curId = accCurrencyId.get(accountId) || String(r.currencyUid ?? "");
    const currencyIso = curIsoById.get(curId) || mainCurrencyIso;

    const amountMain = Number(r.ZMONEY ?? 0);
    const amountRaw = r.AMOUNT_ACCOUNT !== null && r.AMOUNT_ACCOUNT !== undefined
      ? Number(r.AMOUNT_ACCOUNT)
      : amountMain;
    const timestamp = Number(r.ZDATE ?? 0) || Date.parse(`${date}T12:00:00Z`) || now;

    transactions.push({
      id: String(r.uid ?? `tx_${i}`),
      date,
      timestamp,
      type,
      amount: Math.round(amountRaw * 100) / 100,
      amountMain: Math.round(amountMain * 100) / 100,
      currencyIso,
      accountId,
      toAccountId,
      categoryId: type === "transfer" ? null : (r.ctgUid ? String(r.ctgUid) : null),
      note: String(r.ZCONTENT ?? ""),
      memo: String(r.ZDATA ?? ""),
      updatedAt: now,
    });
  }

  return {
    currencies,
    assetGroups,
    accounts,
    categories,
    transactions,
    mainCurrencyIso,
    stats: {
      currencies: currencies.filter((c) => !c.deletedAt).length,
      assetGroups: assetGroups.filter((g) => !g.deletedAt).length,
      accounts: accounts.filter((a) => !a.deletedAt).length,
      categories: categories.filter((c) => !c.deletedAt).length,
      transactions: transactions.length,
    },
  };
}
