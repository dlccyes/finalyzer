import type { AppSettings, FinDb, SyncEntity } from "./model";

export interface CollectionMergeResult<T extends SyncEntity> {
  merged: T[];
  addedFromRemote: number;
  updatedFromRemote: number;
  localOnlyOrNewer: number;
}

/**
 * Deterministic Last-Write-Wins (LWW) merge by record `id` and `updatedAt` timestamp.
 * Soft-deletions (`deletedAt`) participate in LWW via `updatedAt`, so deletions sync
 * reliably across devices without resurrecting.
 */
export function mergeCollection<T extends SyncEntity>(
  local: T[],
  remote: T[],
): CollectionMergeResult<T> {
  const byId = new Map<string, T>();
  for (const item of local) {
    byId.set(item.id, item);
  }

  let addedFromRemote = 0;
  let updatedFromRemote = 0;
  let localOnlyOrNewer = 0;

  const remoteSeen = new Set<string>();
  for (const r of remote) {
    remoteSeen.add(r.id);
    const l = byId.get(r.id);
    if (!l) {
      byId.set(r.id, r);
      addedFromRemote++;
    } else if ((r.updatedAt ?? 0) > (l.updatedAt ?? 0)) {
      byId.set(r.id, r);
      updatedFromRemote++;
    } else if ((l.updatedAt ?? 0) > (r.updatedAt ?? 0)) {
      localOnlyOrNewer++;
    } else if (JSON.stringify(l) !== JSON.stringify(r)) {
      // Tie-breaker: prefer deletedAt if one deleted at exact same ms, else remote
      if (r.deletedAt && !l.deletedAt) {
        byId.set(r.id, r);
        updatedFromRemote++;
      } else if (l.deletedAt && !r.deletedAt) {
        localOnlyOrNewer++;
      } else {
        byId.set(r.id, r);
        updatedFromRemote++;
      }
    }
  }

  for (const l of local) {
    if (!remoteSeen.has(l.id)) {
      localOnlyOrNewer++;
    }
  }

  return {
    merged: [...byId.values()],
    addedFromRemote,
    updatedFromRemote,
    localOnlyOrNewer,
  };
}

export interface DbMergeSummary {
  db: FinDb;
  remoteChanges: number;
  localChangesToPush: number;
  details: {
    transactionsAdded: number;
    transactionsUpdated: number;
    valuationsAdded: number;
    valuationsUpdated: number;
  };
}

/**
 * Merge local FinDb with a remote FinDb pulled from GitHub.
 * Preserves per-device local settings (`github` connection state, `theme`).
 */
export function mergeDb(local: FinDb, remote: FinDb): DbMergeSummary {
  const currencies = mergeCollection(local.currencies, remote.currencies);
  const assetGroups = mergeCollection(local.assetGroups, remote.assetGroups);
  const accounts = mergeCollection(local.accounts, remote.accounts);
  const categories = mergeCollection(local.categories, remote.categories);
  const transactions = mergeCollection(local.transactions, remote.transactions);
  const portfolios = mergeCollection(local.portfolios, remote.portfolios);
  const trackedAssets = mergeCollection(local.trackedAssets, remote.trackedAssets);
  const valuations = mergeCollection(local.valuations, remote.valuations);
  const creditCards = mergeCollection(local.creditCards ?? [], remote.creditCards ?? []);

  const remoteSettingsNewer = (remote.settings?.updatedAt ?? 0) > (local.settings?.updatedAt ?? 0);
  const baseSettings: AppSettings = remoteSettingsNewer
    ? {
        ...local.settings,
        ...remote.settings,
        // Keep device-local config
        theme: local.settings.theme,
        github: local.settings.github,
        lastModifiedAt: Math.max(local.settings.lastModifiedAt ?? 0, remote.settings.lastModifiedAt ?? 0),
      }
    : {
        ...remote.settings,
        ...local.settings,
        theme: local.settings.theme,
        github: local.settings.github,
      };

  const remoteChanges =
    currencies.addedFromRemote +
    currencies.updatedFromRemote +
    assetGroups.addedFromRemote +
    assetGroups.updatedFromRemote +
    accounts.addedFromRemote +
    accounts.updatedFromRemote +
    categories.addedFromRemote +
    categories.updatedFromRemote +
    transactions.addedFromRemote +
    transactions.updatedFromRemote +
    portfolios.addedFromRemote +
    portfolios.updatedFromRemote +
    trackedAssets.addedFromRemote +
    trackedAssets.updatedFromRemote +
    valuations.addedFromRemote +
    valuations.updatedFromRemote +
    creditCards.addedFromRemote +
    creditCards.updatedFromRemote +
    (remoteSettingsNewer ? 1 : 0);

  const localChangesToPush =
    currencies.localOnlyOrNewer +
    assetGroups.localOnlyOrNewer +
    accounts.localOnlyOrNewer +
    categories.localOnlyOrNewer +
    transactions.localOnlyOrNewer +
    portfolios.localOnlyOrNewer +
    trackedAssets.localOnlyOrNewer +
    valuations.localOnlyOrNewer +
    creditCards.localOnlyOrNewer +
    ((local.settings?.updatedAt ?? 0) > (remote.settings?.updatedAt ?? 0) ? 1 : 0);

  return {
    db: {
      version: 1,
      currencies: currencies.merged,
      assetGroups: assetGroups.merged,
      accounts: accounts.merged,
      categories: categories.merged,
      transactions: transactions.merged,
      portfolios: portfolios.merged,
      trackedAssets: trackedAssets.merged,
      valuations: valuations.merged,
      creditCards: creditCards.merged,
      settings: baseSettings,
    },
    remoteChanges,
    localChangesToPush,
    details: {
      transactionsAdded: transactions.addedFromRemote,
      transactionsUpdated: transactions.updatedFromRemote,
      valuationsAdded: valuations.addedFromRemote,
      valuationsUpdated: valuations.updatedFromRemote,
    },
  };
}
