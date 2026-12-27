import { useMemo, useState } from "react";
import { ArrowLeft, Pencil, Plus, PlusCircle, Settings, SlidersHorizontal, Trash2, X } from "lucide-react";
import {
  buildEquityMoves,
  computeAccountRunningBalances,
  equityGains,
  equityGainSince,
  equityPositionAt,
  groupValuations,
  openingBalances,
  resolveEquityKind,
  todayIso,
  TRANSFER_KIND_LABELS,
  transferKind,
  valuationNet,
  type Account,
  type FinDb,
  type Transaction,
  type Valuation,
} from "@finalyzer/core";
import { deleteValuation, upsertValuation } from "../data/db";
import { AccountTrends, periodEnd, windowStart, type ChartWindow } from "./AccountTrends";
import { fmtUsDate, signed, usd } from "../utils/format";
import { useBackHandler } from "../utils/backStack";

interface EquityDetailSheetProps {
  db: FinDb;
  account: Account;
  ownerName: string;
  onEditAccount: () => void;
  onAdjustCash: (cash: number) => void;
  onAddTx: () => void;
  onEditTx: (tx: Transaction) => void;
  onClose: () => void;
}

export function EquityDetailSheet({
  db,
  account,
  ownerName,
  onEditAccount,
  onAdjustCash,
  onAddTx,
  onEditTx,
  onClose,
}: EquityDetailSheetProps) {
  const [tab, setTab] = useState<"transactions" | "snapshots">("transactions");
  const [txLimit, setTxLimit] = useState(120);
  const [windowKey, setWindowKey] = useState<ChartWindow>("MAX");
  const [valModal, setValModal] = useState<{
    mode: "change" | "add" | "edit";
    id?: string;
    date: string;
    value: string;
    note: string;
  } | null>(null);

  useBackHandler(onClose);
  useBackHandler(() => setValModal(null), Boolean(valModal));

  const currency = db.currencies.find((x) => x.id === account.currencyId);
  const rate = currency?.rateToMain || 1;
  const isForeign = currency != null && currency.iso !== db.settings.mainCurrencyIso;
  /** Account currency to a main-currency string */
  const money = (v: number, digits = 0) => usd(v * rate, digits);
  const compact = (v: number) => {
    const main = Math.round(v * rate * 100) / 100;
    return usd(main, Math.abs(main) < 1000 && !Number.isInteger(main) ? 2 : 0);
  };

  const { ascVals, moves, opening } = useMemo(
    () => ({
      ascVals: groupValuations(db.valuations).get(account.id) ?? [],
      moves: buildEquityMoves(db).get(account.id) ?? [],
      opening: openingBalances(db).get(account.id) ?? 0,
    }),
    [db, account.id],
  );
  const position = useMemo(
    () => equityPositionAt(opening, moves, ascVals),
    [opening, moves, ascVals],
  );
  const gainRows = useMemo(
    () => equityGains(opening, moves, ascVals).reverse(),
    [opening, moves, ascVals],
  );
  const txRows = useMemo(() => computeAccountRunningBalances(db, account.id), [db, account.id]);
  const catById = useMemo(() => new Map(db.categories.map((x) => [x.id, x])), [db.categories]);
  const accById = useMemo(() => new Map(db.accounts.map((x) => [x.id, x])), [db.accounts]);
  const latest = ascVals[ascVals.length - 1] ?? null;
  // Same period as the chart and transfers below
  const periodStart = windowStart(windowKey, periodEnd(latest?.date));
  const gain = useMemo(
    () => equityGainSince(opening, moves, ascVals, periodStart),
    [opening, moves, ascVals, periodStart],
  );
  const points = useMemo(() => ascVals.map((v) => ({ date: v.date, value: valuationNet(v) })), [ascVals]);

  const txLabel = (tx: Transaction): string => {
    if (tx.type === "transfer") {
      const kind = transferKind(tx);
      const other = tx.accountId === account.id ? tx.toAccountId : tx.accountId;
      const label = TRANSFER_KIND_LABELS[kind];
      if (!other || other === account.id) return label;
      return `${label} ${tx.accountId === account.id ? "to" : "from"} ${accById.get(other)?.name ?? "?"}`;
    }
    const cat = tx.categoryId ? catById.get(tx.categoryId) : undefined;
    const parent = cat?.parentId ? catById.get(cat.parentId) : undefined;
    if (!cat) return tx.type === "adjust_in" || tx.type === "adjust_out" ? "Adjust" : "(None)";
    return parent ? `${parent.name} › ${cat.name}` : cat.name;
  };

  const openChangeModal = () => {
    setValModal({
      mode: "change",
      date: todayIso(),
      // Start from today's estimate, which already includes money moved since the last snapshot
      value: String(position.total),
      note: "",
    });
  };

  const openAddModal = () => {
    setValModal({
      mode: "add",
      date: todayIso(),
      value: "",
      note: "",
    });
  };

  const openEditModal = (v: Valuation) => {
    setValModal({
      mode: "edit",
      id: v.id,
      date: v.date,
      value: String(valuationNet(v)),
      note: v.note ?? "",
    });
  };

  const saveModal = async () => {
    if (!valModal || !valModal.date || valModal.value.trim() === "") return;
    const value = Number(valModal.value);
    if (!Number.isFinite(value)) return;
    await upsertValuation({
      id: valModal.id,
      assetId: account.id,
      date: valModal.date,
      quantity: value,
      debt: 0,
      note: valModal.note.trim() || undefined,
    });
    setValModal(null);
  };

  return (
    <div
      className="modal-backdrop mm-entry-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet mm-entry-sheet snap-detail-sheet" role="dialog" aria-modal="true" aria-label={account.name}>
        <div className="mm-entry-header snap-detail-header">
          <div className="modal-header-left" style={{ minWidth: 0 }}>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Back">
              <ArrowLeft size={20} />
            </button>
            <h3 className="snap-detail-title">{account.name}</h3>
          </div>
          <button
            type="button"
            className="icon-btn snap-gear-btn"
            onClick={onEditAccount}
            aria-label="Account settings"
            title="Edit account"
          >
            <Settings size={20} />
          </button>
        </div>

        <div className="snap-detail-body">
          <div className="card snap-hero-card">
            <div className="snap-hero-row">
              <div className="snap-hero-label">
                <span>Market</span>
                <span>Value</span>
              </div>
              <div className="snap-hero-val tabular">{compact(position.total)}</div>
              <button type="button" className="snap-change-btn" onClick={openChangeModal}>
                <Pencil size={14} /> UPDATE
              </button>
            </div>

            <div className="summary-strip">
              <div className="strip-cell">
                <span className="eyebrow">Cash</span>
                <span className={`val ${position.cash < 0 ? "amt-exp" : ""}`}>{money(position.cash)}</span>
              </div>
              <div className="strip-cell">
                <span className="eyebrow">Equity</span>
                <span className="val">{money(position.equity)}</span>
              </div>
              <div className="strip-cell">
                <span className="eyebrow">Gain{windowKey !== "MAX" && ` (${windowKey})`}</span>
                <span
                  className={`val ${gain === null || gain === 0 ? "" : gain < 0 ? "amt-exp" : "amt-inc"}`}
                >
                  {gain === null ? (latest ? "No snapshot" : "Needs snapshot") : signed(gain, money)}
                </span>
              </div>
            </div>

            <div className="snap-meta-row">
              <span className="badge">{ownerName}</span>
              <span className="badge">{resolveEquityKind(account)}</span>
              {isForeign && <span className="badge">{currency!.iso}</span>}
              <span className="muted-sm tabular">
                Net invested {money(position.invested)}
              </span>
            </div>
            {latest && (
              <div className="muted-sm tabular">
                Snapshot {compact(valuationNet(latest))} on {latest.date}
                {position.sinceSnapshot !== 0 &&
                  `, ${signed(position.sinceSnapshot, compact)} ${position.sinceSnapshot > 0 ? "added" : "taken out"} since`}
              </div>
            )}
            {position.heldSince && (
              <div className="snap-linked-note">
                Shares held before {position.heldSince} count as invested at their value on that date, the first snapshot.
              </div>
            )}
          </div>

          <AccountTrends
            db={db}
            account={account}
            points={points}
            emptyText="No snapshots yet. Tap UPDATE to record the market value."
            windowKey={windowKey}
            onWindowChange={setWindowKey}
          />

          <div className="snap-hist-head">
            <div className="seg-tabs">
              <button
                type="button"
                className={tab === "transactions" ? "active" : ""}
                onClick={() => setTab("transactions")}
              >
                Transactions
              </button>
              <button type="button" className={tab === "snapshots" ? "active" : ""} onClick={() => setTab("snapshots")}>
                Snapshots
              </button>
            </div>
            {tab === "snapshots" ? (
              <button
                type="button"
                className="icon-btn snap-add-btn"
                onClick={openAddModal}
                aria-label="Add snapshot"
                title="Add snapshot"
              >
                <PlusCircle size={22} />
              </button>
            ) : (
              <button type="button" className="btn btn-sm" onClick={() => onAdjustCash(position.cash)}>
                <SlidersHorizontal size={14} /> Adjust cash
              </button>
            )}
          </div>

          {tab === "transactions" && (
            <div className="card">
              {txRows.length === 0 ? (
                <p className="muted-sm" style={{ textAlign: "center", padding: 18 }}>
                  No transactions on this account yet.
                </p>
              ) : (
                <div className="tx-list">
                  {txRows.slice(0, txLimit).map(({ tx, delta, equityDelta, balanceAfter }) => (
                    <button key={tx.id} type="button" className="tx-row" onClick={() => onEditTx(tx)}>
                      <div className="tx-left">
                        <div className="tx-cat">
                          {tx.date} · {txLabel(tx)}
                        </div>
                        <div className="tx-note">{tx.note || "(no note)"}</div>
                      </div>
                      <div className="tx-right">
                        {[
                          ["Cash", delta] as const,
                          ["Equity", equityDelta] as const,
                        ]
                          .filter(([, v]) => v !== 0)
                          .map(([label, v]) => (
                            <div key={label} className={`tx-amt ${v < 0 ? "amt-exp" : "amt-inc"}`}>
                              <span className="tx-leg">{label}</span> {signed(v, (n) => money(n, 2))}
                            </div>
                          ))}
                        {delta !== 0 && <div className="tx-bal">Cash {money(balanceAfter, 2)}</div>}
                      </div>
                    </button>
                  ))}
                  {txRows.length > txLimit && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ margin: "10px auto", display: "block" }}
                      onClick={() => setTxLimit((n) => n + 120)}
                    >
                      Show more ({txRows.length - txLimit} remaining)
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === "snapshots" && (
            <div className="card snap-hist-card">
              {gainRows.length === 0 ? (
                <p className="muted-sm" style={{ textAlign: "center", padding: 18 }}>
                  No snapshots recorded yet.
                </p>
              ) : (
                <table className="snap-hist-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th className="num">Market gain</th>
                      <th className="num">Market value</th>
                      <th className="num">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gainRows.map(({ valuation: v, prev, net, moved, gain }) => (
                      <tr key={v.id}>
                        <td className="tabular">{fmtUsDate(v.date)}</td>
                        <td
                          className={`num tabular ${
                            prev === null || gain === 0 ? "muted-text" : gain > 0 ? "snap-pos" : "snap-neg"
                          }`}
                        >
                          <div>{prev === null ? "-" : signed(gain, compact)}</div>
                          {prev !== null && moved !== 0 && (
                            <div className="snap-sub-debt">moved {signed(moved, money)}</div>
                          )}
                        </td>
                        <td className="num tabular snap-amt-cell">
                          <div>{compact(net)}</div>
                        </td>
                        <td className="num snap-act-cell">
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => openEditModal(v)}
                            aria-label={`Edit ${v.date}`}
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => {
                              if (confirm(`Delete snapshot on ${fmtUsDate(v.date)}?`)) {
                                void deleteValuation(v.id);
                              }
                            }}
                            aria-label={`Delete ${v.date}`}
                          >
                            <Trash2 size={15} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
        <button type="button" className="fab acc-detail-fab" onClick={onAddTx} aria-label="Add transaction">
          <Plus size={22} />
        </button>
      </div>

      {/* Add / Change / Edit Valuation Modal */}
      {valModal && (
        <div
          className="modal-backdrop picker-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setValModal(null);
          }}
        >
          <div className="modal-sheet mm-bulk-dialog" role="dialog" aria-modal="true" aria-label="Edit snapshot">
            <div className="modal-header">
              <h3>
                {valModal.mode === "edit"
                  ? "Edit Snapshot"
                  : valModal.mode === "change"
                    ? "Update Market Value"
                    : "Add Snapshot"}
              </h3>
              <button type="button" className="icon-btn" onClick={() => setValModal(null)} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <div className="field-row">
                <label>Date</label>
                <input
                  type="date"
                  value={valModal.date}
                  onChange={(e) => setValModal((cur) => (cur ? { ...cur, date: e.target.value } : null))}
                />
              </div>
              <div className="field-row">
                <label>Market Value ({currency?.iso ?? "USD"}, cash + equity)</label>
                <input
                  type="number"
                  step="0.01"
                  autoFocus
                  placeholder="0.00"
                  value={valModal.value}
                  onChange={(e) => setValModal((cur) => (cur ? { ...cur, value: e.target.value } : null))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void saveModal();
                  }}
                />
              </div>
              <div className="field-row">
                <label>Note (optional)</label>
                <input
                  type="text"
                  placeholder="Optional comment"
                  value={valModal.note}
                  onChange={(e) => setValModal((cur) => (cur ? { ...cur, note: e.target.value } : null))}
                />
              </div>
              <div className="modal-footer-row">
                <button type="button" className="btn btn-ghost" onClick={() => setValModal(null)}>
                  Cancel
                </button>
                <button type="button" className="btn btn-primary" onClick={() => void saveModal()}>
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
