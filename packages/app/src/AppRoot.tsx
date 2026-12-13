import { useEffect, useState, useSyncExternalStore } from "react";
import {
  BookOpen,
  Wallet,
  BarChart3,
  TrendingUp,
  Flame,
  Settings,
  RefreshCw,
} from "lucide-react";
import { loadDb, useDb } from "./data/db";
import {
  getGitHubSyncState,
  initGitHubAutoBackup,
  pullFromGitHub,
  subscribeGitHubSync,
} from "./data/github";
import { PullToRefresh } from "./components/PullToRefresh";
import { LedgerScreen } from "./screens/LedgerScreen";
import { AccountsScreen } from "./screens/AccountsScreen";
import { AccountingScreen } from "./screens/AccountingScreen";
import { NetWorthScreen } from "./screens/NetWorthScreen";
import { FireScreen } from "./screens/FireScreen";
import { SettingsScreen } from "./screens/SettingsScreen";

type TabId = "ledger" | "accounts" | "accounting" | "networth" | "fire" | "settings";

const TAB_TITLES: Record<TabId, string> = {
  ledger: "Ledger",
  accounts: "Accounts & Snapshots",
  accounting: "Accounting",
  networth: "Net Worth",
  fire: "FIRE Simulator",
  settings: "Settings",
};

export function AppRoot() {
  const db = useDb();
  const sync = useSyncExternalStore(subscribeGitHubSync, getGitHubSyncState, getGitHubSyncState);
  const [tab, setTab] = useState<TabId>("ledger");
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3200);
  };

  useEffect(() => {
    void loadDb();
    const stopGitHub = initGitHubAutoBackup();
    return () => stopGitHub();
  }, []);

  useEffect(() => {
    const mode = db?.settings.theme ?? "system";
    const prefersDark =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    const resolved = mode === "system" ? (prefersDark ? "dark" : "light") : mode;
    document.documentElement.dataset.theme = resolved;
  }, [db?.settings.theme]);

  const handleGitPull = async () => {
    if (!db?.settings.github?.connected) {
      showToast("Connect GitHub sync in Settings to pull updates");
      return;
    }
    try {
      const res = await pullFromGitHub();
      showToast(res.message);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Git pull failed");
    }
  };

  if (!db) {
    return (
      <div className="app-shell">
        <div className="loading-screen">Loading Finalyzer…</div>
      </div>
    );
  }

  const isSyncing = sync.status === "pulling" || sync.status === "pushing";

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="top-bar-left">
          <span className="brand-dot" aria-hidden="true" />
          <h1>{TAB_TITLES[tab]}</h1>
        </div>
        <div className="top-bar-right">
          {db.settings.github?.connected && (
            <button
              type="button"
              className={`sync-pill ${sync.status}`}
              onClick={() => void handleGitPull()}
              disabled={isSyncing}
              title="Git pull & merge from GitHub"
            >
              <RefreshCw size={13} className={isSyncing ? "spin-icon" : ""} />
              <span>
                {sync.status === "pulling"
                  ? "Pulling"
                  : sync.status === "pushing"
                    ? "Pushing"
                    : sync.status === "pending"
                      ? "Pending"
                      : sync.status === "error"
                        ? "Sync err"
                        : "Git sync"}
              </span>
            </button>
          )}
          <button
            type="button"
            className={`icon-btn ${tab === "settings" ? "active" : ""}`}
            onClick={() => setTab((cur) => (cur === "settings" ? "ledger" : "settings"))}
            aria-label="Settings"
          >
            <Settings size={20} />
          </button>
        </div>
      </header>

      {toast && <div className="toast-banner" role="status">{toast}</div>}

      <main className="main-content">
        <PullToRefresh onRefresh={handleGitPull} disabled={isSyncing}>
          {tab === "ledger" && <LedgerScreen db={db} />}
          {tab === "accounts" && <AccountsScreen db={db} />}
          {tab === "accounting" && <AccountingScreen db={db} />}
          {tab === "networth" && <NetWorthScreen db={db} />}
          {tab === "fire" && <FireScreen db={db} />}
          {tab === "settings" && <SettingsScreen db={db} onToast={showToast} />}
        </PullToRefresh>
      </main>

      <nav className="bottom-nav" aria-label="Primary navigation">
        {(
          [
            ["ledger", "Ledger", BookOpen],
            ["accounts", "Accounts", Wallet],
            ["accounting", "Report", BarChart3],
            ["networth", "Net Worth", TrendingUp],
            ["fire", "FIRE", Flame],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            className={`nav-btn ${tab === id ? "active" : ""}`}
            onClick={() => setTab(id)}
          >
            <Icon size={20} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
