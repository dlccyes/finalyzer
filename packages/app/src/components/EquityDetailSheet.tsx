import { useMemo, useState } from "react";
import type { EChartsCoreOption } from "echarts";
import { ArrowLeft, Pencil, Plus, PlusCircle, Settings, SlidersHorizontal, Trash2, X } from "lucide-react";
import {
  addDaysIso,
  buildEquityMoves,
  computeAccountRunningBalances,
  equityGains,
  equityPositionAt,
  equityTransferStats,
  groupValuations,
  openingBalances,
  resolveEquityKind,
  shiftMonths,
  todayIso,
  TRANSFER_KIND_LABELS,
  transferKind,
  valuationNet,
  type Account,
  type FinDb,
  type Transaction,
  type TransferLine,
  type Valuation,
} from "@finalyzer/core";
import { deleteValuation, upsertValuation } from "../data/db";
import { EChart, cssVar } from "./EChart";
import { shortMoney, usd } from "../utils/format";
import { useBackHandler } from "../utils/backStack";

type ChartWindow = "1W" | "1M" | "MTD" | "6M" | "YTD" | "1Y" | "3Y" | "5Y" | "MAX";
const CHART_WINDOWS: ChartWindow[] = ["1W", "1M", "MTD", "6M", "YTD", "1Y", "3Y", "5Y", "MAX"];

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

function fmtUsDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${Number(m)}/${Number(d)}/${y}`;
}

function fmtAxisDate(iso: string, spanDays: number): string {
  const dt = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return iso;
  if (spanDays > 500) {
    return dt.toLocaleString("en-US", { timeZone: "UTC", month: "short", year: "2-digit" });
  }
  return dt.toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
}

/** First day of a chart period; null for the whole history. */
function windowStart(key: ChartWindow, endDate: string): string | null {
  switch (key) {
    case "1W": return addDaysIso(endDate, -7);
    case "1M": return shiftMonths(endDate, -1);
    case "MTD": return `${endDate.slice(0, 7)}-01`;
    case "6M": return shiftMonths(endDate, -6);
    case "YTD": return `${endDate.slice(0, 4)}-01-01`;
    case "1Y": return shiftMonths(endDate, -12);
    case "3Y": return shiftMonths(endDate, -36);
    case "5Y": return shiftMonths(endDate, -60);
    default: return null;
  }
}

function signed(v: number, fmt: (n: number) => string): string {
  return v === 0 ? fmt(0) : `${v > 0 ? "+" : "−"}${fmt(Math.abs(v))}`;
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
  const today = todayIso();
  const endDate = latest && latest.date > today ? latest.date : today;
  // Same period as the chart, so changing it updates both
  const periodStart = windowStart(windowKey, endDate);
  const transfers = useMemo(
    () => equityTransferStats(db, account.id, moves, periodStart ?? "", endDate),
    [db, account.id, moves, periodStart, endDate],
  );
  const transferCount = [...transfers.in, ...transfers.out].reduce((n, l) => n + l.count, 0);
  const internalCount = transfers.bought.count + transfers.sold.count;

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

  const chartOption: EChartsCoreOption | null = useMemo(() => {
    if (ascVals.length === 0) return null;
    const startDate = windowStart(windowKey, endDate) ?? ascVals[0].date;

    const pts: Array<[number, number]> = [];
    // Baseline point before/at startDate
    let baseline: number | null = null;
    for (const v of ascVals) {
      if (v.date <= startDate) {
        baseline = Math.round(valuationNet(v) * rate * 100) / 100;
      } else {
        break;
      }
    }
    if (baseline !== null) {
      pts.push([Date.parse(`${startDate}T00:00:00Z`), baseline]);
    }
    for (const v of ascVals) {
      if (v.date > startDate || (windowKey === "MAX" && pts.length === 0)) {
        const net = Math.round(valuationNet(v) * rate * 100) / 100;
        pts.push([Date.parse(`${v.date}T00:00:00Z`), net]);
      }
    }
    if (pts.length === 0 && latest) {
      pts.push([Date.parse(`${latest.date}T00:00:00Z`), Math.round(valuationNet(latest) * rate * 100) / 100]);
    }
    // Extend final step horizontally to endDate
    const endTs = Date.parse(`${endDate}T00:00:00Z`);
    if (pts.length > 0 && pts[pts.length - 1][0] < endTs) {
      pts.push([endTs, pts[pts.length - 1][1]]);
    }

    const spanDays = pts.length >= 2 ? (pts[pts.length - 1][0] - pts[0][0]) / 86_400_000 : 30;
    const muted = cssVar("--muted") || "#8f9db0";
    const ink = cssVar("--ink") || "#ecf1f8";
    const surface = cssVar("--surface") || "#171d26";
    const rule = cssVar("--rule") || "#283242";
    const grid = cssVar("--grid") || "rgba(255,255,255,0.08)";

    return {
      grid: { left: 8, right: 12, top: 14, bottom: 4, containLabel: true },
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: surface,
        borderColor: rule,
        textStyle: { color: ink, fontSize: 12 },
        formatter: (ps: Array<{ value: [number, number] }>) => {
          const item = ps[0]?.value;
          if (!item) return "";
          const iso = new Date(item[0]).toISOString().slice(0, 10);
          return `<b>${fmtUsDate(iso)}</b><br/>Value: ${usd(item[1])}`;
        },
      },
      xAxis: {
        type: "time",
        axisLine: { lineStyle: { color: rule } },
        axisTick: { show: true, lineStyle: { color: rule } },
        axisLabel: {
          color: muted,
          fontSize: 10.5,
          formatter: (val: number) => fmtAxisDate(new Date(val).toISOString().slice(0, 10), spanDays),
        },
        splitLine: { show: false },
      },
      yAxis: {
        type: "value",
        axisLine: { show: true, lineStyle: { color: rule } },
        axisLabel: { color: muted, fontSize: 10.5, formatter: (v: number) => shortMoney(v) },
        splitLine: { lineStyle: { color: grid } },
      },
      series: [
        {
          type: "line",
          step: "end",
          showSymbol: false,
          symbolSize: 6,
          lineStyle: { color: "#74b2d4", width: 1.75 },
          itemStyle: { color: "#74b2d4" },
          areaStyle: { color: "rgba(116, 178, 212, 0.22)" },
          data: pts,
        },
      ],
    };
  }, [ascVals, windowKey, endDate, latest, rate]);

  const flowRow = (key: string, prefix: "From" | "To", l: TransferLine) => (
    <div key={key} className="snap-flow-row">
      <div>
        {prefix} {accById.get(l.accountId)?.name ?? "?"}
        <div className="muted-sm">
          {l.leg} · {l.count}×
        </div>
      </div>
      <span className={`mono ${prefix === "From" ? "amt-inc" : "amt-exp"}`}>
        {signed(prefix === "From" ? l.amount : -l.amount, (n) => money(n, 2))}
      </span>
    </div>
  );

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
                <span className="eyebrow">Gain</span>
                <span
                  className={`val ${position.gain === null ? "" : position.gain < 0 ? "amt-exp" : "amt-inc"}`}
                >
                  {position.gain === null ? "Needs snapshot" : signed(position.gain, money)}
                </span>
              </div>
            </div>

            <div className="snap-meta-row">
              <span className="badge">{ownerName}</span>
              <span className="badge">{resolveEquityKind(account)}</span>
              {isForeign && <span className="badge">{currency!.iso}</span>}
              <span className="muted-sm tabular">
                Net invested {money(position.invested)}
                {latest && ` · As of ${latest.date}`}
              </span>
            </div>
            {position.heldSince && (
              <div className="snap-linked-note">
                Shares held before {position.heldSince} count as invested at their value on that date, the first snapshot.
              </div>
            )}
          </div>

          {/* Step-area chart + period selector */}
          <div className="card snap-chart-card">
            {chartOption ? (
              <EChart option={chartOption} height={210} />
            ) : (
              <p className="muted-sm" style={{ textAlign: "center", padding: "28px 8px" }}>
                No snapshots yet. Tap <strong>UPDATE</strong> to record the market value.
              </p>
            )}
            <div className="snap-win-bar">
              {CHART_WINDOWS.map((w) => (
                <button
                  key={w}
                  type="button"
                  className={windowKey === w ? "active" : ""}
                  onClick={() => setWindowKey(w)}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>

          <div className="card snap-flow-card">
            <div className="snap-flow-head">
              <h4 className="section-mini-title">Transfers</h4>
              <span className="muted-sm tabular">
                {periodStart ? `${fmtUsDate(periodStart)} – ${fmtUsDate(endDate)}` : "All time"}
              </span>
            </div>
            {transferCount === 0 ? (
              <p className="muted-sm">No transfers with other accounts in this period.</p>
            ) : (
              <>
                <div className="summary-strip">
                  <div className="strip-cell">
                    <span className="eyebrow">In</span>
                    <span className="val amt-inc">{money(transfers.totalIn)}</span>
                  </div>
                  <div className="strip-cell">
                    <span className="eyebrow">Out</span>
                    <span className="val amt-exp">{money(transfers.totalOut)}</span>
                  </div>
                  <div className="strip-cell">
                    <span className="eyebrow">Net</span>
                    <span className="val">{signed(transfers.totalIn - transfers.totalOut, money)}</span>
                  </div>
                </div>
                {transfers.in.map((l) => flowRow(`in-${l.accountId}-${l.leg}`, "From", l))}
                {transfers.out.map((l) => flowRow(`out-${l.accountId}-${l.leg}`, "To", l))}
              </>
            )}
            <h4 className="section-mini-title snap-flow-sub">Internal (cash ↔ equity)</h4>
            {internalCount === 0 ? (
              <p className="muted-sm">No buys or sells in this period.</p>
            ) : (
              <>
                {(
                  [
                    ["Bought", "cash to equity", transfers.bought],
                    ["Sold", "equity to cash", transfers.sold],
                  ] as const
                ).map(([label, detail, side]) => (
                  <div key={label} className="snap-flow-row">
                    <div>
                      {label}
                      <div className="muted-sm">
                        {detail} · {side.count}×
                      </div>
                    </div>
                    <span className="mono">{money(side.amount, 2)}</span>
                  </div>
                ))}
              </>
            )}
          </div>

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
