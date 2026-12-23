import {
  createEmptyDb,
  mergeDb,
  migrateEquityAccounts,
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
import { loadDb, onDbDirty, saveDb, saveSettings } from "./db";

export const DEFAULT_GITHUB_REPO = "dlccyes/finalyzer-data";
export const DEFAULT_GITHUB_BRANCH = "main";
const TOKEN_KEY = "finalyzer.githubToken";
const GH_API = "https://api.github.com";
const AUTO_BACKUP_DEBOUNCE_MS = 2_500;
const BLOB_CONCURRENCY = 4;

export type GitHubProgress =
  | { stage: "connecting" }
  | { stage: "pulling" }
  | { stage: "merging" }
  | { stage: "preparing" }
  | { stage: "uploading"; done: number; total: number }
  | { stage: "committing" };

export type GitHubSyncStatus =
  | "disconnected"
  | "synced"
  | "pending"
  | "pulling"
  | "pushing"
  | "error";

export interface GitHubSyncState {
  status: GitHubSyncStatus;
  lastBackupAt?: number;
  lastPullAt?: number;
  lastSyncedSha?: string;
  error?: string;
}

export interface PullResult {
  status: "up_to_date" | "pulled" | "merged_and_pushed" | "initialized";
  remoteChanges: number;
  localPushed: number;
  sha?: string;
  message: string;
}

interface RemoteMetaFile {
  format: "finalyzer-github-backup";
  version: 1;
  exportedAt: number;
  currencies: Currency[];
  settings: Omit<AppSettings, "github" | "theme" | "lastModifiedAt">;
  years: string[];
}

interface RemoteAccountsFile {
  assetGroups: AssetGroup[];
  accounts: Account[];
}

interface RemoteCategoriesFile {
  categories: Category[];
}

interface RemoteSnapshotsFile {
  portfolios: Portfolio[];
  trackedAssets: TrackedAsset[];
  valuations: Valuation[];
}

interface RemoteCreditCardsFile {
  creditCards: CreditCardProduct[];
}

interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha?: string | null;
}

let state: GitHubSyncState = { status: "disconnected" };
const listeners = new Set<() => void>();
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;
let activeSync: Promise<void> | null = null;
// Track commit SHAs this session has already advanced past so a stale/cached ref can never roll back.
const supersededShas = new Set<string>();

function emit(next: GitHubSyncState): void {
  if (
    state.status === next.status &&
    state.lastBackupAt === next.lastBackupAt &&
    state.lastPullAt === next.lastPullAt &&
    state.lastSyncedSha === next.lastSyncedSha &&
    state.error === next.error
  ) {
    return;
  }
  state = next;
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // non-fatal
    }
  }
}

export function getGitHubSyncState(): GitHubSyncState {
  return state;
}

export function subscribeGitHubSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function getToken(): Promise<string | null> {
  const secrets = getPlatform().secrets;
  if (secrets) return secrets.get(TOKEN_KEY);
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

async function setToken(token: string): Promise<void> {
  const secrets = getPlatform().secrets;
  if (secrets) {
    await secrets.set(TOKEN_KEY, token);
    return;
  }
  localStorage.setItem(TOKEN_KEY, token);
}

async function clearToken(): Promise<void> {
  const secrets = getPlatform().secrets;
  if (secrets) {
    await secrets.remove(TOKEN_KEY);
    return;
  }
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

export function normalizeGitHubRepo(input: string): string {
  const cleaned = input
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");
  const parts = cleaned.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error("Repository must be in owner/repo format (e.g. dlccyes/finalyzer-data)");
  }
  return `${parts[0]}/${parts[1]}`;
}

function ghHeaders(token: string, accept = "application/vnd.github+json"): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

async function ghJson<T>(
  url: string,
  token: string,
  init?: RequestInit,
): Promise<{ status: number; data: T }> {
  const res = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: {
      ...ghHeaders(token),
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  if (!res.ok) {
    let detail = "";
    try {
      const errBody = (await res.json()) as { message?: string };
      if (errBody?.message) detail = `: ${errBody.message}`;
    } catch {
      // ignore
    }
    const err = new Error(`GitHub API ${res.status}${detail}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

async function ghRawBlob(repo: string, sha: string, token: string): Promise<string> {
  const res = await fetch(`${GH_API}/repos/${repo}/git/blobs/${sha}`, {
    cache: "no-store",
    headers: ghHeaders(token, "application/vnd.github.raw"),
  });
  if (!res.ok) throw new Error(`GitHub download failed (${res.status})`);
  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    const text = await res.text();
    try {
      const parsed = JSON.parse(text) as { content?: string; encoding?: string };
      if (parsed.encoding === "base64" && typeof parsed.content === "string") {
        return decodeBase64Utf8(parsed.content);
      }
    } catch {
      // raw JSON content
    }
    return text;
  }
  return res.text();
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

/** Compute git blob SHA-1 in browser/WebView so unchanged shards are never re-uploaded! */
async function gitBlobSha1(content: string): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const body = new TextEncoder().encode(content);
  const header = new TextEncoder().encode(`blob ${body.length}\0`);
  const full = new Uint8Array(header.length + body.length);
  full.set(header, 0);
  full.set(body, header.length);
  const hash = await globalThis.crypto.subtle.digest("SHA-1", full);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

function clearDebounce(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

export function hasPendingGitHubPush(doc: FinDb): boolean {
  if (!doc.settings.github?.connected) return false;
  const baseline = Math.max(
    doc.settings.github.lastBackupAt ?? 0,
    doc.settings.github.connectedAt ?? 0,
  );
  return (doc.settings.lastModifiedAt ?? 0) > baseline;
}

async function getBranchHead(
  repo: string,
  branch: string,
  token: string,
): Promise<{ commitSha: string; treeSha: string; tree: TreeEntry[] } | null> {
  try {
    const { data: ref } = await ghJson<{ object: { sha: string } }>(
      `${GH_API}/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
      token,
    );
    const commitSha = ref.object.sha;
    const { data: commit } = await ghJson<{ tree: { sha: string } }>(
      `${GH_API}/repos/${repo}/git/commits/${commitSha}`,
      token,
    );
    const treeSha = commit.tree.sha;
    const { data: treeData } = await ghJson<{ tree: TreeEntry[] }>(
      `${GH_API}/repos/${repo}/git/trees/${treeSha}?recursive=1`,
      token,
    );
    return { commitSha, treeSha, tree: treeData.tree ?? [] };
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 404 || status === 409) return null;
    throw err;
  }
}

/** Build the sharded file map for GitHub commits (one transactions/YYYY.json per year). */
function serializeDbFiles(doc: FinDb): Map<string, string> {
  const files = new Map<string, string>();
  const byYear = new Map<string, Transaction[]>();

  for (const tx of doc.transactions) {
    const y = /^\d{4}/.test(tx.date) ? tx.date.slice(0, 4) : "other";
    let list = byYear.get(y);
    if (!list) {
      list = [];
      byYear.set(y, list);
    }
    list.push(tx);
  }

  const years = [...byYear.keys()].sort();
  for (const y of years) {
    const sorted = [...(byYear.get(y) ?? [])].sort((a, b) =>
      a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
    files.set(`transactions/${y}.json`, JSON.stringify(sorted, null, 2));
  }

  const { github: _g, theme: _t, lastModifiedAt: _lm, ...cleanSettings } = doc.settings;

  const meta: RemoteMetaFile = {
    format: "finalyzer-github-backup",
    version: 1,
    exportedAt: Date.now(),
    currencies: [...doc.currencies].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
    settings: cleanSettings,
    years,
  };
  files.set("meta.json", JSON.stringify(meta, null, 2));

  const accountsFile: RemoteAccountsFile = {
    assetGroups: [...doc.assetGroups].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
    accounts: [...doc.accounts].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
  };
  files.set("accounts.json", JSON.stringify(accountsFile, null, 2));

  const categoriesFile: RemoteCategoriesFile = {
    categories: [...doc.categories].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
  };
  files.set("categories.json", JSON.stringify(categoriesFile, null, 2));

  const snapshotsFile: RemoteSnapshotsFile = {
    portfolios: [...doc.portfolios].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
    trackedAssets: [...doc.trackedAssets].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
    valuations: [...doc.valuations].sort((a, b) =>
      a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.id.localeCompare(b.id),
    ),
  };
  files.set("snapshots.json", JSON.stringify(snapshotsFile, null, 2));

  const creditCardsFile: RemoteCreditCardsFile = {
    creditCards: [...(doc.creditCards ?? [])].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
  };
  files.set("credit-cards.json", JSON.stringify(creditCardsFile, null, 2));

  return files;
}

async function fetchRemoteDb(
  repo: string,
  head: { commitSha: string; treeSha: string; tree: TreeEntry[] },
  token: string,
): Promise<FinDb | null> {
  const blobByPath = new Map<string, string>();
  for (const e of head.tree) {
    if (e.type === "blob" && e.sha) blobByPath.set(e.path, e.sha);
  }

  const metaSha = blobByPath.get("meta.json");
  if (!metaSha) return null;

  const meta = JSON.parse(await ghRawBlob(repo, metaSha, token)) as RemoteMetaFile;
  if (meta.format !== "finalyzer-github-backup") {
    throw new Error("Repository meta.json is not a Finalyzer backup");
  }

  const empty = createEmptyDb();
  const pathsToRead: string[] = [];
  if (blobByPath.has("accounts.json")) pathsToRead.push("accounts.json");
  if (blobByPath.has("categories.json")) pathsToRead.push("categories.json");
  if (blobByPath.has("snapshots.json")) pathsToRead.push("snapshots.json");
  if (blobByPath.has("credit-cards.json")) pathsToRead.push("credit-cards.json");
  for (const [path] of blobByPath) {
    if (path.startsWith("transactions/") && path.endsWith(".json")) {
      pathsToRead.push(path);
    }
  }

  const contents = await runPool(pathsToRead, BLOB_CONCURRENCY, async (path) => {
    const sha = blobByPath.get(path)!;
    return [path, await ghRawBlob(repo, sha, token)] as const;
  });
  const map = new Map(contents);

  const accountsData = map.has("accounts.json")
    ? (JSON.parse(map.get("accounts.json")!) as RemoteAccountsFile)
    : { assetGroups: empty.assetGroups, accounts: empty.accounts };
  const categoriesData = map.has("categories.json")
    ? (JSON.parse(map.get("categories.json")!) as RemoteCategoriesFile)
    : { categories: empty.categories };
  const snapshotsData = map.has("snapshots.json")
    ? (JSON.parse(map.get("snapshots.json")!) as RemoteSnapshotsFile)
    : { portfolios: empty.portfolios, trackedAssets: [], valuations: [] };
  const creditCardsData = map.has("credit-cards.json")
    ? (JSON.parse(map.get("credit-cards.json")!) as RemoteCreditCardsFile)
    : { creditCards: [] };

  const transactions: Transaction[] = [];
  for (const [path, text] of map) {
    if (path.startsWith("transactions/") && path.endsWith(".json")) {
      const arr = JSON.parse(text) as Transaction[];
      if (Array.isArray(arr)) transactions.push(...arr);
    }
  }

  return migrateEquityAccounts({
    version: 1,
    currencies: meta.currencies ?? empty.currencies,
    assetGroups: accountsData.assetGroups ?? empty.assetGroups,
    accounts: accountsData.accounts ?? empty.accounts,
    categories: categoriesData.categories ?? empty.categories,
    transactions,
    portfolios: snapshotsData.portfolios ?? empty.portfolios,
    trackedAssets: snapshotsData.trackedAssets ?? [],
    valuations: snapshotsData.valuations ?? [],
    creditCards: creditCardsData.creditCards ?? [],
    settings: {
      ...empty.settings,
      ...meta.settings,
      lastModifiedAt: meta.exportedAt ?? Date.now(),
    },
  });
}

async function commitDbToGitHub(
  doc: FinDb,
  repo: string,
  branch: string,
  token: string,
  existingHead: { commitSha: string; treeSha: string; tree: TreeEntry[] } | null,
  commitMessage: string,
  onProgress?: (p: GitHubProgress) => void,
): Promise<string> {
  onProgress?.({ stage: "preparing" });
  const desiredFiles = serializeDbFiles(doc);

  let head = existingHead;
  if (!head) {
    const metaJson = desiredFiles.get("meta.json")!;
    await ghJson(`${GH_API}/repos/${repo}/contents/meta.json`, token, {
      method: "PUT",
      body: JSON.stringify({
        message: "Initialize Finalyzer backup",
        content: encodeBase64Utf8(metaJson),
        branch,
      }),
    });
    head = await getBranchHead(repo, branch, token);
    if (!head) throw new Error(`Could not read branch '${branch}' after initialization`);
  }

  const remoteBlobSha = new Map<string, string>();
  for (const e of head.tree) {
    if (e.type === "blob" && e.sha) remoteBlobSha.set(e.path, e.sha);
  }

  // Only upload files whose SHA-1 actually changed
  const toUpload: Array<{ path: string; content: string }> = [];
  for (const [path, content] of desiredFiles) {
    const localSha = await gitBlobSha1(content);
    if (localSha && remoteBlobSha.get(path) === localSha) continue;
    toUpload.push({ path, content });
  }

  // Delete obsolete year shards if any year lost all transactions
  const toDelete: string[] = [];
  for (const [path] of remoteBlobSha) {
    if (path.startsWith("transactions/") && path.endsWith(".json") && !desiredFiles.has(path)) {
      toDelete.push(path);
    }
  }

  if (toUpload.length === 0 && toDelete.length === 0) {
    return head.commitSha;
  }

  let done = 0;
  onProgress?.({ stage: "uploading", done: 0, total: toUpload.length });

  const uploadedEntries = await runPool(toUpload, BLOB_CONCURRENCY, async ({ path, content }) => {
    const { data: blob } = await ghJson<{ sha: string }>(
      `${GH_API}/repos/${repo}/git/blobs`,
      token,
      {
        method: "POST",
        body: JSON.stringify({ content, encoding: "utf-8" }),
      },
    );
    done++;
    onProgress?.({ stage: "uploading", done, total: toUpload.length });
    return { path, mode: "100644", type: "blob", sha: blob.sha } satisfies TreeEntry;
  });

  onProgress?.({ stage: "committing" });
  const treeEntries: TreeEntry[] = [
    ...uploadedEntries,
    ...toDelete.map((path): TreeEntry => ({ path, mode: "100644", type: "blob", sha: null })),
  ];

  const { data: newTree } = await ghJson<{ sha: string }>(
    `${GH_API}/repos/${repo}/git/trees`,
    token,
    {
      method: "POST",
      body: JSON.stringify({ base_tree: head.treeSha, tree: treeEntries }),
    },
  );

  const { data: newCommit } = await ghJson<{ sha: string }>(
    `${GH_API}/repos/${repo}/git/commits`,
    token,
    {
      method: "POST",
      body: JSON.stringify({
        message: commitMessage,
        tree: newTree.sha,
        parents: [head.commitSha],
      }),
    },
  );

  await ghJson(`${GH_API}/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, token, {
    method: "PATCH",
    body: JSON.stringify({ sha: newCommit.sha, force: false }),
  });
  if (head.commitSha && head.commitSha !== newCommit.sha) {
    supersededShas.add(head.commitSha);
  }

  return newCommit.sha;
}

/**
 * Git pull + LWW auto-merge (triggered on swipe-down Pull-to-Refresh or Refresh button).
 * - Fetches remote HEAD.
 * - If remote changed, fetches remote DB and runs `mergeDb(local, remote)`.
 * - Saves merged DB locally immediately.
 * - If local had edits not yet on remote, pushes the merged commit back to remote.
 */
export async function pullFromGitHub(onProgress?: (p: GitHubProgress) => void): Promise<PullResult> {
  if (inFlight) {
    return { status: "up_to_date", remoteChanges: 0, localPushed: 0, message: "Sync already in progress" };
  }
  clearDebounce();
  inFlight = true;

  let result: PullResult = { status: "up_to_date", remoteChanges: 0, localPushed: 0, message: "Up to date" };
  let thrown: unknown = null;
  let reschedule = false;
  const run = (async () => {
    let cfg: AppSettings["github"] | undefined;
    try {
      const doc = await loadDb();
      cfg = doc.settings.github;
      if (!cfg?.connected || !cfg.repo) {
        throw new Error("Connect GitHub sync in Settings first");
      }
      const token = await getToken();
      if (!token) {
        throw new Error("GitHub token missing: reconnect in Settings");
      }

      const repo = cfg.repo;
      const branch = cfg.branch || DEFAULT_GITHUB_BRANCH;
      const pendingLocal = hasPendingGitHubPush(doc);

      emit({
        status: "pulling",
        lastBackupAt: cfg.lastBackupAt,
        lastPullAt: cfg.lastPullAt,
        lastSyncedSha: cfg.lastSyncedSha,
      });

      onProgress?.({ stage: "pulling" });
      const head = await getBranchHead(repo, branch, token);

      // Brand new empty repo: initialize by pushing local state
      if (!head) {
        const liveTxCount = doc.transactions.filter((t) => !t.deletedAt).length;
        const sha = await commitDbToGitHub(
          doc,
          repo,
          branch,
          token,
          null,
          `Init Finalyzer backup (${liveTxCount} tx)`,
          onProgress,
        );
        const now = Date.now();
        await saveSettings({
          github: { ...cfg, lastBackupAt: now, lastPullAt: now, lastSyncedSha: sha },
        });
        emit({ status: "synced", lastBackupAt: now, lastPullAt: now, lastSyncedSha: sha });
        result = {
          status: "initialized",
          remoteChanges: 0,
          localPushed: liveTxCount,
          sha,
          message: "Initialized GitHub backup",
        };
        return;
      }

      if (cfg.lastSyncedSha && head.commitSha !== cfg.lastSyncedSha && supersededShas.has(head.commitSha)) {
        throw new Error("GitHub returned a stale branch ref; try again in a moment");
      }

      // Fast path: remote hasn't moved and no pending local edits
      // (Skip fast path if remote now has credit-cards.json and local has none, e.g. upgrading from an older build)
      const remoteHasCreditCards = head.tree.some((e) => e.type === "blob" && e.path === "credit-cards.json");
      const missingCreditCards = remoteHasCreditCards && (doc.creditCards?.length ?? 0) === 0;
      if (cfg.lastSyncedSha && head.commitSha === cfg.lastSyncedSha && !pendingLocal && !missingCreditCards) {
        const now = Date.now();
        await saveSettings({ github: { ...cfg, lastPullAt: now } });
        emit({
          status: "synced",
          lastBackupAt: cfg.lastBackupAt,
          lastPullAt: now,
          lastSyncedSha: head.commitSha,
        });
        result = {
          status: "up_to_date",
          remoteChanges: 0,
          localPushed: 0,
          sha: head.commitSha,
          message: "Up to date",
        };
        return;
      }

      const remoteDb = await fetchRemoteDb(repo, head, token);
      if (!remoteDb) {
        // Repo exists (e.g. README only) without Finalyzer meta.json yet
        const liveTxCount = doc.transactions.filter((t) => !t.deletedAt).length;
        const sha = await commitDbToGitHub(
          doc,
          repo,
          branch,
          token,
          head,
          `Sync Finalyzer backup (${liveTxCount} tx)`,
          onProgress,
        );
        const now = Date.now();
        await saveSettings({
          github: { ...cfg, lastBackupAt: now, lastPullAt: now, lastSyncedSha: sha },
        });
        emit({ status: "synced", lastBackupAt: now, lastPullAt: now, lastSyncedSha: sha });
        result = {
          status: "initialized",
          remoteChanges: 0,
          localPushed: liveTxCount,
          sha,
          message: "Pushed initial backup to GitHub",
        };
        return;
      }

      // Fresh, untouched device doing its first git pull: adopt remote DB cleanly
      // so default starter accounts/categories are never merged into or pushed to remote.
      const latestBeforeMerge = await loadDb();
      const pendingNow = pendingLocal || hasPendingGitHubPush(latestBeforeMerge);
      const isUntouchedLocal =
        !cfg.lastSyncedSha &&
        !pendingNow &&
        latestBeforeMerge.transactions.length === 0 &&
        latestBeforeMerge.valuations.length === 0 &&
        (latestBeforeMerge.settings.lastModifiedAt ?? 0) === 0;

      if (isUntouchedLocal) {
        const now = Date.now();
        remoteDb.settings.theme = latestBeforeMerge.settings.theme;
        remoteDb.settings.github = {
          ...cfg,
          lastPullAt: now,
          lastBackupAt: now,
          lastSyncedSha: head.commitSha,
        };
        await saveDb(remoteDb, { markDirty: false });
        emit({ status: "synced", lastBackupAt: now, lastPullAt: now, lastSyncedSha: head.commitSha });
        const txCount = remoteDb.transactions.filter((t) => !t.deletedAt).length;
        const valCount = remoteDb.valuations.filter((v) => !v.deletedAt).length;
        result = {
          status: "pulled",
          remoteChanges: txCount + valCount,
          localPushed: 0,
          sha: head.commitSha,
          message: `Pulled ${txCount} tx & ${valCount} snapshots from GitHub`,
        };
        return;
      }

      onProgress?.({ stage: "merging" });
      const uploadStart = Date.now();
      const merged = mergeDb(latestBeforeMerge, remoteDb);
      const now = Date.now();

      let finalSha = head.commitSha;
      let pushed = false;

      if (merged.localChangesToPush > 0 || pendingNow) {
        emit({
          status: "pushing",
          lastBackupAt: cfg.lastBackupAt,
          lastPullAt: now,
          lastSyncedSha: cfg.lastSyncedSha,
        });
        const liveTxCount = merged.db.transactions.filter((t) => !t.deletedAt).length;
        const liveValCount = merged.db.valuations.filter((v) => !v.deletedAt).length;
        try {
          finalSha = await commitDbToGitHub(
            merged.db,
            repo,
            branch,
            token,
            head,
            `Sync: ${liveTxCount} tx, ${liveValCount} snapshots`,
            onProgress,
          );
        } catch (err) {
          if ((err as { status?: number }).status === 422) {
            const latestHead = await getBranchHead(repo, branch, token);
            if (!latestHead) throw err;
            finalSha = await commitDbToGitHub(
              merged.db,
              repo,
              branch,
              token,
              latestHead,
              `Sync: ${liveTxCount} tx, ${liveValCount} snapshots`,
              onProgress,
            );
          } else {
            throw err;
          }
        }
        pushed = true;
      }

      const freshLocal = await loadDb();
      const editedDuringSync = (freshLocal.settings.lastModifiedAt ?? 0) > uploadStart;
      const finalDb = editedDuringSync ? mergeDb(freshLocal, merged.db).db : merged.db;
      finalDb.settings.github = {
        ...cfg,
        lastPullAt: now,
        lastBackupAt: pushed ? (editedDuringSync ? uploadStart : Date.now()) : cfg.lastBackupAt,
        lastSyncedSha: finalSha,
      };
      if (editedDuringSync) {
        finalDb.settings.lastModifiedAt = freshLocal.settings.lastModifiedAt;
        reschedule = true;
      }
      await saveDb(finalDb, { markDirty: false });
      emit({
        status: editedDuringSync ? "pending" : "synced",
        lastBackupAt: finalDb.settings.github.lastBackupAt,
        lastPullAt: now,
        lastSyncedSha: finalSha,
      });

      if (pushed && merged.remoteChanges > 0) {
        result = {
          status: "merged_and_pushed",
          remoteChanges: merged.remoteChanges,
          localPushed: merged.localChangesToPush,
          sha: finalSha,
          message: `Pulled ${merged.remoteChanges} update${merged.remoteChanges === 1 ? "" : "s"} & pushed local edits`,
        };
        return;
      }
      if (pushed) {
        result = {
          status: "merged_and_pushed",
          remoteChanges: 0,
          localPushed: merged.localChangesToPush,
          sha: finalSha,
          message: "Pushed local changes to GitHub",
        };
        return;
      }
      if (merged.remoteChanges > 0) {
        result = {
          status: "pulled",
          remoteChanges: merged.remoteChanges,
          localPushed: 0,
          sha: finalSha,
          message: `Pulled ${merged.remoteChanges} update${merged.remoteChanges === 1 ? "" : "s"} from GitHub`,
        };
        return;
      }
      result = {
        status: "up_to_date",
        remoteChanges: 0,
        localPushed: 0,
        sha: finalSha,
        message: "Up to date",
      };
    } catch (err) {
      thrown = err;
      const msg = err instanceof Error ? err.message : "GitHub pull failed";
      if (cfg?.connected) {
        emit({
          status: "error",
          lastBackupAt: cfg.lastBackupAt,
          lastPullAt: cfg.lastPullAt,
          lastSyncedSha: cfg.lastSyncedSha,
          error: msg,
        });
      }
    } finally {
      inFlight = false;
      activeSync = null;
    }
  })();
  activeSync = run;
  await run;
  if (thrown) throw thrown;
  if (reschedule) {
    await scheduleGitHubAutoBackup();
  }
  return result;
}

/**
 * Push local changes (automatically pulls & merges first if remote moved ahead,
 * so a push never overwrites edits made on another device).
 */
export async function backupToGitHub(onProgress?: (p: GitHubProgress) => void): Promise<PullResult> {
  if (inFlight && activeSync) {
    await activeSync.catch(() => undefined);
    const after = await loadDb();
    if (!hasPendingGitHubPush(after) && state.status === "synced") {
      return {
        status: "up_to_date",
        remoteChanges: 0,
        localPushed: 0,
        sha: after.settings.github?.lastSyncedSha,
        message: "Up to date",
      };
    }
  }
  return pullFromGitHub(onProgress);
}

/**
 * Explicit replace-all restore from GitHub (for fresh device setup or hard reset).
 */
export async function replaceFromGitHub(onProgress?: (p: GitHubProgress) => void): Promise<{
  transactions: number;
  valuations: number;
}> {
  if (inFlight && activeSync) {
    await activeSync.catch(() => undefined);
  }
  if (inFlight) throw new Error("Sync already in progress");
  clearDebounce();
  inFlight = true;

  let restored = { transactions: 0, valuations: 0 };
  let thrown: unknown = null;
  const run = (async () => {
    let cfg: AppSettings["github"] | undefined;
    try {
      const doc = await loadDb();
      cfg = doc.settings.github;
      if (!cfg?.connected || !cfg.repo) throw new Error("GitHub is not connected");
      const token = await getToken();
      if (!token) throw new Error("GitHub token missing: reconnect in Settings");

      const repo = cfg.repo;
      const branch = cfg.branch || DEFAULT_GITHUB_BRANCH;
      emit({ status: "pulling", lastBackupAt: cfg.lastBackupAt, lastPullAt: cfg.lastPullAt, lastSyncedSha: cfg.lastSyncedSha });

      onProgress?.({ stage: "pulling" });
      const head = await getBranchHead(repo, branch, token);
      if (!head) throw new Error(`Branch '${branch}' not found in ${repo}`);
      const remoteDb = await fetchRemoteDb(repo, head, token);
      if (!remoteDb) throw new Error("No Finalyzer backup (meta.json) found in this repository");

      const now = Date.now();
      remoteDb.settings.theme = doc.settings.theme;
      remoteDb.settings.github = {
        ...cfg,
        lastPullAt: now,
        lastBackupAt: now,
        lastSyncedSha: head.commitSha,
      };
      await saveDb(remoteDb, { markDirty: false });
      emit({ status: "synced", lastBackupAt: now, lastPullAt: now, lastSyncedSha: head.commitSha });
      restored = {
        transactions: remoteDb.transactions.filter((t) => !t.deletedAt).length,
        valuations: remoteDb.valuations.filter((v) => !v.deletedAt).length,
      };
    } catch (err) {
      thrown = err;
      const msg = err instanceof Error ? err.message : "Restore failed";
      if (cfg?.connected) {
        emit({ status: "error", lastBackupAt: cfg.lastBackupAt, lastPullAt: cfg.lastPullAt, lastSyncedSha: cfg.lastSyncedSha, error: msg });
      }
    } finally {
      inFlight = false;
      activeSync = null;
    }
  })();
  activeSync = run;
  await run;
  if (thrown) throw thrown;
  return restored;
}

export async function maybeGitHubAutoBackup(): Promise<void> {
  if (inFlight) return;
  const doc = await loadDb();
  if (!doc.settings.github?.connected) {
    emit({ status: "disconnected" });
    return;
  }
  if (!hasPendingGitHubPush(doc)) {
    emit({
      status: "synced",
      lastBackupAt: doc.settings.github.lastBackupAt,
      lastPullAt: doc.settings.github.lastPullAt,
      lastSyncedSha: doc.settings.github.lastSyncedSha,
    });
    return;
  }
  if (inFlight) return;
  clearDebounce();
  try {
    await pullFromGitHub();
  } catch {
    // Error state already emitted by pullFromGitHub
  }
}

async function runSilentSync(): Promise<void> {
  await maybeGitHubAutoBackup();
}

export async function scheduleGitHubAutoBackup(): Promise<void> {
  clearDebounce();
  const doc = await loadDb();
  if (!doc.settings.github?.connected) {
    emit({ status: "disconnected" });
    return;
  }
  if (!hasPendingGitHubPush(doc)) {
    emit({
      status: "synced",
      lastBackupAt: doc.settings.github.lastBackupAt,
      lastPullAt: doc.settings.github.lastPullAt,
      lastSyncedSha: doc.settings.github.lastSyncedSha,
    });
    return;
  }
  if (inFlight) return;
  emit({
    status: "pending",
    lastBackupAt: doc.settings.github.lastBackupAt,
    lastPullAt: doc.settings.github.lastPullAt,
    lastSyncedSha: doc.settings.github.lastSyncedSha,
  });
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void runSilentSync();
  }, AUTO_BACKUP_DEBOUNCE_MS);
}

export function initGitHubAutoBackup(): () => void {
  const unsubDirty = onDbDirty(() => {
    void scheduleGitHubAutoBackup();
  });

  const onOnline = () => {
    void runSilentSync();
  };

  const onVisibility = () => {
    if (typeof document !== "undefined") {
      void runSilentSync();
    }
  };

  const onPageHide = () => {
    void runSilentSync();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", onOnline);
    window.addEventListener("pagehide", onPageHide);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
  }

  void loadDb().then((doc) => {
    if (doc.settings.github?.connected) {
      emit({
        status: hasPendingGitHubPush(doc) ? "pending" : "synced",
        lastBackupAt: doc.settings.github.lastBackupAt,
        lastPullAt: doc.settings.github.lastPullAt,
        lastSyncedSha: doc.settings.github.lastSyncedSha,
      });
      if (hasPendingGitHubPush(doc)) void runSilentSync();
    }
  });

  return () => {
    unsubDirty();
    clearDebounce();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pagehide", onPageHide);
    }
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
  };
}

export async function connectGitHub(
  repoInput: string,
  branchInput: string,
  tokenInput: string,
): Promise<void> {
  const repo = normalizeGitHubRepo(repoInput);
  const branch = branchInput.trim() || DEFAULT_GITHUB_BRANCH;
  const token = tokenInput.trim();
  if (!token) throw new Error("Personal access token is required");

  const { data } = await ghJson<{
    full_name: string;
    permissions?: { push?: boolean };
  }>(`${GH_API}/repos/${repo}`, token);

  if (data.permissions && data.permissions.push === false) {
    throw new Error("Token needs Contents: Read and write permission on this repository");
  }

  await setToken(token);
  const doc = await loadDb();
  const sameRepo = doc.settings.github?.repo === data.full_name;
  const nextCfg = {
    connected: true,
    repo: data.full_name,
    branch,
    connectedAt: Date.now(),
    lastBackupAt: sameRepo ? doc.settings.github?.lastBackupAt : undefined,
    lastPullAt: sameRepo ? doc.settings.github?.lastPullAt : undefined,
    lastSyncedSha: sameRepo ? doc.settings.github?.lastSyncedSha : undefined,
  };
  await saveSettings({ github: nextCfg });
  emit({
    status: "synced",
    lastBackupAt: nextCfg.lastBackupAt,
    lastPullAt: nextCfg.lastPullAt,
    lastSyncedSha: nextCfg.lastSyncedSha,
  });
}

export async function disconnectGitHub(): Promise<void> {
  clearDebounce();
  await clearToken();
  const doc = await loadDb();
  await saveSettings({
    github: {
      connected: false,
      repo: doc.settings.github?.repo ?? DEFAULT_GITHUB_REPO,
      branch: doc.settings.github?.branch ?? DEFAULT_GITHUB_BRANCH,
      lastBackupAt: doc.settings.github?.lastBackupAt,
      lastPullAt: doc.settings.github?.lastPullAt,
      lastSyncedSha: doc.settings.github?.lastSyncedSha,
    },
  });
  emit({ status: "disconnected" });
}
