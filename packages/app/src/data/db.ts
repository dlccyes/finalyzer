import { useSyncExternalStore } from "react";
import {
  createEmptyDb,
  DEFAULT_GROUP_RULES,
  DEFAULT_SIMULATOR_PROFILE,
  getBuiltInCreditCard,
  newId,
  type Account,
  type AppSettings,
  type AssetGroup,
  type Category,
  type CreditCardProduct,
  type Currency,
  type FinDb,
  type Portfolio,
  type TrackedAsset,
  type Transaction,
  type Valuation,
} from "@finalyzer/core";
import { getPlatform } from "../platform";

let cachedDb: FinDb | null = null;
let loadPromise: Promise<FinDb> | null = null;
let persistChain: Promise<void> = Promise.resolve();
const storeListeners = new Set<() => void>();
const dirtyListeners = new Set<() => void>();

function notifyStore(): void {
  for (const fn of storeListeners) {
    try {
      fn();
    } catch {
      // non-fatal
    }
  }
}

function notifyDirty(): void {
  for (const fn of dirtyListeners) {
    try {
      fn();
    } catch {
      // non-fatal
    }
  }
}

export function subscribeDb(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

export function onDbDirty(listener: () => void): () => void {
  dirtyListeners.add(listener);
  return () => {
    dirtyListeners.delete(listener);
  };
}

export function getDbSnapshot(): FinDb | null {
  return cachedDb;
}

export function useDb(): FinDb | null {
  return useSyncExternalStore(subscribeDb, getDbSnapshot, getDbSnapshot);
}

function normalizeDb(raw: Partial<FinDb> | null | undefined): FinDb {
  const empty = createEmptyDb();
  if (!raw || typeof raw !== "object") return empty;
  const rawRules = raw.settings?.groupRules;
  const normalizedGroupRules = rawRules
    ? Array.isArray(rawRules.customGroups)
      ? {
          defaultGroupName: rawRules.defaultGroupName ?? DEFAULT_GROUP_RULES.defaultGroupName,
          customGroups: rawRules.customGroups,
          ...(rawRules.investingCategoryTerm ? { investingCategoryTerm: rawRules.investingCategoryTerm } : {}),
        }
      : {
          ...rawRules,
          defaultGroupName: rawRules.defaultGroupName ?? DEFAULT_GROUP_RULES.defaultGroupName,
        }
    : { defaultGroupName: DEFAULT_GROUP_RULES.defaultGroupName, customGroups: [] };
  return {
    version: 1,
    currencies: Array.isArray(raw.currencies) && raw.currencies.length ? raw.currencies : empty.currencies,
    assetGroups: Array.isArray(raw.assetGroups) && raw.assetGroups.length ? raw.assetGroups : empty.assetGroups,
    accounts: Array.isArray(raw.accounts) ? raw.accounts : empty.accounts,
    categories: Array.isArray(raw.categories) ? raw.categories : empty.categories,
    transactions: Array.isArray(raw.transactions) ? raw.transactions : [],
    portfolios: Array.isArray(raw.portfolios) && raw.portfolios.length ? raw.portfolios : empty.portfolios,
    trackedAssets: Array.isArray(raw.trackedAssets) ? raw.trackedAssets : [],
    valuations: Array.isArray(raw.valuations) ? raw.valuations : [],
    creditCards: Array.isArray(raw.creditCards) ? raw.creditCards : [],
    settings: {
      theme: raw.settings?.theme ?? "system",
      mainCurrencyIso: raw.settings?.mainCurrencyIso ?? "USD",
      groupRules: normalizedGroupRules,
      smoothingRules: Array.isArray(raw.settings?.smoothingRules) ? raw.settings.smoothingRules : [],
      simulatorProfile: {
        ...DEFAULT_SIMULATOR_PROFILE,
        ...(raw.settings?.simulatorProfile ?? {}),
      },
      github: raw.settings?.github,
      lastModifiedAt: raw.settings?.lastModifiedAt ?? 0,
      updatedAt: raw.settings?.updatedAt ?? Date.now(),
    },
  };
}

export async function loadDb(): Promise<FinDb> {
  if (cachedDb) return cachedDb;
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const raw = await getPlatform().storage.readRaw();
        cachedDb = raw ? normalizeDb(JSON.parse(raw) as Partial<FinDb>) : createEmptyDb();
      } catch {
        cachedDb = createEmptyDb();
      }
      notifyStore();
      return cachedDb;
    })();
  }
  return loadPromise;
}

export async function saveDb(
  doc: FinDb,
  opts: { markDirty?: boolean; touchSettings?: boolean } = { markDirty: true },
): Promise<FinDb> {
  const now = Date.now();
  const next: FinDb = {
    ...doc,
    settings: {
      ...doc.settings,
      lastModifiedAt: opts.markDirty ? now : doc.settings.lastModifiedAt,
      updatedAt: opts.touchSettings ? now : doc.settings.updatedAt,
    },
  };
  cachedDb = next;
  const serialized = JSON.stringify(next);
  const task = persistChain
    .catch(() => undefined)
    .then(async () => {
      await getPlatform().storage.writeRaw(serialized);
    });
  persistChain = task;
  await task;
  notifyStore();
  if (opts.markDirty) notifyDirty();
  return next;
}

export async function updateDb(
  mutator: (draft: FinDb, now: number) => void,
  opts: { markDirty?: boolean; touchSettings?: boolean } = { markDirty: true },
): Promise<FinDb> {
  const cur = await loadDb();
  const draft = structuredClone(cur);
  const now = Date.now();
  mutator(draft, now);
  return saveDb(draft, opts);
}

/* ---------- High-level CRUD helpers ---------- */

export async function upsertTransaction(
  input: Omit<Transaction, "id" | "updatedAt"> & { id?: string },
): Promise<Transaction> {
  let saved!: Transaction;
  await updateDb((db, now) => {
    const id = input.id || newId("tx");
    saved = { ...input, id, updatedAt: now, deletedAt: null };
    const idx = db.transactions.findIndex((t) => t.id === id);
    if (idx >= 0) db.transactions[idx] = saved;
    else db.transactions.push(saved);
  });
  return saved;
}

export async function deleteTransaction(id: string): Promise<void> {
  await updateDb((db, now) => {
    const t = db.transactions.find((x) => x.id === id);
    if (t) {
      t.deletedAt = now;
      t.updatedAt = now;
    }
  });
}

export async function deleteTransactionsBatch(ids: string[]): Promise<number> {
  const idSet = new Set(ids);
  if (idSet.size === 0) return 0;
  let count = 0;
  await updateDb((db, now) => {
    for (const t of db.transactions) {
      if (idSet.has(t.id) && !t.deletedAt) {
        t.deletedAt = now;
        t.updatedAt = now;
        count++;
      }
    }
  });
  return count;
}

export async function updateTransactionsBatch(
  ids: string[],
  mutator: (tx: Transaction, db: FinDb) => boolean | void,
): Promise<number> {
  const idSet = new Set(ids);
  if (idSet.size === 0) return 0;
  let count = 0;
  await updateDb((db, now) => {
    for (const t of db.transactions) {
      if (idSet.has(t.id) && !t.deletedAt) {
        const changed = mutator(t, db);
        if (changed !== false) {
          t.updatedAt = now;
          count++;
        }
      }
    }
  });
  return count;
}

export async function upsertAccount(
  input: Omit<Account, "id" | "updatedAt"> & { id?: string },
): Promise<Account> {
  let saved!: Account;
  await updateDb((db, now) => {
    const id = input.id || newId("acc");
    saved = { ...input, id, updatedAt: now, deletedAt: input.status === "deleted" ? now : null };
    const idx = db.accounts.findIndex((a) => a.id === id);
    if (idx >= 0) db.accounts[idx] = saved;
    else db.accounts.push(saved);
  });
  return saved;
}

export async function upsertAssetGroup(
  input: Omit<AssetGroup, "id" | "updatedAt"> & { id?: string },
): Promise<AssetGroup> {
  let saved!: AssetGroup;
  await updateDb((db, now) => {
    const id = input.id || newId("grp");
    saved = { ...input, id, updatedAt: now, deletedAt: null };
    const idx = db.assetGroups.findIndex((g) => g.id === id);
    if (idx >= 0) db.assetGroups[idx] = saved;
    else db.assetGroups.push(saved);
  });
  return saved;
}

export async function deleteAssetGroup(id: string, reassignToGroupId?: string): Promise<void> {
  await updateDb((db, now) => {
    const grp = db.assetGroups.find((g) => g.id === id);
    if (!grp) return;
    if (reassignToGroupId) {
      for (const a of db.accounts) {
        if (!a.deletedAt && a.groupId === id) {
          a.groupId = reassignToGroupId;
          a.updatedAt = now;
        }
      }
    }
    grp.deletedAt = now;
    grp.updatedAt = now;
  });
}

export async function reorderAssetGroups(orderedIds: string[]): Promise<void> {
  await updateDb((db, now) => {
    orderedIds.forEach((id, idx) => {
      const g = db.assetGroups.find((x) => x.id === id);
      if (g && g.order !== idx) {
        g.order = idx;
        g.updatedAt = now;
      }
    });
  });
}

export async function deleteAccount(id: string): Promise<void> {
  await updateDb((db, now) => {
    const a = db.accounts.find((x) => x.id === id);
    if (a) {
      a.status = "deleted";
      a.deletedAt = now;
      a.updatedAt = now;
    }
  });
}

export async function reorderAccounts(orderedIds: string[]): Promise<void> {
  await updateDb((db, now) => {
    orderedIds.forEach((id, idx) => {
      const a = db.accounts.find((x) => x.id === id);
      if (a && a.order !== idx) {
        a.order = idx;
        a.updatedAt = now;
      }
    });
  });
}

export async function upsertCurrency(
  input: Omit<Currency, "id" | "updatedAt"> & { id?: string },
): Promise<Currency> {
  let saved!: Currency;
  await updateDb((db, now) => {
    const id = input.id || newId("cur");
    saved = { ...input, id, updatedAt: now, deletedAt: null };
    const idx = db.currencies.findIndex((c) => c.id === id);
    if (idx >= 0) db.currencies[idx] = saved;
    else db.currencies.push(saved);
  });
  return saved;
}

export async function deleteCurrency(id: string): Promise<void> {
  await updateDb((db, now) => {
    const c = db.currencies.find((x) => x.id === id);
    if (c && !c.isMain) {
      c.deletedAt = now;
      c.updatedAt = now;
    }
  });
}

export async function upsertCategory(
  input: Omit<Category, "id" | "updatedAt"> & { id?: string },
): Promise<Category> {
  let saved!: Category;
  await updateDb((db, now) => {
    const id = input.id || newId("cat");
    saved = { ...input, id, updatedAt: now, deletedAt: null };
    const idx = db.categories.findIndex((c) => c.id === id);
    if (idx >= 0) db.categories[idx] = saved;
    else db.categories.push(saved);
  });
  return saved;
}

export async function reorderCategories(orderedIds: string[]): Promise<void> {
  await updateDb((db, now) => {
    orderedIds.forEach((id, idx) => {
      const c = db.categories.find((x) => x.id === id);
      if (c && c.order !== idx) {
        c.order = idx;
        c.updatedAt = now;
      }
    });
  });
}

export async function deleteCategory(id: string): Promise<void> {
  await updateDb((db, now) => {
    for (const c of db.categories) {
      if (c.id === id || c.parentId === id) {
        c.deletedAt = now;
        c.updatedAt = now;
      }
    }
  });
}

export async function upsertPortfolio(
  input: Omit<Portfolio, "id" | "updatedAt"> & { id?: string },
): Promise<Portfolio> {
  let saved!: Portfolio;
  await updateDb((db, now) => {
    const id = input.id || newId("pf");
    saved = { ...input, id, updatedAt: now, deletedAt: null };
    const idx = db.portfolios.findIndex((p) => p.id === id);
    if (idx >= 0) db.portfolios[idx] = saved;
    else db.portfolios.push(saved);
  });
  return saved;
}

export async function deletePortfolio(id: string): Promise<void> {
  await updateDb((db, now) => {
    const p = db.portfolios.find((x) => x.id === id);
    if (!p) return;
    const remaining = db.portfolios
      .filter((x) => !x.deletedAt && x.id !== id)
      .sort((a, b) => a.order - b.order);
    const fallbackId = remaining[0]?.id;
    if (fallbackId) {
      for (const a of db.accounts) {
        if (!a.deletedAt && a.ownerId === id) {
          a.ownerId = fallbackId;
          a.updatedAt = now;
        }
      }
      for (const ta of db.trackedAssets) {
        if (!ta.deletedAt && ta.portfolioId === id) {
          ta.portfolioId = fallbackId;
          ta.updatedAt = now;
        }
      }
    }
    if (db.settings.groupRules.customGroups) {
      for (const g of db.settings.groupRules.customGroups) {
        if (g.portfolioIds.includes(id)) {
          g.portfolioIds = g.portfolioIds.filter((pid) => pid !== id);
          db.settings.updatedAt = now;
        }
      }
    }
    p.deletedAt = now;
    p.updatedAt = now;
  });
}

export async function assignOwnerItems(
  ownerId: string,
  selectedAccountIds: string[],
  selectedAssetIds: string[],
): Promise<void> {
  await updateDb((db, now) => {
    const liveOwners = db.portfolios
      .filter((p) => !p.deletedAt)
      .sort((a, b) => a.order - b.order);
    const primaryId = liveOwners[0]?.id;
    if (!primaryId || ownerId === primaryId) return;
    const accSet = new Set(selectedAccountIds);
    const assetSet = new Set(selectedAssetIds);

    for (const a of db.accounts) {
      if (a.deletedAt || a.status === "deleted") continue;
      if (accSet.has(a.id)) {
        if (a.ownerId !== ownerId) {
          a.ownerId = ownerId;
          a.updatedAt = now;
        }
      } else if (a.ownerId === ownerId) {
        a.ownerId = null;
        a.updatedAt = now;
      }
    }

    for (const ta of db.trackedAssets) {
      if (ta.deletedAt || ta.isCash || ta.kind === "cash") continue;
      if (assetSet.has(ta.id)) {
        if (ta.portfolioId !== ownerId) {
          ta.portfolioId = ownerId;
          ta.updatedAt = now;
        }
      } else if (ta.portfolioId === ownerId) {
        ta.portfolioId = primaryId;
        ta.updatedAt = now;
      }
    }
  });
}

export async function reorderPortfolios(orderedIds: string[]): Promise<void> {
  await updateDb((db, now) => {
    orderedIds.forEach((id, idx) => {
      const p = db.portfolios.find((x) => x.id === id);
      if (p && p.order !== idx) {
        p.order = idx;
        p.updatedAt = now;
      }
    });
  });
}

export async function upsertTrackedAsset(
  input: Omit<TrackedAsset, "id" | "updatedAt"> & { id?: string },
): Promise<TrackedAsset> {
  let saved!: TrackedAsset;
  await updateDb((db, now) => {
    const id = input.id || newId("tms");
    saved = { ...input, id, updatedAt: now, deletedAt: null };
    const idx = db.trackedAssets.findIndex((a) => a.id === id);
    if (idx >= 0) db.trackedAssets[idx] = saved;
    else db.trackedAssets.push(saved);
  });
  return saved;
}

export async function deleteTrackedAsset(id: string): Promise<void> {
  await updateDb((db, now) => {
    const a = db.trackedAssets.find((x) => x.id === id);
    if (a) {
      a.deletedAt = now;
      a.updatedAt = now;
    }
  });
}

export async function reorderTrackedAssets(orderedIds: string[]): Promise<void> {
  await updateDb((db, now) => {
    orderedIds.forEach((id, idx) => {
      const a = db.trackedAssets.find((x) => x.id === id);
      if (a && a.order !== idx) {
        a.order = idx;
        a.updatedAt = now;
      }
    });
  });
}

export async function upsertValuation(
  input: Omit<Valuation, "id" | "updatedAt"> & { id?: string },
): Promise<Valuation> {
  let saved!: Valuation;
  await updateDb((db, now) => {
    // If editing/adding for same assetId + date without explicit id, reuse that day's valuation
    const existingSameDay = !input.id
      ? db.valuations.find((v) => v.assetId === input.assetId && v.date === input.date)
      : undefined;
    const id = input.id || existingSameDay?.id || newId("val");
    saved = { ...input, id, updatedAt: now, deletedAt: null };
    const idx = db.valuations.findIndex((v) => v.id === id);
    if (idx >= 0) db.valuations[idx] = saved;
    else db.valuations.push(saved);
  });
  return saved;
}

export async function upsertValuationsBatch(
  entries: Array<{ assetId: string; date: string; quantity: number; debt: number; note?: string }>,
): Promise<void> {
  await updateDb((db, now) => {
    for (const e of entries) {
      const existing = db.valuations.find((v) => v.assetId === e.assetId && v.date === e.date);
      if (existing) {
        existing.quantity = e.quantity;
        existing.debt = e.debt;
        existing.note = e.note;
        existing.deletedAt = null;
        existing.updatedAt = now;
      } else {
        db.valuations.push({
          id: newId("val"),
          assetId: e.assetId,
          date: e.date,
          quantity: e.quantity,
          debt: e.debt,
          note: e.note,
          updatedAt: now,
          deletedAt: null,
        });
      }
    }
  });
}

export async function deleteValuation(id: string): Promise<void> {
  await updateDb((db, now) => {
    const v = db.valuations.find((x) => x.id === id);
    if (v) {
      v.deletedAt = now;
      v.updatedAt = now;
    }
  });
}

export async function upsertCreditCard(
  input: Omit<CreditCardProduct, "id" | "updatedAt"> & { id?: string },
): Promise<CreditCardProduct> {
  let saved!: CreditCardProduct;
  await updateDb((db, now) => {
    const id = input.id || newId("cc");
    saved = { ...input, id, updatedAt: now, deletedAt: null };
    if (!Array.isArray(db.creditCards)) db.creditCards = [];
    const idx = db.creditCards.findIndex((c) => c.id === id);
    if (idx >= 0) db.creditCards[idx] = saved;
    else db.creditCards.push(saved);
  });
  return saved;
}

export async function deleteCreditCard(id: string): Promise<void> {
  await updateDb((db, now) => {
    if (!Array.isArray(db.creditCards)) db.creditCards = [];
    const c = db.creditCards.find((x) => x.id === id);
    if (c) {
      c.deletedAt = now;
      c.updatedAt = now;
    } else {
      const builtIn = getBuiltInCreditCard(id);
      if (builtIn) {
        db.creditCards.push({ ...builtIn, deletedAt: now, updatedAt: now });
      }
    }
    for (const a of db.accounts) {
      if (!a.deletedAt && a.creditCardId === id) {
        a.creditCardId = null;
        a.updatedAt = now;
      }
    }
  });
}

export async function reorderCreditCards(orderedIds: string[]): Promise<void> {
  await updateDb((db, now) => {
    orderedIds.forEach((id, idx) => {
      const c = (db.creditCards ?? []).find((x) => x.id === id);
      if (c && c.order !== idx) {
        c.order = idx;
        c.updatedAt = now;
      }
    });
  });
}

export async function saveSettings(
  next: Partial<AppSettings>,
  opts: { markDirty?: boolean; touchSettings?: boolean } = { markDirty: false, touchSettings: false },
): Promise<FinDb> {
  return updateDb(
    (db) => {
      db.settings = { ...db.settings, ...next };
    },
    opts,
  );
}

export async function clearAllLocalData(): Promise<void> {
  const cur = await loadDb();
  const fresh = createEmptyDb();
  fresh.settings.github = cur.settings.github;
  fresh.settings.theme = cur.settings.theme;
  await saveDb(fresh, { markDirty: false });
}
