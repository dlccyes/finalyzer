import { useMemo, useState } from "react";
import type { EChartsCoreOption } from "echarts";
import {
  addDaysIso,
  aggregateRows,
  buildAccountingDataset,
  clipAccountingTimeline,
  DEFAULT_GROUP_ID,
  resolveAccountingWindow,
  type CategoryTreeNode,
  type DateRange,
  type FinDb,
  type LedgerRow,
  type MonthSpan,
  type PeriodPreset,
  type Transaction,
  type TxGroup,
  type YearSpan,
} from "@finalyzer/core";
import { EChart, cssVar } from "../components/EChart";
import { PillSelector } from "../components/PickerSheet";
import { TxPopupModal } from "../components/TxPopupModal";
import { TransactionSheet } from "../components/TransactionSheet";
import { fmtDay, fmtFullDay, fmtMonth, fmtWeek, pct, shortMoney, usd } from "../utils/format";

interface AccountingScreenProps {
  db: FinDb;
}

const PRESETS: PeriodPreset[] = ["1M", "6M", "YTD", "1Y", "ALL", "CUSTOM"];
const PALETTE = [
  "#5c7cfa",
  "#20c997",
  "#fcc419",
  "#ff6b6b",
  "#cc5de8",
  "#22b8cf",
  "#ff922b",
  "#94d82d",
  "#f06595",
  "#74c0fc",
];
const OTHER_COLOR = "#868e96";
const SEP = "›";

interface PieSlice {
  key: string;
  label: string;
  total: number;
  n: number;
  color: string;
  folded?: Array<{ key: string; label: string; total: number; n: number }>;
  catName?: string;
}

function foldSlices(
  items: Array<{ key: string; label: string; total: number; n: number; catName?: string }>,
  rankOrder: string[],
  otherNoun: string,
): PieSlice[] {
  const maxSlices = PALETTE.length;
  const sorted = [...items].filter((x) => x.total > 0).sort((a, b) => b.total - a.total);
  const top = sorted.slice(0, maxSlices);
  const rest = sorted.slice(maxSlices);

  const preferredColor = new Map(rankOrder.slice(0, maxSlices).map((k, i) => [k, PALETTE[i]]));
  const usedColors = new Set<string>();
  const assigned = new Map<string, string>();
  for (const it of top) {
    const c = preferredColor.get(it.key);
    if (c && !usedColors.has(c)) {
      assigned.set(it.key, c);
      usedColors.add(c);
    }
  }
  const freeColors = PALETTE.filter((c) => !usedColors.has(c));
  let freeIdx = 0;
  const head = top.map((it) => ({
    ...it,
    color: assigned.get(it.key) ?? freeColors[freeIdx++] ?? OTHER_COLOR,
  }));

  if (!rest.length) return head;
  return [
    ...head,
    {
      key: "__other",
      label: `Other (${rest.length} ${otherNoun})`,
      total: Math.round(rest.reduce((s, x) => s + x.total, 0) * 100) / 100,
      n: rest.reduce((s, x) => s + x.n, 0),
      color: OTHER_COLOR,
      folded: rest,
    },
  ];
}

function keyMatch(key: string): (r: LedgerRow) => boolean {
  if (!key.includes(SEP)) return (r) => r.category === key;
  const [c, s] = key.split(SEP);
  return (r) => r.category === c && r.subcategory === s;
}

interface ExplorerPanelProps {
  title: string;
  kind: "spend" | "income";
  rows: LedgerRow[];
  allRows: LedgerRow[];
  range: DateRange;
  rangeLabel: string;
  onOpenModal: (opts: { title: string; subtitle: string; rows: LedgerRow[] }) => void;
}

function ExplorerPanel({
  title,
  kind,
  rows,
  allRows,
  range,
  rangeLabel,
  onOpenModal,
}: ExplorerPanelProps) {
  const isSpend = kind === "spend";
  const txKind = isSpend ? "e" : "i";
  const noun = isSpend ? "spending" : "income";

  const [view, setView] = useState<"pie" | "list">("pie");
  const [level, setLevel] = useState<"category" | "subcategory">("category");
  const [pick, setPick] = useState<string | null>(null);
  const [openKeys, setOpenKeys] = useState<Set<string>>(new Set());

  const agg = useMemo(() => aggregateRows(rows, range), [rows, range]);
  const allAgg = useMemo(() => aggregateRows(allRows), [allRows]);
  const tree: CategoryTreeNode[] = isSpend ? agg.spend : agg.incomeTree;
  const allTree: CategoryTreeNode[] = isSpend ? allAgg.spend : allAgg.incomeTree;
  const totalVal = isSpend ? agg.expense : agg.income;
  const totalCount = isSpend ? agg.nExpense : agg.nIncome;

  const rankOrder = useMemo(() => {
    if (level === "category") return allTree.filter((c) => c.total > 0).map((c) => c.name);
    return allTree
      .flatMap((c) => c.subs.filter((s) => s.total > 0).map((s) => ({ k: `${c.name}${SEP}${s.name}`, t: s.total })))
      .sort((a, b) => b.t - a.t)
      .map((x) => x.k);
  }, [allTree, level]);

  const items = useMemo(() => {
    if (level === "category") {
      return tree.map((c) => ({ key: c.name, label: c.name, total: c.total, n: c.n, cat: c }));
    }
    return tree.flatMap((c) =>
      c.subs.map((s) => ({
        key: `${c.name}${SEP}${s.name}`,
        label: s.name === "no subcategory" ? `${c.name} (no sub)` : `${c.name} › ${s.name}`,
        total: s.total,
        n: s.n,
        catName: c.name,
      })),
    );
  }, [tree, level]);

  const slices = useMemo(
    () => foldSlices(items, rankOrder, level === "category" ? "categories" : "subcategories"),
    [items, rankOrder, level],
  );
  const selectedSlice = slices.find((s) => s.key === pick) ?? null;

  const pieOption: EChartsCoreOption = useMemo(() => {
    const surface = cssVar("--surface") || "#181c22";
    const ink = cssVar("--ink") || "#eef2f6";
    const rule = cssVar("--rule") || "#2d333d";
    return {
      tooltip: {
        trigger: "item",
        confine: true,
        backgroundColor: surface,
        borderColor: rule,
        textStyle: { color: ink, fontSize: 12 },
        formatter: (p: { name: string; value: number; percent: number }) =>
          `<b>${p.name}</b><br/>${usd(p.value)} (${p.percent.toFixed(1)}%)`,
      },
      series: [
        {
          type: "pie",
          radius: ["32%", "70%"],
          center: ["50%", "50%"],
          startAngle: 90,
          label: { show: false },
          itemStyle: { borderColor: surface, borderWidth: 2 },
          data: slices.map((s) => ({
            name: s.label,
            value: s.total,
            itemStyle: {
              color: s.color,
              opacity: selectedSlice && s.key !== selectedSlice.key ? 0.35 : 1,
            },
          })),
        },
      ],
    };
  }, [slices, selectedSlice]);

  const matchingRows = useMemo(() => {
    const base = rows.filter((r) => r.kind === txKind && r.date >= range[0] && r.date <= range[1]);
    if (!selectedSlice) return base;
    if (selectedSlice.key === "__other" && selectedSlice.folded) {
      const matchers = selectedSlice.folded.map((f) => keyMatch(f.key));
      return base.filter((r) => matchers.some((m) => m(r)));
    }
    return base.filter(keyMatch(selectedSlice.key));
  }, [rows, txKind, range, selectedSlice]);

  const top3 = useMemo(
    () => [...matchingRows].filter((r) => r.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 3),
    [matchingRows],
  );

  const selectedCatNode = useMemo(() => {
    if (!selectedSlice || selectedSlice.key === "__other") return null;
    const cname = level === "category" ? selectedSlice.key : selectedSlice.catName;
    return tree.find((c) => c.name === cname) ?? null;
  }, [selectedSlice, level, tree]);

  const maxItem = Math.max(1, ...items.map((i) => i.total));
  const grandTotal = items.reduce((s, i) => s + i.total, 0);

  return (
    <section className="card section-card">
      <div className="section-head">
        <div>
          <h3>{title}</h3>
          <p className="muted-sm">
            <strong>{usd(totalVal)}</strong> · {totalCount} {totalCount === 1 ? "entry" : "entries"}
            {isSpend && agg.refunds.n > 0 ? ` (${agg.refunds.n} refunds)` : ""}
          </p>
        </div>
        <div className="control-pair">
          <div className="seg-tabs compact">
            <button type="button" className={view === "pie" ? "active" : ""} onClick={() => setView("pie")}>
              Pie
            </button>
            <button type="button" className={view === "list" ? "active" : ""} onClick={() => setView("list")}>
              List
            </button>
          </div>
          <div className="seg-tabs compact">
            <button
              type="button"
              className={level === "category" ? "active" : ""}
              onClick={() => { setLevel("category"); setPick(null); }}
            >
              Cat
            </button>
            <button
              type="button"
              className={level === "subcategory" ? "active" : ""}
              onClick={() => { setLevel("subcategory"); setPick(null); }}
            >
              Sub
            </button>
          </div>
        </div>
      </div>

      {view === "pie" ? (
        slices.length === 0 ? (
          <p className="muted-sm">No {noun} in this period.</p>
        ) : (
          <div className="pie-layout">
            <div className="pie-col">
              <EChart
                option={pieOption}
                height={210}
                onSliceClick={(idx) => {
                  const s = slices[idx];
                  if (s) setPick((cur) => (cur === s.key ? null : s.key));
                }}
              />
              <ul className="legend-list">
                {slices.map((s) => {
                  const p = pct(s.total, slices.reduce((a, b) => a + b.total, 0));
                  return (
                    <li key={s.key}>
                      <button
                        type="button"
                        className={selectedSlice?.key === s.key ? "active" : ""}
                        onClick={() => setPick((cur) => (cur === s.key ? null : s.key))}
                      >
                        <span className="mm-pct-badge" style={{ background: s.color }}>
                          {p >= 0.5 ? `${p.toFixed(0)}%` : "<1%"}
                        </span>
                        <span className="leg-name">{s.label}</span>
                        <span className="leg-amt mono">{usd(s.total)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="detail-col">
              <div className="detail-head">
                <strong>{selectedSlice ? selectedSlice.label : `All ${noun}`}</strong>
                <span className="muted-sm">
                  {selectedSlice ? usd(selectedSlice.total) : usd(totalVal)}
                </span>
              </div>

              {selectedCatNode && selectedCatNode.subs.length > 0 && (
                <div className="mini-subs">
                  {selectedCatNode.subs.slice(0, 6).map((s) => (
                    <div key={s.name} className="mini-sub-row">
                      <span>{s.name}</span>
                      <span className="mono">{usd(s.total)}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="top3-box">
                <div className="eyebrow">Top {top3.length} entries</div>
                {top3.length === 0 ? (
                  <p className="muted-sm">None</p>
                ) : (
                  <ol className="top3-list">
                    {top3.map((r) => (
                      <li key={r.id}>
                        <span className="muted-sm mono">{fmtDay(r.date)}</span>
                        <span className="top3-note">{r.note || r.subcategory}</span>
                        <span className="mono">{usd(r.amount)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>

              {matchingRows.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() =>
                    onOpenModal({
                      title: selectedSlice ? selectedSlice.label : `All ${noun}`,
                      subtitle: `${rangeLabel} · personal ${noun}`,
                      rows: matchingRows,
                    })
                  }
                >
                  Show all {matchingRows.length} transactions
                </button>
              )}
            </div>
          </div>
        )
      ) : (
        <div className="cat-bars">
          {items.map((it) => {
            const share = pct(it.total, grandTotal);
            const isOpen = openKeys.has(it.key);
            const matched = rows.filter(
              (r) => r.kind === txKind && r.date >= range[0] && r.date <= range[1] && keyMatch(it.key)(r),
            );
            return (
              <div key={it.key} className="cat-bar-item">
                <button
                  type="button"
                  className="cat-bar-btn"
                  onClick={() =>
                    setOpenKeys((prev) => {
                      const next = new Set(prev);
                      if (next.has(it.key)) next.delete(it.key);
                      else next.add(it.key);
                      return next;
                    })
                  }
                >
                  <span className="cat-bar-name">
                    <span className={`chev ${isOpen ? "open" : ""}`}>▶</span>
                    {it.label}
                  </span>
                  <span className="cat-bar-track">
                    <span
                      className={`cat-bar-fill ${isSpend ? "spend" : "income"}`}
                      style={{ width: `${Math.max(0, (it.total / maxItem) * 100)}%` }}
                    />
                  </span>
                  <span className="mono">{usd(it.total, 0)}</span>
                  <span className="muted-sm">{share >= 0.5 ? `${share.toFixed(0)}%` : ""}</span>
                </button>
                {isOpen && (
                  <div className="cat-bar-detail">
                    {"cat" in it && it.cat && it.cat.subs.length > 0 && (
                      <div className="mini-subs">
                        {it.cat.subs.map((s) => (
                          <div key={s.name} className="mini-sub-row">
                            <span>{s.name} ({s.n})</span>
                            <span className="mono">{usd(s.total)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() =>
                        onOpenModal({
                          title: it.label,
                          subtitle: `${rangeLabel} · personal ${noun}`,
                          rows: matched,
                        })
                      }
                    >
                      Show all {matched.length} transactions
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function AccountingScreen({ db }: AccountingScreenProps) {
  const [groupFilter, setGroupFilter] = useState<"all" | TxGroup>(DEFAULT_GROUP_ID);
  const [preset, setPreset] = useState<PeriodPreset>("ALL");
  const [cfrom, setCfrom] = useState("");
  const [cto, setCto] = useState("");
  const [smoothOn, setSmoothOn] = useState(false);

  // Drill-down selections: year -> month -> week -> day
  const [selYear, setSelYear] = useState<YearSpan | null>(null);
  const [selMonth, setSelMonth] = useState<MonthSpan | null>(null);
  const [selWeek, setSelWeek] = useState<DateRange | null>(null);
  const [selDay, setSelDay] = useState<string | null>(null);

  // Compare Years state
  const [cmpKind, setCmpKind] = useState<"spend" | "income">("spend");
  const [cmpTrim, setCmpTrim] = useState(false);
  const [cmpMode, setCmpMode] = useState<"cdf" | "pdf">("cdf");
  const [cmpOpenCats, setCmpOpenCats] = useState<Set<string>>(new Set());

  // Popups
  const [modal, setModal] = useState<{ title: string; subtitle: string; rows: LedgerRow[] } | null>(null);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);

  const ds = useMemo(
    () => buildAccountingDataset(db, { applySmoothing: smoothOn, includeTms: true }),
    [db, smoothOn],
  );

  const effectiveGroup: "all" | TxGroup = useMemo(() => {
    if (groupFilter === "all" || groupFilter === DEFAULT_GROUP_ID) return groupFilter;
    return ds.customGroups.some((g) => g.id === groupFilter) ? groupFilter : DEFAULT_GROUP_ID;
  }, [groupFilter, ds.customGroups]);

  const groupOptions = useMemo(
    () => [
      { value: DEFAULT_GROUP_ID as "all" | TxGroup, label: ds.defaultGroupName },
      ...ds.customGroups.map((g) => ({ value: g.id as "all" | TxGroup, label: g.name })),
      { value: "all" as const, label: "All" },
    ],
    [ds.defaultGroupName, ds.customGroups],
  );

  const activeRows = useMemo(() => {
    if (effectiveGroup === "all") return ds.allRows;
    if (effectiveGroup === DEFAULT_GROUP_ID) return ds.personalRows;
    return ds.customGroups.find((g) => g.id === effectiveGroup)?.rows ?? [];
  }, [effectiveGroup, ds.allRows, ds.personalRows, ds.customGroups]);

  const activeDeposits = useMemo(() => {
    if (effectiveGroup === "all") return ds.allDeposits;
    if (effectiveGroup === DEFAULT_GROUP_ID) return ds.deposits;
    return ds.customGroups.find((g) => g.id === effectiveGroup)?.deposits ?? [];
  }, [effectiveGroup, ds.allDeposits, ds.deposits, ds.customGroups]);

  const baseRange = useMemo(
    () =>
      resolveAccountingWindow({
        range: preset,
        cfrom,
        cto,
        scopeStart: ds.scopeStart,
        scopeEnd: ds.scopeEnd,
        through: ds.dataThrough,
      }),
    [preset, cfrom, cto, ds.scopeStart, ds.scopeEnd, ds.dataThrough],
  );

  const clipped = useMemo(
    () => clipAccountingTimeline(ds.years, ds.months, baseRange),
    [ds.years, ds.months, baseRange],
  );

  const activeRange: DateRange = useMemo(() => {
    if (selDay) return [selDay, selDay];
    if (selWeek) return selWeek;
    if (selMonth) return [selMonth.start, selMonth.end];
    if (selYear) return [selYear.start, selYear.end];
    return baseRange;
  }, [selDay, selWeek, selMonth, selYear, baseRange]);

  const activeLabel = useMemo(() => {
    if (selDay) return fmtFullDay(selDay);
    if (selWeek) return `${fmtWeek(selWeek)}, ${selWeek[0].slice(0, 4)}`;
    if (selMonth) return fmtMonth(selMonth.m);
    if (selYear) return selYear.y;
    return `${baseRange[0]} → ${baseRange[1]}`;
  }, [selDay, selWeek, selMonth, selYear, baseRange]);

  const curAgg = useMemo(() => aggregateRows(activeRows, activeRange), [activeRows, activeRange]);
  const kept = curAgg.income - curAgg.expense;
  const topCat = curAgg.spend.find((c) => c.total > 0);
  const hasDrill = Boolean(selYear || selMonth || selWeek || selDay || preset !== "ALL");
  const multiYear = clipped.years.length > 1;

  // Bar chart builder
  const buildBarOption = (
    rows: Array<{ key: string; label: string; title: string; inc: number; spend: number }>,
    selectedKey: string | null | undefined,
  ): EChartsCoreOption => {
    const incomeColor = cssVar("--income") || "#20c997";
    const spendColor = cssVar("--spend") || "#ff6b6b";
    const ink = cssVar("--ink") || "#eef2f6";
    const muted = cssVar("--muted") || "#8b949e";
    const surface = cssVar("--surface") || "#181c22";
    const rule = cssVar("--rule") || "#2d333d";
    const grid = cssVar("--grid") || "rgba(128,128,128,0.15)";
    const picked = selectedKey != null;

    return {
      grid: { left: 8, right: 8, top: 20, bottom: 4, containLabel: true },
      tooltip: {
        trigger: "axis",
        confine: true,
        axisPointer: { type: "shadow" },
        backgroundColor: surface,
        borderColor: rule,
        textStyle: { color: ink, fontSize: 12 },
        formatter: (ps: Array<{ dataIndex: number }>) => {
          const d = rows[ps[0]?.dataIndex ?? 0];
          if (!d) return "";
          return `<b>${d.title}</b><br/>Income: ${usd(d.inc)}<br/>Spending: ${usd(d.spend)}<br/>Net: ${usd(d.inc - d.spend)}`;
        },
      },
      xAxis: {
        type: "category",
        data: rows.map((r) => r.label),
        axisTick: { show: false },
        axisLine: { show: false },
        axisLabel: { color: muted, fontSize: 11, interval: rows.length > 14 ? "auto" : 0 },
      },
      yAxis: {
        type: "value",
        axisLabel: { color: muted, fontSize: 11, formatter: (v: number) => shortMoney(v) },
        splitLine: { lineStyle: { color: grid } },
      },
      series: [
        {
          name: "Income",
          type: "bar",
          barMaxWidth: 24,
          data: rows.map((r) => ({
            value: r.inc,
            itemStyle: {
              color: incomeColor,
              opacity: picked && r.key !== selectedKey ? 0.28 : 1,
              borderRadius: r.inc >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4],
            },
          })),
        },
        {
          name: "Spending",
          type: "bar",
          barMaxWidth: 24,
          data: rows.map((r) => ({
            value: r.spend,
            itemStyle: {
              color: spendColor,
              opacity: picked && r.key !== selectedKey ? 0.28 : 1,
              borderRadius: r.spend >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4],
            },
          })),
        },
      ],
    };
  };

  const topChartRows = useMemo(() => {
    if (multiYear) {
      return clipped.years.map((y) => {
        const a = aggregateRows(activeRows, [y.start, y.end]);
        return { key: y.y, label: y.y, title: y.y, inc: a.income, spend: a.expense, year: y };
      });
    }
    return clipped.months.map((m) => {
      const a = aggregateRows(activeRows, [m.start, m.end]);
      return {
        key: m.m,
        label: new Date(`${m.m}-15T00:00:00Z`).toLocaleString("en-US", { timeZone: "UTC", month: "short" }),
        title: fmtMonth(m.m),
        inc: a.income,
        spend: a.expense,
        month: m,
      };
    });
  }, [multiYear, clipped, activeRows]);

  const monthsInSelYear = useMemo(() => {
    if (!selYear) return [];
    return clipped.months
      .filter((m) => m.m.startsWith(selYear.y))
      .map((m) => {
        const a = aggregateRows(activeRows, [m.start, m.end]);
        return {
          key: m.m,
          label: new Date(`${m.m}-15T00:00:00Z`).toLocaleString("en-US", { timeZone: "UTC", month: "short" }),
          title: fmtMonth(m.m),
          inc: a.income,
          spend: a.expense,
          month: m,
        };
      });
  }, [selYear, clipped.months, activeRows]);

  const weeksInSelMonth = useMemo(() => {
    if (!selMonth) return [];
    return selMonth.weeks.map((w) => {
      const a = aggregateRows(activeRows, w);
      return { key: w[0], label: fmtWeek(w), title: `${fmtWeek(w)}, ${w[0].slice(0, 4)}`, inc: a.income, spend: a.expense, week: w };
    });
  }, [selMonth, activeRows]);

  const daysInSelWeek = useMemo(() => {
    if (!selWeek) return [];
    const list: Array<{ key: string; label: string; title: string; inc: number; spend: number }> = [];
    for (let d = selWeek[0]; d <= selWeek[1]; d = addDaysIso(d, 1)) {
      const a = aggregateRows(activeRows, [d, d]);
      const dt = new Date(`${d}T00:00:00Z`);
      const wd = dt.toLocaleString("en-US", { timeZone: "UTC", weekday: "short" });
      list.push({ key: d, label: `${wd} ${dt.getUTCDate()}`, title: fmtFullDay(d), inc: a.income, spend: a.expense });
    }
    return list;
  }, [selWeek, activeRows]);

  // Compare Years data (only shown when unfiltered and spanning multiple years)
  const cmpYears = useMemo(() => {
    const through = ds.dataThrough;
    return ds.years
      .map((y) => ({ ...y, end: y.end < through ? y.end : through }))
      .filter((y) => y.start <= y.end);
  }, [ds.years, ds.dataThrough]);

  const cmpTrimWindow = useMemo(() => {
    const winStart = cmpYears.reduce((m, y) => (y.start.slice(5) > m ? y.start.slice(5) : m), "01-01");
    const winEnd = cmpYears.reduce((m, y) => (y.end.slice(5) < m ? y.end.slice(5) : m), "12-31");
    return { winStart, winEnd, canTrim: cmpYears.some((y) => y.end.slice(5) !== "12-31") && winStart <= winEnd };
  }, [cmpYears]);

  const cmpTableData = useMemo(() => {
    if (cmpYears.length < 2) return null;
    const ranges = cmpYears.map((y): DateRange => {
      if (!cmpTrim || !cmpTrimWindow.canTrim) return [y.start, y.end];
      const a = `${y.y}-${cmpTrimWindow.winStart}`;
      const b = `${y.y}-${cmpTrimWindow.winEnd}`;
      return [a < y.start ? y.start : a, b > y.end ? y.end : b];
    });
    const aggs = ranges.map((r) => aggregateRows(activeRows, r));
    const treeOf = (a: ReturnType<typeof aggregateRows>) => (cmpKind === "spend" ? a.spend : a.incomeTree);
    const totalOf = (a: ReturnType<typeof aggregateRows>) => (cmpKind === "spend" ? a.expense : a.income);
    const byName = aggs.map((a) => new Map(treeOf(a).map((c) => [c.name, c])));
    const names = [...new Set(aggs.flatMap((a) => treeOf(a).map((c) => c.name)))].sort(
      (a, b) =>
        byName.reduce((s, m) => s + (m.get(b)?.total ?? 0), 0) -
        byName.reduce((s, m) => s + (m.get(a)?.total ?? 0), 0),
    );
    return { ranges, aggs, byName, names, totals: aggs.map(totalOf) };
  }, [cmpYears, cmpTrim, cmpTrimWindow, activeRows, cmpKind]);

  const cmpLineOption: EChartsCoreOption | null = useMemo(() => {
    if (cmpYears.length < 2) return null;
    const months = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];
    const txKind = cmpKind === "spend" ? "e" : "i";
    const shownYears = cmpYears.slice(-PALETTE.length);
    const muted = cssVar("--muted") || "#8b949e";
    const ink = cssVar("--ink") || "#eef2f6";
    const surface = cssVar("--surface") || "#181c22";
    const rule = cssVar("--rule") || "#2d333d";
    const grid = cssVar("--grid") || "rgba(128,128,128,0.15)";

    const series = shownYears.map((y, idx) => {
      const yRows = activeRows.filter((r) => r.kind === txKind && r.date >= y.start && r.date <= y.end);
      let run = 0;
      const data = months.map((mo) => {
        const endMo = `${y.y}-${mo}-31`;
        const startMo = `${y.y}-${mo}-01`;
        if (endMo < y.start || startMo > y.end) return null;
        const moSum = Math.round(yRows.filter((r) => r.date.slice(5, 7) === mo).reduce((s, r) => s + r.amount, 0) * 100) / 100;
        if (cmpMode === "cdf") {
          run = Math.round((run + moSum) * 100) / 100;
          return run;
        }
        return moSum;
      });
      return {
        name: y.y,
        type: "line",
        data,
        smooth: false,
        showSymbol: cmpMode === "pdf",
        lineStyle: { width: 2, color: PALETTE[idx % PALETTE.length] },
        itemStyle: { color: PALETTE[idx % PALETTE.length] },
      };
    });

    return {
      grid: { left: 8, right: 12, top: 32, bottom: 4, containLabel: true },
      legend: { top: 0, textStyle: { color: muted, fontSize: 11 } },
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: surface,
        borderColor: rule,
        textStyle: { color: ink, fontSize: 12 },
      },
      xAxis: {
        type: "category",
        data: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
        axisLabel: { color: muted, fontSize: 11 },
      },
      yAxis: {
        type: "value",
        axisLabel: { color: muted, fontSize: 11, formatter: (v: number) => shortMoney(v) },
        splitLine: { lineStyle: { color: grid } },
      },
      series,
    };
  }, [cmpYears, cmpKind, cmpMode, activeRows]);

  const scopedDeposits = useMemo(
    () => activeDeposits.filter((d) => d.date >= activeRange[0] && d.date <= activeRange[1]),
    [activeDeposits, activeRange],
  );
  const depIn = scopedDeposits.filter((d) => d.amount > 0).reduce((s, d) => s + d.amount, 0);
  const depOut = -scopedDeposits.filter((d) => d.amount < 0).reduce((s, d) => s + d.amount, 0);

  const openTxEdit = (txId: string) => {
    const found = db.transactions.find((t) => t.id === txId);
    if (found) {
      setModal(null);
      setEditingTx(found);
    }
  };

  return (
    <div className="page-pad">
      {/* Period preset bar */}
      <div className="card filter-card">
        {ds.customGroups.length > 0 && (
          <div style={{ marginBottom: 8 }}>
            <PillSelector
              value={effectiveGroup}
              onChange={(val) => {
                setGroupFilter(val);
                setCmpOpenCats(new Set());
              }}
              options={groupOptions}
            />
          </div>
        )}
        <div className="period-pills">
          {PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              className={preset === p ? "active" : ""}
              onClick={() => {
                const next = preset === p && p !== "ALL" ? "ALL" : p;
                if (next === "CUSTOM" && !cfrom) {
                  setCfrom(baseRange[0]);
                  setCto(baseRange[1]);
                }
                setPreset(next);
                setSelYear(null);
                setSelMonth(null);
                setSelWeek(null);
                setSelDay(null);
              }}
            >
              {p}
            </button>
          ))}
        </div>

        {preset === "CUSTOM" && (
          <div className="inline-form" style={{ marginTop: 8 }}>
            <input type="date" value={cfrom || baseRange[0]} onChange={(e) => setCfrom(e.target.value)} />
            <span>to</span>
            <input type="date" value={cto || baseRange[1]} onChange={(e) => setCto(e.target.value)} />
          </div>
        )}

        <div className="scope-bar">
          <span className="muted-sm">
            Scope: <strong>{activeLabel}</strong>
          </span>
          {hasDrill && (
            <button
              type="button"
              className="btn-link"
              onClick={() => {
                setPreset("ALL");
                setSelYear(null);
                setSelMonth(null);
                setSelWeek(null);
                setSelDay(null);
              }}
            >
              Reset
            </button>
          )}
        </div>

        {ds.appliedSmoothing.length > 0 && (
          <label className="inline-check" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={smoothOn} onChange={(e) => setSmoothOn(e.target.checked)} />
            <span>
              Spread{" "}
              {ds.appliedSmoothing
                .map((s) => `${s.rule.label} (${usd(s.total / s.months)}/mo)`)
                .join("; ")}
            </span>
          </label>
        )}
      </div>

      {/* KPIs */}
      <div className="kpi-grid">
        <div className="kpi-tile">
          <span className="eyebrow">Income</span>
          <span className="kpi-val amt-inc">{usd(curAgg.income, 0)}</span>
          <span className="muted-sm">{curAgg.nIncome} entries</span>
        </div>
        <div className="kpi-tile">
          <span className="eyebrow">Spending</span>
          <span className="kpi-val amt-exp">{usd(curAgg.expense, 0)}</span>
          <span className="muted-sm">
            {curAgg.nExpense} entries{curAgg.refunds.n ? ` (${curAgg.refunds.n} refunds)` : ""}
          </span>
        </div>
        <div className="kpi-tile">
          <span className="eyebrow">Kept</span>
          <span className={`kpi-val ${kept >= 0 ? "amt-inc" : "amt-exp"}`}>{usd(kept, 0)}</span>
          <span className="muted-sm">
            {curAgg.income > 0 ? `${Math.round(pct(kept, curAgg.income))}% of income` : "—"}
          </span>
        </div>
        <div className="kpi-tile">
          <span className="eyebrow">Top Category</span>
          <span className="kpi-val small-text">{topCat ? topCat.name : "—"}</span>
          <span className="muted-sm">
            {topCat ? `${usd(topCat.total, 0)} · ${Math.round(pct(topCat.total, curAgg.expense))}%` : ""}
          </span>
        </div>
      </div>

      {/* Primary Year or Month Bar Chart */}
      <section className="card section-card">
        <div className="section-head">
          <div>
            <h3>{multiYear ? "Year by Year" : "Month by Month"}</h3>
            <p className="muted-sm">Tap a bar to drill down; tap again to go back up.</p>
          </div>
        </div>
        <EChart
          option={buildBarOption(topChartRows, multiYear ? selYear?.y : selMonth?.m)}
          height={220}
          columnCount={topChartRows.length}
          onColumnClick={(idx) => {
            const row = topChartRows[idx];
            if (!row) return;
            if (multiYear && "year" in row && row.year) {
              setSelYear((cur) => (cur?.y === row.year!.y ? null : row.year!));
              setSelMonth(null);
              setSelWeek(null);
              setSelDay(null);
            } else if ("month" in row && row.month) {
              setSelMonth((cur) => (cur?.m === row.month!.m ? null : row.month!));
              setSelWeek(null);
              setSelDay(null);
            }
          }}
        />
      </section>

      {/* Drill-down: Months in selected year */}
      {multiYear && selYear && (
        <section className="card section-card">
          <h3>Months in {selYear.y}</h3>
          <EChart
            option={buildBarOption(monthsInSelYear, selMonth?.m)}
            height={200}
            columnCount={monthsInSelYear.length}
            onColumnClick={(idx) => {
              const row = monthsInSelYear[idx];
              if (!row) return;
              setSelMonth((cur) => (cur?.m === row.month.m ? null : row.month));
              setSelWeek(null);
              setSelDay(null);
            }}
          />
        </section>
      )}

      {/* Drill-down: Weeks in selected month */}
      {selMonth && (
        <section className="card section-card">
          <h3>Weeks in {fmtMonth(selMonth.m)}</h3>
          <EChart
            option={buildBarOption(weeksInSelMonth, selWeek?.[0])}
            height={190}
            columnCount={weeksInSelMonth.length}
            onColumnClick={(idx) => {
              const row = weeksInSelMonth[idx];
              if (!row) return;
              setSelWeek((cur) => (cur?.[0] === row.week[0] ? null : row.week));
              setSelDay(null);
            }}
          />
        </section>
      )}

      {/* Drill-down: Days in selected week */}
      {selWeek && (
        <section className="card section-card">
          <h3>Days in {fmtWeek(selWeek)}</h3>
          <EChart
            option={buildBarOption(daysInSelWeek, selDay)}
            height={180}
            columnCount={daysInSelWeek.length}
            onColumnClick={(idx) => {
              const row = daysInSelWeek[idx];
              if (!row) return;
              setSelDay((cur) => (cur === row.key ? null : row.key));
            }}
          />
        </section>
      )}

      {/* Spending & Income Explorers */}
      <ExplorerPanel
        title="Personal Spending"
        kind="spend"
        rows={activeRows}
        allRows={activeRows}
        range={activeRange}
        rangeLabel={activeLabel}
        onOpenModal={setModal}
      />

      <ExplorerPanel
        title="Personal Income"
        kind="income"
        rows={activeRows}
        allRows={activeRows}
        range={activeRange}
        rangeLabel={activeLabel}
        onOpenModal={setModal}
      />

      {/* Compare Years (only when unfiltered & multi-year) */}
      {!hasDrill && cmpTableData && cmpLineOption && (
        <section className="card section-card">
          <div className="section-head">
            <div>
              <h3>Compare Years</h3>
              <p className="muted-sm">Personal {cmpKind === "spend" ? "spending" : "income"} across years</p>
            </div>
            <div className="seg-tabs compact">
              <button type="button" className={cmpKind === "spend" ? "active" : ""} onClick={() => setCmpKind("spend")}>
                Spend
              </button>
              <button type="button" className={cmpKind === "income" ? "active" : ""} onClick={() => setCmpKind("income")}>
                Income
              </button>
            </div>
          </div>

          {cmpTrimWindow.canTrim && (
            <label className="inline-check" style={{ marginBottom: 10 }}>
              <input type="checkbox" checked={cmpTrim} onChange={(e) => setCmpTrim(e.target.checked)} />
              Trim every year to {fmtDay(`2024-${cmpTrimWindow.winStart}`)}–{fmtDay(`2024-${cmpTrimWindow.winEnd}`)}
            </label>
          )}

          <div className="tbl-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Category</th>
                  {cmpYears.map((y) => (
                    <th key={y.y} className="num">{y.y}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="total-row">
                  <td><strong>Total</strong></td>
                  {cmpTableData.totals.map((v, yi) => (
                    <td
                      key={cmpYears[yi].y}
                      className="num clickable mono"
                      onClick={() =>
                        setModal({
                          title: `All ${cmpKind === "spend" ? "spending" : "income"} · ${cmpYears[yi].y}`,
                          subtitle: `${cmpTableData.ranges[yi][0]} → ${cmpTableData.ranges[yi][1]}`,
                          rows: activeRows.filter(
                            (r) =>
                              r.kind === (cmpKind === "spend" ? "e" : "i") &&
                              r.date >= cmpTableData.ranges[yi][0] &&
                              r.date <= cmpTableData.ranges[yi][1],
                          ),
                        })
                      }
                    >
                      {shortMoney(v)}
                    </td>
                  ))}
                </tr>
                {cmpTableData.names.map((catName) => {
                  const isOpen = cmpOpenCats.has(catName);
                  const subs = [
                    ...new Set(
                      cmpTableData.byName.flatMap((m) => m.get(catName)?.subs.map((s) => s.name) ?? []),
                    ),
                  ];
                  const multiSubs = subs.length > 1 || (subs.length === 1 && subs[0] !== "no subcategory");
                  return (
                    <>
                      <tr key={catName}>
                        <td>
                          {multiSubs ? (
                            <button
                              type="button"
                              className="row-expand-btn"
                              onClick={() =>
                                setCmpOpenCats((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(catName)) next.delete(catName);
                                  else next.add(catName);
                                  return next;
                                })
                              }
                            >
                              <span className={`chev ${isOpen ? "open" : ""}`}>▶</span>
                              {catName}
                            </button>
                          ) : (
                            catName
                          )}
                        </td>
                        {cmpYears.map((y, yi) => {
                          const v = cmpTableData.byName[yi].get(catName)?.total ?? 0;
                          const prev = yi > 0 ? (cmpTableData.byName[yi - 1].get(catName)?.total ?? 0) : null;
                          const d = prev !== null ? v - prev : null;
                          return (
                            <td
                              key={y.y}
                              className="num clickable mono"
                              onClick={() =>
                                setModal({
                                  title: `${catName} · ${y.y}`,
                                  subtitle: `${cmpTableData.ranges[yi][0]} → ${cmpTableData.ranges[yi][1]}`,
                                  rows: activeRows.filter(
                                    (r) =>
                                      r.kind === (cmpKind === "spend" ? "e" : "i") &&
                                      r.category === catName &&
                                      r.date >= cmpTableData.ranges[yi][0] &&
                                      r.date <= cmpTableData.ranges[yi][1],
                                  ),
                                })
                              }
                            >
                              <div>{shortMoney(v)}</div>
                              {d !== null && Math.abs(d) >= 1 && (
                                <div className={`delta-sm ${d > 0 ? "amt-exp" : "amt-inc"}`}>
                                  {d > 0 ? "+" : "−"}
                                  {shortMoney(Math.abs(d)).replace("$", "")}
                                  {prev && prev > 0 ? `/${Math.round(pct(d, prev))}%` : ""}
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                      {isOpen &&
                        subs.map((subName) => (
                          <tr key={`${catName}::${subName}`} className="sub-row">
                            <td style={{ paddingLeft: 24 }}>{subName}</td>
                            {cmpYears.map((y, yi) => {
                              const sv =
                                cmpTableData.byName[yi].get(catName)?.subs.find((s) => s.name === subName)?.total ?? 0;
                              return (
                                <td
                                  key={y.y}
                                  className="num clickable mono"
                                  onClick={() =>
                                    setModal({
                                      title: `${catName} › ${subName} · ${y.y}`,
                                      subtitle: `${cmpTableData.ranges[yi][0]} → ${cmpTableData.ranges[yi][1]}`,
                                      rows: activeRows.filter(
                                        (r) =>
                                          r.kind === (cmpKind === "spend" ? "e" : "i") &&
                                          r.category === catName &&
                                          r.subcategory === subName &&
                                          r.date >= cmpTableData.ranges[yi][0] &&
                                          r.date <= cmpTableData.ranges[yi][1],
                                      ),
                                    })
                                  }
                                >
                                  {shortMoney(sv)}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                    </>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="section-head" style={{ marginTop: 18 }}>
            <h4>{cmpMode === "cdf" ? "Cumulative through the year" : "Per month"}</h4>
            <div className="seg-tabs compact">
              <button type="button" className={cmpMode === "cdf" ? "active" : ""} onClick={() => setCmpMode("cdf")}>
                CDF
              </button>
              <button type="button" className={cmpMode === "pdf" ? "active" : ""} onClick={() => setCmpMode("pdf")}>
                Monthly
              </button>
            </div>
          </div>
          <EChart option={cmpLineOption} height={220} />
        </section>
      )}

      {/* Investment Deposits */}
      {activeDeposits.length > 0 && (
        <section className="card section-card">
          <h3>Investment Deposits</h3>
          <div className="summary-strip" style={{ marginBottom: 10 }}>
            <div className="strip-cell">
              <span className="eyebrow">Deposited</span>
              <span className="val">{usd(depIn, 0)}</span>
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Withdrawn</span>
              <span className="val">{usd(depOut, 0)}</span>
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Net</span>
              <span className="val">{usd(depIn - depOut, 0)}</span>
            </div>
          </div>
          <div className="tbl-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>From</th>
                  <th>To</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {[...scopedDeposits].reverse().slice(0, 20).map((d, idx) => (
                  <tr key={`${d.date}-${idx}`}>
                    <td className="mono">{d.date}</td>
                    <td>{d.amount >= 0 ? d.from : d.account}</td>
                    <td>{d.amount >= 0 ? d.account : d.from}</td>
                    <td className="num mono">{usd(Math.abs(d.amount))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Groups Summary (Fallback default + ordered custom groups; tap to inspect) */}
      <section className="card section-card">
        <h3>Groups Summary (All Time)</h3>
        <div className="groups-grid">
          <button
            type="button"
            className={`group-box clickable ${effectiveGroup === DEFAULT_GROUP_ID ? "active" : ""}`}
            onClick={() => setGroupFilter(DEFAULT_GROUP_ID)}
          >
            <strong>{ds.defaultGroupName}</strong>
            <div className="mini-sub-row"><span>Income</span><span className="mono">{usd(ds.groups[DEFAULT_GROUP_ID].income)}</span></div>
            <div className="mini-sub-row"><span>Spending</span><span className="mono">{usd(ds.groups[DEFAULT_GROUP_ID].expense)}</span></div>
            <div className="mini-sub-row"><span>Net</span><span className="mono">{usd(ds.groups[DEFAULT_GROUP_ID].income - ds.groups[DEFAULT_GROUP_ID].expense)}</span></div>
          </button>
          {ds.customGroups.map((cg) => (
            <button
              key={cg.id}
              type="button"
              className={`group-box clickable ${effectiveGroup === cg.id ? "active" : ""}`}
              onClick={() => setGroupFilter(cg.id)}
            >
              <strong>{cg.name}</strong>
              <div className="mini-sub-row"><span>Spent / Invested</span><span className="mono">{usd(cg.expense)}</span></div>
              <div className="mini-sub-row"><span>Money In</span><span className="mono">{usd(cg.income)}</span></div>
            </button>
          ))}
        </div>
      </section>

      {modal && (
        <TxPopupModal
          title={modal.title}
          subtitle={modal.subtitle}
          rows={modal.rows}
          onClose={() => setModal(null)}
          onEditTx={openTxEdit}
        />
      )}

      {editingTx && (
        <TransactionSheet db={db} initial={editingTx} onClose={() => setEditingTx(null)} />
      )}
    </div>
  );
}
