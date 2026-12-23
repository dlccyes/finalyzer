import { useMemo, useState } from "react";
import type { EChartsCoreOption } from "echarts";
import {
  accountTransferStats,
  addDaysIso,
  equityAccountIds,
  shiftMonths,
  todayIso,
  type Account,
  type FinDb,
  type TransferLine,
} from "@finalyzer/core";
import { EChart, cssVar } from "./EChart";
import { fmtUsDate, shortMoney, signed, usd } from "../utils/format";

export type ChartWindow = "1W" | "1M" | "MTD" | "6M" | "YTD" | "1Y" | "3Y" | "5Y" | "MAX";
const CHART_WINDOWS: ChartWindow[] = ["1W", "1M", "MTD", "6M", "YTD", "1Y", "3Y", "5Y", "MAX"];

/** Accounts listed each way before "Show all" */
const TOP_LINES = 4;

interface AccountTrendsProps {
  db: FinDb;
  account: Account;
  /** Value on each day it changed, oldest first, in the account's currency */
  points: Array<{ date: string; value: number }>;
  /** Currency of the points when they come from another account (debit cards) */
  rateToMain?: number;
  /** Name of the charted value */
  label?: string;
  emptyText: string;
  windowKey: ChartWindow;
  onWindowChange: (key: ChartWindow) => void;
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
export function windowStart(key: ChartWindow, endDate: string): string | null {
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

/** Periods end today, or on the last recorded day if that is later. */
export function periodEnd(lastDate: string | undefined): string {
  const today = todayIso();
  return lastDate && lastDate > today ? lastDate : today;
}

/** Value chart and transfer totals of one account, sharing one period picker. */
export function AccountTrends({
  db,
  account,
  points,
  rateToMain,
  label = "Value",
  emptyText,
  windowKey,
  onWindowChange,
}: AccountTrendsProps) {
  const [showAll, setShowAll] = useState(false);
  const accountRate = db.currencies.find((x) => x.id === account.currencyId)?.rateToMain || 1;
  const rate = rateToMain ?? accountRate;
  /** Account currency to a main-currency string */
  const money = (v: number, digits = 0) => usd(v * accountRate, digits);
  const isEquity = useMemo(() => equityAccountIds(db).has(account.id), [db, account.id]);
  const accById = useMemo(() => new Map(db.accounts.map((x) => [x.id, x])), [db.accounts]);

  const endDate = periodEnd(points[points.length - 1]?.date);
  const periodStart = windowStart(windowKey, endDate);
  const transfers = useMemo(
    () => accountTransferStats(db, account.id, periodStart ?? "", endDate),
    [db, account.id, periodStart, endDate],
  );
  const transferCount = [...transfers.in, ...transfers.out].reduce((n, l) => n + l.count, 0);
  const lineCount = transfers.in.length + transfers.out.length;
  const canExpand = Math.max(transfers.in.length, transfers.out.length) > TOP_LINES;
  const listed = (lines: TransferLine[]) => (showAll ? lines : lines.slice(0, TOP_LINES));
  const internalCount = transfers.bought.count + transfers.sold.count;

  const chartOption: EChartsCoreOption | null = useMemo(() => {
    if (points.length === 0) return null;
    const startDate = periodStart ?? points[0].date;
    const at = (date: string, value: number): [number, number] => [
      Date.parse(`${date}T00:00:00Z`),
      Math.round(value * rate * 100) / 100,
    ];
    const pts = points.filter((p) => p.date > startDate).map((p) => at(p.date, p.value));
    // The period opens with the last value known by its first day
    const before = points.filter((p) => p.date <= startDate).pop();
    if (before) pts.unshift(at(startDate, before.value));
    // Extend final step horizontally to endDate
    const endTs = Date.parse(`${endDate}T00:00:00Z`);
    if (pts[pts.length - 1][0] < endTs) pts.push([endTs, pts[pts.length - 1][1]]);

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
          return `<b>${fmtUsDate(iso)}</b><br/>${label}: ${usd(item[1])}`;
        },
      },
      xAxis: {
        type: "time",
        axisLine: { lineStyle: { color: rule } },
        axisTick: { show: true, lineStyle: { color: rule } },
        axisLabel: {
          color: muted,
          fontSize: 10.5,
          hideOverlap: true,
          formatter: (val: number) => fmtAxisDate(new Date(val).toISOString().slice(0, 10), spanDays),
        },
        splitLine: { show: false },
      },
      yAxis: {
        type: "value",
        minInterval: 1,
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
  }, [points, periodStart, endDate, rate, label]);

  const flowRow = (key: string, prefix: "From" | "To", l: TransferLine) => (
    <div key={key} className="snap-flow-row">
      <div>
        {prefix} {accById.get(l.accountId)?.name ?? "?"}
        <div className="muted-sm">
          {isEquity && `${l.leg} · `}
          {l.count}×
        </div>
      </div>
      <span className={`mono ${prefix === "From" ? "amt-inc" : "amt-exp"}`}>
        {signed(prefix === "From" ? l.amount : -l.amount, (n) => money(n, 2))}
      </span>
    </div>
  );

  return (
    <>
      {/* Step-area chart + period selector */}
      <div className="card snap-chart-card">
        {chartOption ? (
          <EChart option={chartOption} height={210} />
        ) : (
          <p className="muted-sm" style={{ textAlign: "center", padding: "28px 8px" }}>
            {emptyText}
          </p>
        )}
        <div className="snap-win-bar">
          {CHART_WINDOWS.map((w) => (
            <button
              key={w}
              type="button"
              className={windowKey === w ? "active" : ""}
              onClick={() => onWindowChange(w)}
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
            {listed(transfers.in).map((l) => flowRow(`in-${l.accountId}-${l.leg}`, "From", l))}
            {listed(transfers.out).map((l) => flowRow(`out-${l.accountId}-${l.leg}`, "To", l))}
            {canExpand && (
              <button type="button" className="btn btn-sm snap-flow-more" onClick={() => setShowAll((v) => !v)}>
                {showAll ? "Show fewer" : `Show all (${lineCount})`}
              </button>
            )}
          </>
        )}
        {isEquity && (
          <>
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
          </>
        )}
      </div>
    </>
  );
}
