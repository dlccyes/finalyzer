import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  BookOpen,
  Wallet,
  CreditCard,
  BarChart3,
  TrendingUp,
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
import { pushBackHandler } from "./utils/backStack";
import { getPlatform, type UpdateCheckResult } from "./platform";
import { PullToRefresh } from "./components/PullToRefresh";
import { SubTabs } from "./components/SubTabs";
import { UpdateModal } from "./components/UpdateModal";
import { LedgerScreen } from "./screens/LedgerScreen";
import { AccountsScreen } from "./screens/AccountsScreen";
import { CardsScreen } from "./screens/CardsScreen";
import { PointsScreen } from "./screens/PointsScreen";
import { AccountingScreen } from "./screens/AccountingScreen";
import { NetWorthScreen } from "./screens/NetWorthScreen";
import { FireScreen } from "./screens/FireScreen";
import { SettingsScreen } from "./screens/SettingsScreen";

type TabId = "ledger" | "accounts" | "cards" | "accounting" | "networth" | "settings";

const TAB_TITLES: Record<TabId, string> = {
  ledger: "Ledger",
  accounts: "Accounts",
  cards: "Cards",
  accounting: "Stats & Report",
  networth: "Net Worth",
  settings: "Settings",
};

export function AppRoot() {
  const db = useDb();
  const sync = useSyncExternalStore(subscribeGitHubSync, getGitHubSyncState, getGitHubSyncState);
  const [tab, setTab] = useState<TabId>("ledger");
  const [tabResetSeq, setTabResetSeq] = useState(0);
  const [openNewTxSeq, setOpenNewTxSeq] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const dismissedBuildRef = useRef<number>(0);
  const lastUpdateCheckRef = useRef<number>(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const tabHistoryRef = useRef<TabId[]>(["ledger"]);
  const lastBackExitAttempt = useRef<number>(0);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2400);
  };

  const navigateTab = (next: TabId) => {
    if (next === tab) {
      // Pressing the active tab resets it to its initial default view and jumps to top
      setTabResetSeq((n) => n + 1);
      scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
      return;
    }
    const hist = tabHistoryRef.current;
    if (next === "ledger") {
      tabHistoryRef.current = ["ledger"];
    } else if (hist[hist.length - 1] !== next) {
      tabHistoryRef.current = [...hist.slice(-10), next];
    }
    setTab(next);
    scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  };

  const checkForAppUpdate = async (force = false) => {
    const updater = getPlatform().updater;
    if (!updater) return;
    const now = Date.now();
    if (!force && now - lastUpdateCheckRef.current < 5 * 60_000) return;
    lastUpdateCheckRef.current = now;
    try {
      const res = await updater.checkForUpdate();
      if (res.available && (force || res.latestBuild > dismissedBuildRef.current)) {
        setUpdateInfo(res);
      }
    } catch {
      // Silent background check failure (e.g. offline)
    }
  };

  const consumeOpenNewTx = useCallback(() => {
    setOpenNewTxSeq(0);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadDb();
    const stopGitHub = initGitHubAutoBackup();
    const platform = getPlatform();
    void platform.updater?.notifyAppReady?.();

    const triggerQuickAction = (action: string) => {
      if (action === "add_transaction") {
        tabHistoryRef.current = ["ledger"];
        setTab("ledger");
        setOpenNewTxSeq((n) => n + 1);
        scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
      }
    };
    const unsubscribeQuickActions = platform.quickActions?.subscribe(triggerQuickAction);
    void platform.quickActions?.consumePending().then((pending) => {
      if (!cancelled && pending) triggerQuickAction(pending);
    });

    const timer = window.setTimeout(() => {
      void checkForAppUpdate(false);
    }, 1500);
    const onVisible = () => {
      if (!document.hidden) void checkForAppUpdate(false);
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      unsubscribeQuickActions?.();
      stopGitHub();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // #5: Root Android back handler — navigate tab history back to Ledger; double-press to exit
  useEffect(() => {
    return pushBackHandler(() => {
      const hist = tabHistoryRef.current;
      if (hist.length > 1) {
        const nextHist = hist.slice(0, -1);
        tabHistoryRef.current = nextHist;
        setTab(nextHist[nextHist.length - 1]);
        scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
        return true;
      }
      if (tab !== "ledger") {
        tabHistoryRef.current = ["ledger"];
        setTab("ledger");
        scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
        return true;
      }
      const now = Date.now();
      if (now - lastBackExitAttempt.current < 2000) {
        return false; // Let Android exit app
      }
      lastBackExitAttempt.current = now;
      showToast("Press back again to exit");
      return true;
    });
  }, [tab]);

  useEffect(() => {
    const mode = db?.settings.theme ?? "system";
    const prefersDark =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    const resolved = mode === "system" ? (prefersDark ? "dark" : "light") : mode;
    document.documentElement.dataset.theme = resolved;
  }, [db?.settings.theme]);

  const handleGitPull = async () => {
    // Also check for in-app updates whenever pulling to refresh
    const updateCheckPromise = checkForAppUpdate(true);
    if (!db?.settings.github?.connected) {
      await updateCheckPromise;
      showToast("Connect GitHub sync in Settings to pull data");
      return;
    }
    try {
      const [res] = await Promise.all([pullFromGitHub(), updateCheckPromise]);
      showToast(res.message);
    } catch (err) {
      await updateCheckPromise;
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
            onClick={() => navigateTab(tab === "settings" ? "ledger" : "settings")}
            aria-label="Settings"
          >
            <Settings size={20} />
          </button>
        </div>
      </header>

      {toast && <div className="toast-banner" role="status">{toast}</div>}

      <main className="main-content">
        <PullToRefresh scrollRef={scrollRef} onRefresh={handleGitPull} disabled={isSyncing}>
          {tab === "ledger" && (
            <LedgerScreen
              key={`ledger-${tabResetSeq}`}
              db={db}
              onToast={showToast}
              openNewTxSeq={openNewTxSeq}
              onConsumeOpenNewTx={consumeOpenNewTx}
            />
          )}
          {tab === "accounts" && <AccountsScreen key={`accounts-${tabResetSeq}`} db={db} />}
          {tab === "cards" && (
            <SubTabs
              key={`cards-${tabResetSeq}`}
              label="Cards"
              tabs={[
                { id: "credits", label: "Credits", content: <CardsScreen db={db} /> },
                { id: "points", label: "Points", content: <PointsScreen db={db} /> },
              ]}
            />
          )}
          {tab === "accounting" && <AccountingScreen key={`accounting-${tabResetSeq}`} db={db} />}
          {tab === "networth" && (
            <SubTabs
              key={`networth-${tabResetSeq}`}
              label="Net Worth"
              tabs={[
                { id: "networth", label: "Net Worth", content: <NetWorthScreen db={db} /> },
                { id: "fire", label: "FIRE", content: <FireScreen db={db} /> },
              ]}
            />
          )}
          {tab === "settings" && (
            <SettingsScreen
              key={`settings-${tabResetSeq}`}
              db={db}
              onToast={showToast}
              onOfferUpdate={(info) => setUpdateInfo(info)}
            />
          )}
        </PullToRefresh>
      </main>

      {updateInfo && (
        <UpdateModal
          info={updateInfo}
          onClose={() => {
            dismissedBuildRef.current = updateInfo.latestBuild;
            setUpdateInfo(null);
          }}
        />
      )}

      <nav className="bottom-nav" aria-label="Primary navigation">
        {(
          [
            ["ledger", "Trans.", BookOpen],
            ["accounting", "Stats", BarChart3],
            ["accounts", "Accounts", Wallet],
            ["cards", "Cards", CreditCard],
            ["networth", "Net Worth", TrendingUp],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            className={`nav-btn ${tab === id ? "active" : ""}`}
            onClick={() => navigateTab(id)}
          >
            <Icon size={20} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
