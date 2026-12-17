import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { RefreshCw, Upload, Download, Github, Layers, Tags, ChevronRight, SlidersHorizontal, Users, UserCheck } from "lucide-react";
import { resolveCustomGroups, resolveDefaultGroupName, resolveOwners, type CategoryKind, type FinDb, type ThemeMode } from "@finalyzer/core";
import { clearAllLocalData, saveSettings } from "../data/db";
import { AccountGroupManagerSheet } from "../components/AccountGroupManagerSheet";
import { CategoryManagerPanel } from "../components/CategoryManagerSheet";
import { GroupManagerSheet } from "../components/GroupManagerSheet";
import { OwnerManagerSheet } from "../components/OwnerManagerSheet";
import { SmoothingRulesSheet } from "../components/SmoothingRulesSheet";
import {
  backupToGitHub,
  connectGitHub,
  DEFAULT_GITHUB_BRANCH,
  DEFAULT_GITHUB_REPO,
  disconnectGitHub,
  getGitHubSyncState,
  pullFromGitHub,
  replaceFromGitHub,
  subscribeGitHubSync,
  type GitHubProgress,
} from "../data/github";
import {
  exportLocalBackup,
  importLocalBackup,
  importMmbakBytes,
  importTrackMyStatsFile,
} from "../data/importExport";
import { DEFAULT_APK_URL, getPlatform, type UpdateCheckResult } from "../platform";

interface SettingsScreenProps {
  db: FinDb;
  onToast: (msg: string) => void;
  onOfferUpdate?: (info: UpdateCheckResult) => void;
}

function progressText(p: GitHubProgress | null): string {
  if (!p) return "";
  if (p.stage === "connecting") return "Connecting…";
  if (p.stage === "pulling") return "Pulling…";
  if (p.stage === "merging") return "Merging…";
  if (p.stage === "preparing") return "Preparing…";
  if (p.stage === "uploading") return `Uploading ${p.done}/${p.total}…`;
  if (p.stage === "committing") return "Committing…";
  return "Syncing…";
}

export function SettingsScreen({ db, onToast, onOfferUpdate }: SettingsScreenProps) {
  const sync = useSyncExternalStore(subscribeGitHubSync, getGitHubSyncState, getGitHubSyncState);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<GitHubProgress | null>(null);
  const [installedBuild, setInstalledBuild] = useState<{ build: number; nativeVersion: number; isOta: boolean } | null>(null);

  useEffect(() => {
    void getPlatform().updater?.getCurrentBuild().then(setInstalledBuild).catch(() => {});
  }, []);

  const [ghRepo, setGhRepo] = useState(db.settings.github?.repo ?? DEFAULT_GITHUB_REPO);
  const [ghBranch, setGhBranch] = useState(db.settings.github?.branch ?? DEFAULT_GITHUB_BRANCH);
  const [ghToken, setGhToken] = useState("");
  const [manageGroupsOpen, setManageGroupsOpen] = useState(false);
  const [manageOwnersOpen, setManageOwnersOpen] = useState(false);
  const [manageTxGroupsOpen, setManageTxGroupsOpen] = useState(false);
  const [manageCatsKind, setManageCatsKind] = useState<CategoryKind | null>(null);
  const [manageSmoothingOpen, setManageSmoothingOpen] = useState(false);

  // Profile, owners & custom groups
  const owners = useMemo(() => resolveOwners(db), [db]);
  const customGroups = useMemo(() => resolveCustomGroups(db), [db]);
  const defaultGroupName = useMemo(
    () => resolveDefaultGroupName(db.settings.groupRules),
    [db.settings.groupRules],
  );
  const [birthday, setBirthday] = useState(db.settings.simulatorProfile.birthday);

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    try {
      const msg = await fn();
      if (msg) onToast(msg);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Operation failed");
    } finally {
      setProgress(null);
      setBusy(false);
    }
  };

  const ghConnected = db.settings.github?.connected ?? false;
  const apkUrl = getPlatform().apkUrl ?? DEFAULT_APK_URL;

  return (
    <div className="page-pad">
      {/* Configuration (Realbyte Money Manager parity: direct access to Account Types & Categories) */}
      <section className="card section-card">
        <h3>Configuration</h3>
        <div className="settings-nav-list">
          <button type="button" className="settings-nav-row" onClick={() => setManageGroupsOpen(true)}>
            <span className="settings-nav-icon"><Layers size={18} /></span>
            <span className="settings-nav-text">
              <strong>Accounts &amp; Groups</strong>
              <span className="muted-sm">
                {db.accounts.filter((a) => !a.deletedAt && a.status !== "deleted").length} accounts ·{" "}
                {db.assetGroups.filter((g) => !g.deletedAt).length} groups · add, edit, hide, reorder
              </span>
            </span>
            <ChevronRight size={17} className="picker-trigger-chev" />
          </button>
          <button type="button" className="settings-nav-row" onClick={() => setManageOwnersOpen(true)}>
            <span className="settings-nav-icon"><UserCheck size={18} /></span>
            <span className="settings-nav-text">
              <strong>Owners</strong>
              <span className="muted-sm">
                {owners.length > 1
                  ? `${owners.slice(1).map((o, i) => `${i + 1}. ${o.name}`).join(" → ")} → else ${owners[0].name}`
                  : `All accounts & snapshots → ${owners[0].name}`}
              </span>
            </span>
            <ChevronRight size={17} className="picker-trigger-chev" />
          </button>
          <button type="button" className="settings-nav-row" onClick={() => setManageCatsKind("expense")}>
            <span className="settings-nav-icon"><Tags size={18} /></span>
            <span className="settings-nav-text">
              <strong>Expense Categories &amp; Subcategories</strong>
              <span className="muted-sm">
                {db.categories.filter((c) => !c.deletedAt && c.type === "expense" && !c.parentId).length} categories ·{" "}
                {db.categories.filter((c) => !c.deletedAt && c.type === "expense" && Boolean(c.parentId)).length} subcategories
              </span>
            </span>
            <ChevronRight size={17} className="picker-trigger-chev" />
          </button>
          <button type="button" className="settings-nav-row" onClick={() => setManageCatsKind("income")}>
            <span className="settings-nav-icon"><Tags size={18} /></span>
            <span className="settings-nav-text">
              <strong>Income Categories &amp; Subcategories</strong>
              <span className="muted-sm">
                {db.categories.filter((c) => !c.deletedAt && c.type === "income" && !c.parentId).length} categories ·{" "}
                {db.categories.filter((c) => !c.deletedAt && c.type === "income" && Boolean(c.parentId)).length} subcategories
              </span>
            </span>
            <ChevronRight size={17} className="picker-trigger-chev" />
          </button>
          <button type="button" className="settings-nav-row" onClick={() => setManageSmoothingOpen(true)}>
            <span className="settings-nav-icon"><SlidersHorizontal size={18} /></span>
            <span className="settings-nav-text">
              <strong>Expense Smoothing Rules</strong>
              <span className="muted-sm">
                {db.settings.smoothingRules.length} rule{db.settings.smoothingRules.length === 1 ? "" : "s"} · spread lumpy expenses across months
              </span>
            </span>
            <ChevronRight size={17} className="picker-trigger-chev" />
          </button>
        </div>
      </section>

      {/* GitHub Sync */}
      <section className="card section-card">
        <div className="section-head">
          <h3><Github size={17} className="inline-icon" /> GitHub Backup &amp; Sync</h3>
          {ghConnected && (
            <span className={`sync-badge ${sync.status}`}>
              {sync.status === "synced"
                ? "Synced"
                : sync.status === "pending"
                  ? "Pending push"
                  : sync.status === "pulling"
                    ? "Pulling…"
                    : sync.status === "pushing"
                      ? "Pushing…"
                      : sync.status === "error"
                        ? "Error"
                        : "Connected"}
            </span>
          )}
        </div>

        {!ghConnected ? (
          <div className="stack-form">
            <div className="field-grid-2">
              <div className="field-row">
                <label>Private Data Repository</label>
                <input
                  type="text"
                  placeholder="dlccyes/finalyzer-data"
                  value={ghRepo}
                  onChange={(e) => setGhRepo(e.target.value)}
                  disabled={busy}
                />
              </div>
              <div className="field-row">
                <label>Branch</label>
                <input
                  type="text"
                  placeholder="main"
                  value={ghBranch}
                  onChange={(e) => setGhBranch(e.target.value)}
                  disabled={busy}
                />
              </div>
            </div>
            <div className="field-row">
              <label>Fine-grained PAT (Contents: Read &amp; write)</label>
              <input
                type="password"
                autoComplete="off"
                placeholder="github_pat_..."
                value={ghToken}
                onChange={(e) => setGhToken(e.target.value)}
                disabled={busy}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !ghRepo.trim() || !ghToken.trim()}
              onClick={() =>
                run(async () => {
                  await connectGitHub(ghRepo, ghBranch, ghToken);
                  setGhToken("");
                  return "Connected to GitHub";
                })
              }
            >
              Connect GitHub
            </button>
            <p className="muted-sm">
              Create a{" "}
              <a
                href="https://github.com/settings/personal-access-tokens/new"
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (getPlatform().isNative) {
                    e.preventDefault();
                    void getPlatform().openExternal("https://github.com/settings/personal-access-tokens/new");
                  }
                }}
              >
                fine-grained PAT
              </a>{" "}
              scoped only to your private data repo with <strong>Contents: Read and write</strong>. Stored only on this device.
            </p>
          </div>
        ) : (
          <div className="stack-form">
            <p className="muted-sm">
              Repo: <code>{db.settings.github?.repo}</code> ({db.settings.github?.branch || DEFAULT_GITHUB_BRANCH})
              {db.settings.github?.lastSyncedSha && (
                <> · HEAD <code>{db.settings.github.lastSyncedSha.slice(0, 7)}</code></>
              )}
            </p>
            <div className="btn-row wrap">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const res = await pullFromGitHub(setProgress);
                    return res.message;
                  })
                }
              >
                <RefreshCw size={15} /> {progress ? progressText(progress) : "Git Pull & Merge Now"}
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const res = await backupToGitHub(setProgress);
                    return res.message;
                  })
                }
              >
                Push Backup
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => {
                  if (!confirm("Overwrite ALL local data with the latest GitHub commit?")) return;
                  void run(async () => {
                    const r = await replaceFromGitHub(setProgress);
                    return `Replaced from GitHub (${r.transactions} tx, ${r.valuations} snapshots)`;
                  });
                }}
              >
                Replace Local
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await disconnectGitHub();
                    return "Disconnected GitHub";
                  })
                }
              >
                Disconnect
              </button>
            </div>
            {sync.error && <div className="alert-error">{sync.error}</div>}
            <p className="muted-sm">
              Swipe down on any tab to run <strong>git pull</strong> (auto-merges remote commits with local edits by record ID &amp; timestamp). Edits also auto-push after 8 seconds. Transactions are sharded by year under <code>transactions/YYYY.json</code>.
            </p>
          </div>
        )}
      </section>

      {/* Importers: Money Manager .mmbak, TrackMyStats JSON, Finalyzer JSON */}
      <section className="card section-card">
        <h3>Import &amp; Export</h3>
        <div className="btn-row wrap">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const picked = await getPlatform().pickBinaryFile(".mmbak,.db,.sqlite");
                if (!picked) return;
                const replace = confirm(
                  `Import "${picked.name}"?\n\nOK = Replace Money Manager accounts/transactions\nCancel = Merge with existing data`,
                );
                const r = await importMmbakBytes(picked.bytes, replace ? "replace" : "merge");
                return `Imported .mmbak: ${r.transactions} tx, ${r.accounts} accounts, ${r.categories} categories`;
              })
            }
          >
            <Upload size={15} /> Import Money Manager (.mmbak)
          </button>

          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const picked = await getPlatform().pickTextFile(".json,application/json");
                if (!picked) return;
                const replace = confirm(
                  `Import TrackMyStats "${picked.name}"?\n\nOK = Replace snapshots\nCancel = Merge with existing snapshots`,
                );
                const r = await importTrackMyStatsFile(picked.text, replace ? "replace" : "merge");
                return `Imported TrackMyStats: ${r.assets} assets, ${r.valuations} snapshots`;
              })
            }
          >
            <Upload size={15} /> Import TrackMyStats (.json)
          </button>

          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await exportLocalBackup();
                return "Exported Finalyzer JSON backup";
              })
            }
          >
            <Download size={15} /> Export JSON
          </button>

          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const picked = await getPlatform().pickTextFile(".json,application/json");
                if (!picked) return;
                const replace = confirm("Replace all local data? (Cancel to merge)");
                const r = await importLocalBackup(picked.text, replace ? "replace" : "merge");
                return `Restored: ${r.transactions} tx, ${r.valuations} snapshots`;
              })
            }
          >
            Import Finalyzer JSON
          </button>
        </div>
        <p className="muted-sm" style={{ marginTop: 8 }}>
          Imports run 100% locally on-device (SQLite WASM for <code>.mmbak</code>). Re-importing merges idempotently by native UID.
        </p>
      </section>

      {/* Theme & Profile */}
      <section className="card section-card">
        <h3>Appearance &amp; Profile</h3>
        <div className="field-row">
          <label>Theme</label>
          <div className="seg-tabs">
            {(["system", "light", "dark"] as ThemeMode[]).map((t) => (
              <button
                key={t}
                type="button"
                className={db.settings.theme === t ? "active" : ""}
                onClick={() => void saveSettings({ theme: t })}
              >
                {t.charAt(0).toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <div className="field-row" style={{ marginTop: 12 }}>
          <label>Birthday (for FIRE simulator age)</label>
          <div className="inline-form">
            <input type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} />
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                run(async () => {
                  await saveSettings(
                    { simulatorProfile: { ...db.settings.simulatorProfile, birthday } },
                    { markDirty: true, touchSettings: true },
                  );
                  return "Saved birthday";
                })
              }
            >
              Save
            </button>
          </div>
        </div>
      </section>

      {/* Group Classification */}
      <section className="card section-card">
        <h3>Transaction Groups</h3>
        <div className="settings-nav-list">
          <button type="button" className="settings-nav-row" onClick={() => setManageTxGroupsOpen(true)}>
            <span className="settings-nav-icon"><Users size={18} /></span>
            <span className="settings-nav-text">
              <strong>Ordered Groups &amp; Fallback</strong>
              <span className="muted-sm">
                {customGroups.length > 0
                  ? `${customGroups.map((g, i) => `${i + 1}. ${g.name}`).join(" → ")} → else ${defaultGroupName}`
                  : `All entries → ${defaultGroupName}`}
              </span>
            </span>
            <ChevronRight size={17} className="muted-icon" />
          </button>
        </div>
      </section>

      {/* Android App & In-App Updates */}
      {(apkUrl || getPlatform().updater) && (
        <section className="card section-card">
          <div className="section-head">
            <h3>Android App &amp; Updates</h3>
            {installedBuild && (
              <span className="badge">
                Build #{installedBuild.build}
                {installedBuild.isOta ? " (OTA)" : ""}
              </span>
            )}
          </div>
          <div className="btn-row wrap">
            {getPlatform().updater && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const res = await getPlatform().updater!.checkForUpdate();
                    if (res.available) {
                      onOfferUpdate?.(res);
                      return;
                    }
                    return `Up to date (Build #${res.currentBuild})`;
                  })
                }
              >
                <RefreshCw size={15} /> Check for Updates
              </button>
            )}
            {apkUrl && (
              <a
                className="btn btn-ghost"
                href={apkUrl}
                download
                onClick={(e) => {
                  if (getPlatform().isNative) {
                    e.preventDefault();
                    void getPlatform().openExternal(apkUrl);
                  }
                }}
              >
                Download APK manually
              </a>
            )}
          </div>
          <p className="muted-sm" style={{ marginTop: 6 }}>
            Checks for updates automatically on launch. UI changes apply in-app via instant OTA relaunch; native Android updates download the APK in-app.
          </p>
        </section>
      )}

      {/* Danger Zone */}
      <section className="card section-card">
        <h3>Data</h3>
        <p className="muted-sm" style={{ marginBottom: 8 }}>
          Local database: {db.transactions.filter((t) => !t.deletedAt).length} transactions ·{" "}
          {db.accounts.filter((a) => !a.deletedAt).length} accounts ·{" "}
          {db.valuations.filter((v) => !v.deletedAt).length} TrackMyStats snapshots.
        </p>
        <button
          type="button"
          className="btn btn-danger"
          disabled={busy}
          onClick={() => {
            if (!confirm("Remove ALL local transactions, accounts, and snapshots? GitHub connection is preserved.")) return;
            void run(async () => {
              await clearAllLocalData();
              return "Cleared local data";
            });
          }}
        >
          Clear All Local Data
        </button>
      </section>

      {manageGroupsOpen && (
        <AccountGroupManagerSheet db={db} onClose={() => setManageGroupsOpen(false)} />
      )}

      {manageOwnersOpen && (
        <OwnerManagerSheet db={db} onClose={() => setManageOwnersOpen(false)} />
      )}

      {manageCatsKind && (
        <CategoryManagerPanel
          db={db}
          initialKind={manageCatsKind}
          asModal
          onClose={() => setManageCatsKind(null)}
        />
      )}

      {manageTxGroupsOpen && (
        <GroupManagerSheet
          db={db}
          onToast={onToast}
          onClose={() => setManageTxGroupsOpen(false)}
        />
      )}

      {manageSmoothingOpen && (
        <SmoothingRulesSheet
          db={db}
          onToast={onToast}
          onClose={() => setManageSmoothingOpen(false)}
        />
      )}
    </div>
  );
}
