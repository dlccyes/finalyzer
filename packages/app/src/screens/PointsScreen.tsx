import { useMemo, useState } from "react";
import { computePointsStats, type FinDb, type PointsTotals, type Transaction } from "@finalyzer/core";
import { TransactionSheet } from "../components/TransactionSheet";
import { fmtCpp, fmtPoints, fmtUsDate, usd } from "../utils/format";

interface PointsScreenProps {
  db: FinDb;
}

/** Points and miles spent on travel, and what they were worth */
export function PointsScreen({ db }: PointsScreenProps) {
  const [year, setYear] = useState<string | null>(null);
  const [sort, setSort] = useState<"date" | "cpp">("date");
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);

  const all = useMemo(() => computePointsStats(db), [db]);
  const years = all.byYear.map((y) => y.key);
  const activeYear = year && years.includes(year) ? year : null;
  const stats = useMemo(() => (activeYear ? computePointsStats(db, activeYear) : all), [db, all, activeYear]);

  const catName = useMemo(() => {
    const byId = new Map(db.categories.map((c) => [c.id, c]));
    return (id: string) => {
      const c = byId.get(id);
      const parent = c?.parentId ? byId.get(c.parentId) : undefined;
      return c ? (parent ? `${parent.name} / ${c.name}` : c.name) : "No category";
    };
  }, [db.categories]);

  const redemptions = useMemo(
    () =>
      sort === "date"
        ? stats.redemptions
        : [...stats.redemptions].sort((a, b) => (b.cpp ?? -Infinity) - (a.cpp ?? -Infinity)),
    [stats, sort],
  );

  if (all.count === 0) {
    return (
      <div className="page-pad">
        <div className="card empty-card">
          <p>No points used yet.</p>
          <p className="muted-sm">
            On a travel expense, tap <strong>+ Points</strong> and enter the points and the cash price.
          </p>
        </div>
      </div>
    );
  }

  const breakdown = (title: string, rows: Array<PointsTotals & { key: string }>, nameOf: (key: string) => string) => {
    const max = Math.max(...rows.map((r) => r.cpp ?? 0), 0);
    return (
      <div className="card">
        <h4 className="section-mini-title">{title}</h4>
        {rows.map((r) => (
          <div key={r.key} className="pts-row">
            <div className="pts-row-top">
              <span>{nameOf(r.key)}</span>
              <span className="mono">{r.cpp === null ? "–" : fmtCpp(r.cpp)}</span>
            </div>
            <div className="cc-progress-track">
              <div
                className="cc-progress-fill"
                style={{ width: `${max > 0 ? Math.max(0, ((r.cpp ?? 0) / max) * 100) : 0}%` }}
              />
            </div>
            <div className="muted-sm">
              {fmtPoints(r.points)} · {usd(r.value, 0)} value · {r.count}×
            </div>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="page-pad">
      <div className="summary-strip">
        <div className="strip-cell">
          <span className="eyebrow">Average</span>
          <span className="val">{stats.cpp === null ? "–" : fmtCpp(stats.cpp)}</span>
        </div>
        <div className="strip-cell">
          <span className="eyebrow">Points Used</span>
          <span className="val">{stats.points.toLocaleString("en-US")}</span>
        </div>
        <div className="strip-cell">
          <span className="eyebrow">Value</span>
          <span className="val amt-inc">{usd(stats.value, 0)}</span>
        </div>
      </div>

      {years.length > 1 && (
        <div className="period-pills" role="group" aria-label="Year">
          {[null, ...years].map((y) => (
            <button
              key={y ?? "all"}
              type="button"
              className={activeYear === y ? "active" : ""}
              aria-pressed={activeYear === y}
              onClick={() => setYear(y)}
            >
              {y ?? "All"}
            </button>
          ))}
        </div>
      )}

      {!activeYear && stats.byYear.length > 1 && breakdown("By year", stats.byYear, (k) => k)}
      {breakdown("By category", stats.byCategory, catName)}

      <div className="card">
        <div className="group-head" style={{ marginBottom: 4 }}>
          <h4 className="section-mini-title" style={{ margin: 0 }}>
            Redemptions ({stats.count})
          </h4>
          <div className="cc-mini-toggle">
            <button type="button" className={sort === "date" ? "active" : ""} onClick={() => setSort("date")}>
              Newest
            </button>
            <button type="button" className={sort === "cpp" ? "active" : ""} onClick={() => setSort("cpp")}>
              Best cpp
            </button>
          </div>
        </div>
        <div className="tx-list">
          {redemptions.map(({ tx, cpp }) => (
            <button key={tx.id} type="button" className="tx-row" onClick={() => setEditingTx(tx)}>
              <div className="tx-left">
                <div className="tx-cat">
                  {fmtUsDate(tx.date)} · {fmtPoints(tx.points ?? 0)}
                  {tx.amountMain !== 0 && ` + ${usd(tx.amountMain)}`}
                </div>
                <div className="tx-note">{tx.note || "(no note)"}</div>
              </div>
              <div className="tx-right">
                <div className="tx-amt">{cpp === null ? "–" : fmtCpp(cpp)}</div>
                {tx.pointsCashPrice != null && <div className="tx-bal">Cash {usd(tx.pointsCashPrice)}</div>}
              </div>
            </button>
          ))}
        </div>
      </div>

      {editingTx && <TransactionSheet db={db} initial={editingTx} onClose={() => setEditingTx(null)} />}
    </div>
  );
}
