import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, Search, ArrowRightLeft } from "lucide-react";
import {
  classifyTransaction,
  todayIso,
  type FinDb,
  type Transaction,
  type TxGroup,
} from "@finalyzer/core";
import { fmtFullDay, fmtMonth, usd } from "../utils/format";
import { TransactionSheet } from "../components/TransactionSheet";

interface LedgerScreenProps {
  db: FinDb;
}

type ViewMode = "daily" | "calendar" | "search";

function shiftYm(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function LedgerScreen({ db }: LedgerScreenProps) {
  const [ym, setYm] = useState(() => {
    const live = db.transactions.filter((t) => !t.deletedAt);
    if (live.length === 0) return todayIso().slice(0, 7);
    let maxD = "";
    for (const t of live) if (t.date > maxD) maxD = t.date;
    return maxD.slice(0, 7) || todayIso().slice(0, 7);
  });
  const [view, setView] = useState<ViewMode>("daily");
  const [groupFilter, setGroupFilter] = useState<"all" | TxGroup>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [editingTx, setEditingTx] = useState<Transaction | null | "new">(null);

  const accMap = useMemo(() => new Map(db.accounts.map((a) => [a.id, a])), [db.accounts]);
  const catMap = useMemo(() => new Map(db.categories.map((c) => [c.id, c])), [db.categories]);

  const catLabel = (tx: Transaction) => {
    if (tx.type === "transfer") return "Transfer";
    if (tx.type === "adjust_in" || tx.type === "adjust_out") return "Balance Adjust";
    const c = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
    if (!c) return "(Uncategorized)";
    const p = c.parentId ? catMap.get(c.parentId) : undefined;
    return p ? `${p.name} › ${c.name}` : c.name;
  };

  const liveTxs = useMemo(() => {
    return db.transactions
      .filter((t) => !t.deletedAt)
      .filter((t) => {
        if (groupFilter === "all") return true;
        return classifyTransaction(t, accMap, catMap, db.settings.groupRules) === groupFilter;
      });
  }, [db.transactions, db.settings.groupRules, accMap, catMap, groupFilter]);

  const monthTxs = useMemo(() => {
    return liveTxs
      .filter((t) => t.date.startsWith(ym))
      .sort((a, b) => (a.date !== b.date ? (a.date > b.date ? -1 : 1) : b.timestamp - a.timestamp));
  }, [liveTxs, ym]);

  const monthTotals = useMemo(() => {
    let inc = 0;
    let exp = 0;
    for (const t of monthTxs) {
      if (t.type === "income") inc += t.amountMain;
      else if (t.type === "expense") exp += t.amountMain;
    }
    return { inc, exp, net: inc - exp };
  }, [monthTxs]);

  const groupedByDay = useMemo(() => {
    const list = selectedDay && view === "calendar" ? monthTxs.filter((t) => t.date === selectedDay) : monthTxs;
    const map = new Map<string, { date: string; inc: number; exp: number; items: Transaction[] }>();
    for (const t of list) {
      let g = map.get(t.date);
      if (!g) {
        g = { date: t.date, inc: 0, exp: 0, items: [] };
        map.set(t.date, g);
      }
      if (t.type === "income") g.inc += t.amountMain;
      else if (t.type === "expense") g.exp += t.amountMain;
      g.items.push(t);
    }
    return [...map.values()].sort((a, b) => (a.date > b.date ? -1 : 1));
  }, [monthTxs, selectedDay, view]);

  const calendarDays = useMemo(() => {
    const [y, m] = ym.split("-").map(Number);
    const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const totalDays = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const byDate = new Map<string, { inc: number; exp: number; n: number }>();
    for (const t of monthTxs) {
      const e = byDate.get(t.date) ?? { inc: 0, exp: 0, n: 0 };
      if (t.type === "income") e.inc += t.amountMain;
      else if (t.type === "expense") e.exp += t.amountMain;
      e.n++;
      byDate.set(t.date, e);
    }
    const cells: Array<{ iso: string | null; day: number; inc: number; exp: number; n: number }> = [];
    for (let i = 0; i < firstDow; i++) cells.push({ iso: null, day: 0, inc: 0, exp: 0, n: 0 });
    for (let d = 1; d <= totalDays; d++) {
      const iso = `${ym}-${String(d).padStart(2, "0")}`;
      const stats = byDate.get(iso) ?? { inc: 0, exp: 0, n: 0 };
      cells.push({ iso, day: d, ...stats });
    }
    return cells;
  }, [ym, monthTxs]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return liveTxs.slice().sort((a, b) => (a.date > b.date ? -1 : 1)).slice(0, 80);
    return liveTxs
      .filter((t) => {
        const hay = [
          t.date,
          t.note,
          t.memo,
          catLabel(t),
          accMap.get(t.accountId)?.name ?? "",
          t.toAccountId ? accMap.get(t.toAccountId)?.name ?? "" : "",
          String(t.amount),
          String(t.amountMain),
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => (a.date > b.date ? -1 : 1))
      .slice(0, 200);
  }, [liveTxs, searchQuery, accMap, catMap]);

  const renderTxRow = (tx: Transaction) => {
    const accName = accMap.get(tx.accountId)?.name ?? "?";
    const toAccName = tx.toAccountId ? accMap.get(tx.toAccountId)?.name ?? "?" : "";
    const isInc = tx.type === "income" || tx.type === "adjust_in";
    const isExp = tx.type === "expense" || tx.type === "adjust_out";
    const isTransfer = tx.type === "transfer";
    const cls = isInc ? "amt-inc" : isExp ? (tx.amountMain < 0 ? "amt-inc" : "amt-exp") : "amt-xfer";

    return (
      <button key={tx.id} type="button" className="tx-row" onClick={() => setEditingTx(tx)}>
        <div className="tx-left">
          <div className="tx-cat">
            {isTransfer && <ArrowRightLeft size={13} className="inline-icon" />}
            {catLabel(tx)}
          </div>
          <div className="tx-note">{tx.note || (isTransfer ? `${accName} → ${toAccName}` : "(no note)")}</div>
          <div className="tx-sub">
            {isTransfer ? `${accName} → ${toAccName}` : accName}
            {tx.memo ? ` · ${tx.memo}` : ""}
          </div>
        </div>
        <div className={`tx-right ${cls}`}>
          <div className="tx-amt">
            {isInc ? "+" : isExp ? "−" : ""}
            {usd(Math.abs(tx.amountMain))}
          </div>
          {tx.currencyIso !== db.settings.mainCurrencyIso && (
            <div className="tx-native">
              {tx.amount.toLocaleString("en-US")} {tx.currencyIso}
            </div>
          )}
        </div>
      </button>
    );
  };

  return (
    <div className="page-pad">
      <div className="ledger-toolbar">
        <div className="seg-tabs">
          <button type="button" className={view === "daily" ? "active" : ""} onClick={() => setView("daily")}>
            Daily
          </button>
          <button type="button" className={view === "calendar" ? "active" : ""} onClick={() => setView("calendar")}>
            Calendar
          </button>
          <button type="button" className={view === "search" ? "active" : ""} onClick={() => setView("search")}>
            <Search size={14} /> Search
          </button>
        </div>

        <select
          className="compact-select"
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value as "all" | TxGroup)}
          aria-label="Filter group"
        >
          <option value="all">All groups</option>
          <option value="personal">Personal</option>
          <option value="personal_investing">Investing</option>
          <option value="dad">Dad</option>
        </select>
      </div>

      {view !== "search" && (
        <>
          <div className="month-nav card">
            <button type="button" className="icon-btn" onClick={() => { setYm(shiftYm(ym, -1)); setSelectedDay(null); }}>
              <ChevronLeft size={20} />
            </button>
            <div className="month-nav-center">
              <strong>{fmtMonth(ym)}</strong>
              <span className="muted-sm">{monthTxs.length} entries</span>
            </div>
            <button type="button" className="icon-btn" onClick={() => { setYm(shiftYm(ym, 1)); setSelectedDay(null); }}>
              <ChevronRight size={20} />
            </button>
          </div>

          <div className="summary-strip">
            <div className="strip-cell">
              <span className="eyebrow">Income</span>
              <span className="val amt-inc">{usd(monthTotals.inc, 0)}</span>
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Expense</span>
              <span className="val amt-exp">{usd(monthTotals.exp, 0)}</span>
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Net</span>
              <span className={`val ${monthTotals.net >= 0 ? "amt-inc" : "amt-exp"}`}>
                {usd(monthTotals.net, 0)}
              </span>
            </div>
          </div>
        </>
      )}

      {view === "calendar" && (
        <div className="card calendar-card">
          <div className="cal-head">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div className="cal-grid">
            {calendarDays.map((c, idx) =>
              !c.iso ? (
                <div key={`blank-${idx}`} className="cal-cell blank" />
              ) : (
                <button
                  key={c.iso}
                  type="button"
                  className={`cal-cell ${selectedDay === c.iso ? "selected" : ""} ${c.n > 0 ? "has-tx" : ""}`}
                  onClick={() => setSelectedDay(selectedDay === c.iso ? null : c.iso)}
                >
                  <span className="cal-day">{c.day}</span>
                  {c.inc > 0 && <span className="cal-inc">+{Math.round(c.inc)}</span>}
                  {c.exp > 0 && <span className="cal-exp">−{Math.round(c.exp)}</span>}
                </button>
              ),
            )}
          </div>
        </div>
      )}

      {view === "search" ? (
        <div className="card">
          <div className="search-box">
            <Search size={16} />
            <input
              type="search"
              placeholder="Search notes, categories, accounts, dates, amounts…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <p className="muted-sm" style={{ margin: "8px 0" }}>
            Showing {searchResults.length} transaction{searchResults.length === 1 ? "" : "s"}
          </p>
          <div className="tx-list">
            {searchResults.map((tx) => (
              <div key={tx.id}>
                <div className="tx-date-tag">{tx.date}</div>
                {renderTxRow(tx)}
              </div>
            ))}
          </div>
        </div>
      ) : groupedByDay.length === 0 ? (
        <div className="card empty-card">
          <p>No transactions in {selectedDay ? fmtFullDay(selectedDay) : fmtMonth(ym)}.</p>
          <p className="muted-sm">
            Tap <strong>+</strong> to log one, or import a Realbyte Money Manager <code>.mmbak</code> backup in Settings.
          </p>
        </div>
      ) : (
        <div className="day-groups">
          {groupedByDay.map((g) => (
            <div key={g.date} className="card day-card">
              <div className="day-head">
                <span className="day-title">{fmtFullDay(g.date)}</span>
                <span className="day-sums">
                  {g.inc !== 0 && <span className="amt-inc">+{usd(g.inc)}</span>}
                  {g.exp !== 0 && <span className="amt-exp">−{usd(g.exp)}</span>}
                </span>
              </div>
              <div className="tx-list">{g.items.map(renderTxRow)}</div>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        className="fab"
        onClick={() => setEditingTx("new")}
        aria-label="Add transaction"
      >
        <Plus size={24} />
      </button>

      {editingTx && (
        <TransactionSheet
          db={db}
          initial={editingTx === "new" ? null : editingTx}
          defaultDate={selectedDay ?? (ym === todayIso().slice(0, 7) ? todayIso() : `${ym}-01`)}
          onClose={() => setEditingTx(null)}
        />
      )}
    </div>
  );
}
