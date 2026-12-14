import { useMemo, useState } from "react";
import type { EChartsCoreOption } from "echarts";
import { ArrowLeft, Pencil, PlusCircle, Settings, Trash2, X } from "lucide-react";
import {
  addDaysIso,
  shiftMonths,
  todayIso,
  type Portfolio,
  type TrackedAsset,
  type Valuation,
} from "@finalyzer/core";
import { deleteValuation, upsertValuation } from "../data/db";
import { EChart, cssVar } from "./EChart";
import { shortMoney, usd } from "../utils/format";
import { useBackHandler } from "../utils/backStack";

type ChartWindow = "1W" | "1M" | "MTD" | "6M" | "YTD" | "1Y" | "3Y" | "5Y" | "MAX";
const CHART_WINDOWS: ChartWindow[] = ["1W", "1M", "MTD", "6M", "YTD", "1Y", "3Y", "5Y", "MAX"];

interface BrokerageDetailSheetProps {
  asset: TrackedAsset;
  portfolio?: Portfolio;
  linkedAccountName?: string | null;
  valuations: Valuation[];
  onEditAccount: () => void;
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

function fmtCompactAmt(v: number): string {
  const rounded = Math.round(v * 100) / 100;
  const hasCents = Math.abs(rounded - Math.round(rounded)) >= 0.005;
  return usd(rounded, hasCents && Math.abs(rounded) < 1000 ? 2 : 0);
}

export function BrokerageDetailSheet({
  asset,
  portfolio,
  linkedAccountName,
  valuations,
  onEditAccount,
  onClose,
}: BrokerageDetailSheetProps) {
  const [windowKey, setWindowKey] = useState<ChartWindow>("MAX");
  const [valModal, setValModal] = useState<{
    mode: "change" | "add" | "edit";
    id?: string;
    date: string;
    qty: string;
    debt: string;
    note: string;
  } | null>(null);

  useBackHandler(onClose);
  useBackHandler(() => setValModal(null), Boolean(valModal));

  // Sorted oldest -> newest for diff & chart computation
  const ascVals = useMemo(
    () => [...valuations].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
    [valuations],
  );

  // Sorted newest -> oldest with Diff vs previous snapshot
  const rowsDesc = useMemo(() => {
    const withDiff = ascVals.map((v, idx) => {
      const net = Math.round((v.quantity - (v.debt || 0)) * 100) / 100;
      const prev = idx > 0 ? Math.round((ascVals[idx - 1].quantity - (ascVals[idx - 1].debt || 0)) * 100) / 100 : null;
      const diff = prev !== null ? Math.round((net - prev) * 100) / 100 : null;
      return { v, net, diff };
    });
    return withDiff.reverse();
  }, [ascVals]);

  const latest = rowsDesc[0] ?? null;

  const chartOption: EChartsCoreOption | null = useMemo(() => {
    if (ascVals.length === 0) return null;
    const today = todayIso();
    const endDate = ascVals[ascVals.length - 1].date > today ? ascVals[ascVals.length - 1].date : today;

    let startDate = ascVals[0].date;
    if (windowKey === "1W") startDate = addDaysIso(endDate, -7);
    else if (windowKey === "1M") startDate = shiftMonths(endDate, -1);
    else if (windowKey === "MTD") startDate = `${endDate.slice(0, 7)}-01`;
    else if (windowKey === "6M") startDate = shiftMonths(endDate, -6);
    else if (windowKey === "YTD") startDate = `${endDate.slice(0, 4)}-01-01`;
    else if (windowKey === "1Y") startDate = shiftMonths(endDate, -12);
    else if (windowKey === "3Y") startDate = shiftMonths(endDate, -36);
    else if (windowKey === "5Y") startDate = shiftMonths(endDate, -60);

    const pts: Array<[number, number]> = [];
    // Baseline point before/at startDate
    let baseline: number | null = null;
    for (const v of ascVals) {
      if (v.date <= startDate) {
        baseline = Math.round((v.quantity - (v.debt || 0)) * 100) / 100;
      } else {
        break;
      }
    }
    if (baseline !== null) {
      pts.push([Date.parse(`${startDate}T00:00:00Z`), baseline]);
    }
    for (const v of ascVals) {
      if (v.date > startDate || (windowKey === "MAX" && pts.length === 0)) {
        const net = Math.round((v.quantity - (v.debt || 0)) * 100) / 100;
        pts.push([Date.parse(`${v.date}T00:00:00Z`), net]);
      }
    }
    if (pts.length === 0 && latest) {
      pts.push([Date.parse(`${latest.v.date}T00:00:00Z`), latest.net]);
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
  }, [ascVals, windowKey, latest]);

  const openChangeModal = () => {
    setValModal({
      mode: "change",
      date: todayIso(),
      qty: latest ? String(latest.v.quantity) : "",
      debt: latest ? String(latest.v.debt || 0) : "0",
      note: "",
    });
  };

  const openAddModal = () => {
    setValModal({
      mode: "add",
      date: todayIso(),
      qty: "",
      debt: "0",
      note: "",
    });
  };

  const openEditModal = (v: Valuation) => {
    setValModal({
      mode: "edit",
      id: v.id,
      date: v.date,
      qty: String(v.quantity),
      debt: String(v.debt || 0),
      note: v.note ?? "",
    });
  };

  const saveModal = async () => {
    if (!valModal || !valModal.date || valModal.qty.trim() === "") return;
    const qty = Number(valModal.qty);
    const debt = Number(valModal.debt) || 0;
    if (!Number.isFinite(qty)) return;
    await upsertValuation({
      id: valModal.id,
      assetId: asset.id,
      date: valModal.date,
      quantity: qty,
      debt,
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
      <div className="modal-sheet mm-entry-sheet snap-detail-sheet" role="dialog" aria-modal="true" aria-label={asset.name}>
        {/* Top Bar matching Screenshot 1: ← Account Name | Gear */}
        <div className="mm-entry-header snap-detail-header">
          <div className="modal-header-left" style={{ minWidth: 0 }}>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Back">
              <ArrowLeft size={20} />
            </button>
            <h3 className="snap-detail-title">{asset.name}</h3>
          </div>
          <button
            type="button"
            className="icon-btn snap-gear-btn"
            onClick={onEditAccount}
            aria-label="Account settings"
            title="Edit brokerage account"
          >
            <Settings size={20} />
          </button>
        </div>

        <div className="snap-detail-body">
          {/* Hero Current Value Card (Screenshot 1) */}
          <div className="card snap-hero-card">
            <div className="snap-hero-row">
              <div className="snap-hero-label">
                <span>Current</span>
                <span>Value</span>
              </div>
              <div className="snap-hero-val tabular">
                {latest ? fmtCompactAmt(latest.net) : "$0"}
              </div>
              <button type="button" className="snap-change-btn" onClick={openChangeModal}>
                <Pencil size={14} /> CHANGE
              </button>
            </div>

            <div className="snap-meta-row">
              {portfolio && <span className="badge">{portfolio.name}</span>}
              <span className="badge">{asset.kind}</span>
              {latest && latest.v.debt > 0 && (
                <span className="muted-sm tabular">
                  Holdings {usd(latest.v.quantity, 0)} · Debt {usd(latest.v.debt, 0)}
                </span>
              )}
            </div>

            {linkedAccountName && (
              <div className="snap-linked-note">
                Includes brokerage cash + holdings (replaces <strong>{linkedAccountName}</strong> in Net Worth &amp; Stats).
              </div>
            )}
          </div>

          {/* Step-Area Chart Card + Period Selector (Screenshot 1) */}
          <div className="card snap-chart-card">
            {chartOption ? (
              <EChart option={chartOption} height={210} />
            ) : (
              <p className="muted-sm" style={{ textAlign: "center", padding: "28px 8px" }}>
                No snapshots yet. Tap <strong>CHANGE</strong> or <strong>+</strong> to record a value.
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

          {/* Historical Valuations Section (Screenshot 2) */}
          <div className="snap-hist-head">
            <span>HISTORICAL VALUATIONS</span>
            <button
              type="button"
              className="icon-btn snap-add-btn"
              onClick={openAddModal}
              aria-label="Add historical valuation"
              title="Add valuation"
            >
              <PlusCircle size={22} />
            </button>
          </div>

          <div className="card snap-hist-card">
            {rowsDesc.length === 0 ? (
              <p className="muted-sm" style={{ textAlign: "center", padding: 18 }}>
                No historical valuations recorded yet.
              </p>
            ) : (
              <table className="snap-hist-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th className="num">Diff</th>
                    <th className="num">Amount</th>
                    <th className="num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rowsDesc.map(({ v, net, diff }) => (
                    <tr key={v.id}>
                      <td className="tabular">{fmtUsDate(v.date)}</td>
                      <td
                        className={`num tabular ${
                          diff === null || diff === 0
                            ? "muted-text"
                            : diff > 0
                              ? "snap-pos"
                              : "snap-neg"
                        }`}
                      >
                        {diff === null
                          ? "—"
                          : `${diff > 0 ? "+" : ""}${fmtCompactAmt(diff)}`}
                      </td>
                      <td className="num tabular snap-amt-cell">
                        <div>{fmtCompactAmt(net)}</div>
                        {v.debt > 0 && <div className="snap-sub-debt">debt {usd(v.debt, 0)}</div>}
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
                            if (confirm(`Delete valuation on ${fmtUsDate(v.date)}?`)) {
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
        </div>
      </div>

      {/* Add / Change / Edit Valuation Modal */}
      {valModal && (
        <div
          className="modal-backdrop picker-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setValModal(null);
          }}
        >
          <div className="modal-sheet mm-bulk-dialog" role="dialog" aria-modal="true" aria-label="Edit valuation">
            <div className="modal-header">
              <h3>
                {valModal.mode === "edit"
                  ? "Edit Valuation"
                  : valModal.mode === "change"
                    ? "Update Current Value"
                    : "Add Valuation"}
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
                <label>Total Value ($ cash + holdings)</label>
                <input
                  type="number"
                  step="0.01"
                  autoFocus
                  placeholder="0.00"
                  value={valModal.qty}
                  onChange={(e) => setValModal((cur) => (cur ? { ...cur, qty: e.target.value } : null))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void saveModal();
                  }}
                />
              </div>
              <div className="field-row">
                <label>Margin / Debt ($ optional)</label>
                <input
                  type="number"
                  step="0.01"
                  placeholder="0"
                  value={valModal.debt}
                  onChange={(e) => setValModal((cur) => (cur ? { ...cur, debt: e.target.value } : null))}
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
