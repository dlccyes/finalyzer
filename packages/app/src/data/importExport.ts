import initSqlJs from "sql.js";
import sqlWasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import {
  equityAccountIds,
  isEquityGroup,
  mergeCollection,
  mergeDb,
  parseMmbakDatabase,
  parseTrackMyStatsJson,
  type FinDb,
} from "@finalyzer/core";
import { getPlatform } from "../platform";
import { loadDb, saveDb } from "./db";

export interface LocalBackupBundle {
  format: "finalyzer-backup";
  version: 1;
  exportedAt: number;
  db: FinDb;
}

export async function exportLocalBackup(): Promise<void> {
  const doc = await loadDb();
  const { github: _g, ...cleanSettings } = doc.settings;
  const bundle: LocalBackupBundle = {
    format: "finalyzer-backup",
    version: 1,
    exportedAt: Date.now(),
    db: { ...doc, settings: cleanSettings },
  };
  const d = new Date();
  const tag = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  await getPlatform().saveFile(
    `finalyzer-backup-${tag}.json`,
    JSON.stringify(bundle, null, 2),
    "application/json",
  );
}

export async function importLocalBackup(
  jsonText: string,
  mode: "merge" | "replace",
): Promise<{ transactions: number; valuations: number }> {
  const parsed = JSON.parse(jsonText) as LocalBackupBundle;
  if (parsed.format !== "finalyzer-backup" || !parsed.db) {
    throw new Error("Not a valid Finalyzer backup JSON file");
  }
  const cur = await loadDb();
  if (mode === "replace") {
    const next: FinDb = {
      ...parsed.db,
      settings: {
        ...parsed.db.settings,
        github: cur.settings.github,
        theme: cur.settings.theme,
      },
    };
    await saveDb(next, { markDirty: true });
    return {
      transactions: next.transactions.filter((t) => !t.deletedAt).length,
      valuations: next.valuations.filter((v) => !v.deletedAt).length,
    };
  }
  const merged = mergeDb(cur, parsed.db);
  await saveDb(merged.db, { markDirty: true });
  return {
    transactions: merged.db.transactions.filter((t) => !t.deletedAt).length,
    valuations: merged.db.valuations.filter((v) => !v.deletedAt).length,
  };
}

export async function importMmbakBytes(
  bytes: Uint8Array,
  mode: "merge" | "replace",
): Promise<{ accounts: number; categories: number; transactions: number }> {
  const SQL = await initSqlJs({
    locateFile: () => sqlWasmUrl,
  });
  const sqlDb = new SQL.Database(bytes);
  let parsed;
  try {
    parsed = parseMmbakDatabase(sqlDb);
  } finally {
    sqlDb.close();
  }

  const cur = await loadDb();
  const next = structuredClone(cur);

  // Money Manager knows nothing about equity accounts, so what Finalyzer records about them wins
  const equityIds = equityAccountIds(cur);
  const inBackup = new Set(parsed.accounts.map((a) => a.id));
  const onlyHere = (id: string | null | undefined) => id != null && equityIds.has(id) && !inBackup.has(id);
  const txs = cur.transactions.filter(
    (t) => t.accountLeg === "equity" || t.toAccountLeg === "equity" || onlyHere(t.accountId) || onlyHere(t.toAccountId),
  );
  const usedCats = new Set(txs.map((t) => t.categoryId));
  for (const c of cur.categories) if (usedCats.has(c.id) && c.parentId) usedCats.add(c.parentId);
  const catsInBackup = new Set(parsed.categories.map((c) => c.id));
  const keep = {
    accounts: cur.accounts.filter((a) => equityIds.has(a.id)),
    groups: cur.assetGroups.filter((g) => !g.deletedAt && isEquityGroup(g)),
    categories: cur.categories.filter((c) => usedCats.has(c.id) && !catsInBackup.has(c.id)),
    txs,
  };
  const withKept = <T extends { id: string }>(imported: T[], kept: T[]): T[] => {
    const ids = new Set(kept.map((x) => x.id));
    return [...imported.filter((x) => !ids.has(x.id)), ...kept];
  };
  parsed.accounts = withKept(parsed.accounts, keep.accounts);
  parsed.assetGroups = withKept(parsed.assetGroups, keep.groups);
  parsed.categories = withKept(parsed.categories, keep.categories);
  parsed.transactions = withKept(parsed.transactions, keep.txs);

  if (mode === "replace") {
    next.currencies = parsed.currencies;
    next.assetGroups = parsed.assetGroups;
    next.accounts = parsed.accounts;
    next.categories = parsed.categories;
    next.transactions = parsed.transactions;
  } else {
    next.currencies = mergeCollection(cur.currencies, parsed.currencies).merged;
    next.assetGroups = mergeCollection(cur.assetGroups, parsed.assetGroups).merged;
    next.accounts = mergeCollection(cur.accounts, parsed.accounts).merged;
    next.categories = mergeCollection(cur.categories, parsed.categories).merged;
    next.transactions = mergeCollection(cur.transactions, parsed.transactions).merged;
  }
  next.settings.mainCurrencyIso = parsed.mainCurrencyIso || cur.settings.mainCurrencyIso;
  await saveDb(next, { markDirty: true });

  return {
    accounts: parsed.stats.accounts,
    categories: parsed.stats.categories,
    transactions: parsed.stats.transactions,
  };
}

export async function importTrackMyStatsFile(
  jsonText: string,
  mode: "merge" | "replace",
): Promise<{ portfolios: number; assets: number; valuations: number }> {
  const cur = await loadDb();
  const parsed = parseTrackMyStatsJson(jsonText, cur);
  const next = structuredClone(cur);

  if (mode === "replace") {
    next.portfolios = parsed.portfolios;
    next.trackedAssets = parsed.trackedAssets;
    next.valuations = parsed.valuations;
  } else {
    next.portfolios = mergeCollection(cur.portfolios, parsed.portfolios).merged;
    next.trackedAssets = mergeCollection(cur.trackedAssets, parsed.trackedAssets).merged;
    next.valuations = mergeCollection(cur.valuations, parsed.valuations).merged;
  }
  await saveDb(next, { markDirty: true });
  return parsed.stats;
}
