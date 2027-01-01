import { useMemo, useState } from "react";
import { X, Search } from "lucide-react";
import { centsPerPoint, summarizePoints, type LedgerRow } from "@finalyzer/core";
import { fmtPointsSubtext, usd } from "../utils/format";
import { useBackHandler } from "../utils/backStack";

interface TxPopupModalProps {
  title: string;
  subtitle: string;
  rows: LedgerRow[];
  onClose: () => void;
  onEditTx?: (txId: string) => void;
}

type SortKey = "date" | "cat" | "note" | "account" | "amount";

export function TxPopupModal({ title, subtitle, rows, onClose, onEditTx }: TxPopupModalProps) {
  useBackHandler(onClose);
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [sortDir, setSortDir] = useState<1 | -1>(-1);

  const catOf = (r: LedgerRow) =>
    r.subcategory === "no subcategory" ? r.category : `${r.category} › ${r.subcategory}`;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? rows.filter((r) =>
          [r.date, catOf(r), r.note, r.account, r.amount.toFixed(2), usd(r.amount)]
            .join(" ")
            .toLowerCase()
            .includes(q),
        )
      : rows;

    return [...filtered].sort((a, b) => {
      let c = 0;
      if (sortKey === "amount") c = a.amount - b.amount;
      else if (sortKey === "date") {
        c = a.date.localeCompare(b.date);
        if (c === 0) c = (a.timestamp ?? 0) - (b.timestamp ?? 0);
      } else if (sortKey === "cat") c = catOf(a).localeCompare(catOf(b));
      else if (sortKey === "note") c = a.note.localeCompare(b.note);
      else c = a.account.localeCompare(b.account);
      return c * sortDir || b.date.localeCompare(a.date) || (b.timestamp ?? 0) - (a.timestamp ?? 0);
    });
  }, [rows, query, sortKey, sortDir]);

  const total = useMemo(() => shown.reduce((s, r) => s + r.amount, 0), [shown]);
  const shownPoints = useMemo(() => summarizePoints(shown), [shown]);
  const shownPointsText = fmtPointsSubtext(shownPoints.points, shownPoints.cpp);

  const toggleSort = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === 1 ? -1 : 1));
    else {
      setSortKey(k);
      setSortDir(k === "amount" || k === "date" ? -1 : 1);
    }
  };

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-sheet tall wide">
        <div className="modal-header">
          <div>
            <h3>{title}</h3>
            <p className="muted-sm">{subtitle}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <div className="txm-tools">
          <div className="search-box">
            <Search size={15} />
            <input
              type="search"
              placeholder="Filter notes, accounts, categories, dates, amounts"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <span className="muted-sm txm-count">
            {shown.length}
            {shown.length !== rows.length ? ` of ${rows.length}` : ""} · <strong>{usd(total)}</strong>
            {shownPointsText ? ` · ${shownPointsText}` : ""}
          </span>
        </div>

        <div className="modal-body tbl-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggleSort("date")}>Date</th>
                <th className="sortable" onClick={() => toggleSort("cat")}>Category</th>
                <th className="sortable" onClick={() => toggleSort("note")}>Note</th>
                <th className="sortable" onClick={() => toggleSort("account")}>Account</th>
                <th className="num sortable" onClick={() => toggleSort("amount")}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 ? (
                <tr>
                  <td colSpan={5} className="muted-sm">No transactions match.</td>
                </tr>
              ) : (
                shown.map((r) => (
                  <tr
                    key={r.id}
                    className={r.txId && onEditTx ? "clickable" : ""}
                    onClick={() => {
                      if (r.txId && onEditTx) onEditTx(r.txId);
                    }}
                  >
                    <td className="mono">{r.date}</td>
                    <td>{catOf(r)}</td>
                    <td>{r.note || "—"}</td>
                    <td className="muted-sm">{r.account}</td>
                    <td className="num mono">
                      <div>{usd(r.amount)}</div>
                      {r.points ? (
                        <div className="mm-tx-native tabular">
                          {fmtPointsSubtext(r.points, centsPerPoint(r.points, r.pointsCashPrice, r.amount))}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
