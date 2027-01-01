import { Fragment, useMemo, useState } from "react";
import type { EChartsCoreOption } from "echarts";
import {
  addDaysIso,
  aggregateRows,
  buildAccountingDataset,
  centsPerPoint,
  clipAccountingTimeline,
  DEFAULT_GROUP_ID,
  filterLedgerRows,
  formatCategoryFilterLabel,
  isSameCategoryFilter,
  matchesCategoryFilter,
  resolveAccountingWindow,
  summarizePoints,
  toggleCategoryFilter,
  type CategoryFilter,
  type CategoryTreeNode,
  type DateRange,
  type FinDb,
  type LedgerRow,
  type MonthSpan,
  type PeriodPreset,
  type PointsTotals,
  type Transaction,
  type TxGroup,
  type YearSpan,
} from "@finalyzer/core";
import { EChart, cssVar } from "../components/EChart";
import { PillSelector } from "../components/PickerSheet";
import { TxPopupModal } from "../components/TxPopupModal";
import { TransactionSheet } from "../components/TransactionSheet";
import { fmtDay, fmtFullDay, fmtMonth, fmtPoints, fmtPointsSubtext, fmtWeek, pct, shortMoney, usd } from "../utils/format";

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

interface PieSliceItem {
  key: string;
  label: string;
  total: number;
  n: number;
  points: PointsTotals;
  category: string;
  subcategory?: string;
}

interface PieSlice extends PieSliceItem {
  color: string;
  folded?: PieSliceItem[];
}

function foldSlices(
  items: PieSliceItem[],
  rankOrder: string[],
  otherNoun: string,
  baseRows: LedgerRow[],
  kind: "spend" | "income",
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
  const otherFilter: CategoryFilter = {
    kind,
    category: "__other",
    folded: rest.map((f) => ({ category: f.category, subcategory: f.subcategory })),
  };
  return [
    ...head,
    {
      key: "__other",
      category: "__other",
      label: `Other (${rest.length} ${otherNoun})`,
      total: Math.round(rest.reduce((s, x) => s + x.total, 0) * 100) / 100,
      n: rest.reduce((s, x) => s + x.n, 0),
      points: summarizePoints(baseRows.filter((r) => matchesCategoryFilter(r, otherFilter))),
      color: OTHER_COLOR,
      folded: rest,
    },
  ];
}

interface ExplorerPanelProps {
  title: string;
  kind: "spend" | "income";
  rows: LedgerRow[];
  allRows: LedgerRow[];
  range: DateRange;
  rangeLabel: string;
  activeFilter: CategoryFilter | null;
  onToggleFilter: (target: CategoryFilter) => void;
  onClearFilter: () => void;
  onOpenModal: (opts: { title: string; subtitle: string; rows: LedgerRow[] }) => void;
}

function ExplorerPanel({
  title,
  kind,
  rows,
  allRows,
  range,
  rangeLabel,
  activeFilter,
  onToggleFilter,
  onClearFilter,
  onOpenModal,
}: ExplorerPanelProps) {
  const isSpend = kind === "spend";
  const txKind = isSpend ? "e" : "i";
  const noun = isSpend ? "spending" : "income";

  const [view, setView] = useState<"pie" | "list">("pie");
  const [level, setLevel] = useState<"category" | "subcategory">("category");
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
      return tree.map((c) => ({
        key: c.name,
        label: c.name,
        total: c.total,
        n: c.n,
        points: c.points,
        category: c.name,
        subcategory: undefined as string | undefined,
        cat: c,
      }));
    }
    return tree.flatMap((c) =>
      c.subs.map((s) => ({
        key: `${c.name}${SEP}${s.name}`,
        label: s.name === "no subcategory" ? `${c.name} (no sub)` : `${c.name} › ${s.name}`,
        total: s.total,
        n: s.n,
        points: s.points,
        category: c.name,
        subcategory: s.name,
      })),
    );
  }, [tree, level]);

  const baseRangeRows = useMemo(
    () => rows.filter((r) => r.kind === txKind && r.date >= range[0] && r.date <= range[1]),
    [rows, txKind, range],
  );

  const slices = useMemo(
    () => foldSlices(items, rankOrder, level === "category" ? "categories" : "subcategories", baseRangeRows, kind),
    [items, rankOrder, level, baseRangeRows, kind],
  );

  const sliceToFilter = (s: PieSlice): CategoryFilter =>
    s.key === "__other"
      ? {
          kind,
          category: "__other",
          folded: (s.folded ?? []).map((f) => ({ category: f.category, subcategory: f.subcategory })),
          label: s.label,
        }
      : {
          kind,
          category: s.category,
          subcategory: s.subcategory,
        };

  const isSliceHighlighted = (s: PieSlice): boolean => {
    if (!activeFilter) return false;
    if (activeFilter.category === "__other") {
      return s.key === "__other";
    }
    if (level === "category") {
      if (s.key === "__other") {
        return Boolean(s.folded?.some((f) => f.category === activeFilter.category));
      }
      return s.category === activeFilter.category;
    }
    if (activeFilter.subcategory !== undefined) {
      if (s.key === "__other") {
        return Boolean(
          s.folded?.some(
            (f) => f.category === activeFilter.category && f.subcategory === activeFilter.subcategory,
          ),
        );
      }
      return s.category === activeFilter.category && s.subcategory === activeFilter.subcategory;
    }
    if (s.key === "__other") {
      return Boolean(s.folded?.some((f) => f.category === activeFilter.category));
    }
    return s.category === activeFilter.category;
  };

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
              opacity: activeFilter && !isSliceHighlighted(s) ? 0.35 : 1,
            },
          })),
        },
      ],
    };
  }, [slices, activeFilter, level]);

  const matchingRows = useMemo(() => {
    if (!activeFilter) return baseRangeRows;
    return baseRangeRows.filter((r) => matchesCategoryFilter(r, activeFilter));
  }, [baseRangeRows, activeFilter]);

  const detailTotal = useMemo(
    () => (activeFilter ? Math.round(matchingRows.reduce((s, r) => s + r.amount, 0) * 100) / 100 : totalVal),
    [activeFilter, matchingRows, totalVal],
  );

  const detailPoints = useMemo(
    () => (isSpend ? summarizePoints(matchingRows) : { count: 0, points: 0, value: 0, cpp: null }),
    [isSpend, matchingRows],
  );
  const detailPointsText = fmtPointsSubtext(detailPoints.points, detailPoints.cpp);
  const totalPointsText = isSpend ? fmtPointsSubtext(agg.points.points, agg.points.cpp) : null;

  const top3 = useMemo(
    () =>
      [...matchingRows]
        .filter((r) => r.amount > 0 || Boolean(r.points))
        .sort((a, b) => b.amount - a.amount || (b.points ?? 0) - (a.points ?? 0))
        .slice(0, 3),
    [matchingRows],
  );

  const selectedCatNode = useMemo(() => {
    if (!activeFilter || activeFilter.category === "__other") return null;
    return tree.find((c) => c.name === activeFilter.category) ?? null;
  }, [activeFilter, tree]);

  const activeOtherSlice = useMemo(
    () => (activeFilter?.category === "__other" ? slices.find((s) => s.key === "__other") ?? null : null),
    [activeFilter, slices],
  );

  const maxItem = Math.max(1, ...items.map((i) => i.total));
  const grandTotal = items.reduce((s, i) => s + i.total, 0);
  const activeFilterText = activeFilter ? formatCategoryFilterLabel(activeFilter) : null;

  return (
    <section className="card section-card">
      <div className="section-head">
        <div>
          <h3>{title}</h3>
          <p className="muted-sm">
            <strong>{usd(totalVal)}</strong> · {totalCount} {totalCount === 1 ? "entry" : "entries"}
            {isSpend && agg.refunds.n > 0 ? ` (${agg.refunds.n} refunds)` : ""}
            {totalPointsText ? ` · ${totalPointsText}` : ""}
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
              onClick={() => setLevel("category")}
            >
              Cat
            </button>
            <button
              type="button"
              className={level === "subcategory" ? "active" : ""}
              onClick={() => setLevel("subcategory")}
            >
              Sub
            </button>
          </div>
        </div>
      </div>

      {activeFilter && view === "list" && (
        <div className="active-filter-bar compact" role="status">
          <span className="active-filter-chip">
            <span className="active-filter-kind">Filtered:</span>{" "}
            <strong>{activeFilterText}</strong>
          </span>
          <button
            type="button"
            className="btn btn-sm btn-ghost deselect-btn"
            onClick={onClearFilter}
          >
            Deselect ×
          </button>
        </div>
      )}

      {view === "pie" ? (
        slices.length === 0 ? (
          <div>
            {activeFilter && (
              <div className="active-filter-bar compact" role="status" style={{ marginBottom: 8 }}>
                <span className="active-filter-chip">
                  <span className="active-filter-kind">Filtered:</span>{" "}
                  <strong>{activeFilterText}</strong>
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost deselect-btn"
                  onClick={onClearFilter}
                >
                  Deselect ×
                </button>
              </div>
            )}
            <p className="muted-sm">No {noun} in this period.</p>
          </div>
        ) : (
          <div className="pie-layout">
            <div className="pie-col">
              <EChart
                option={pieOption}
                height={210}
                onSliceClick={(idx) => {
                  const s = slices[idx];
                  if (s) onToggleFilter(sliceToFilter(s));
                }}
              />
              <ul className="legend-list">
                {slices.map((s) => {
                  const p = pct(s.total, slices.reduce((a, b) => a + b.total, 0));
                  const highlighted = isSliceHighlighted(s);
                  return (
                    <li key={s.key}>
                      <button
                        type="button"
                        className={highlighted ? "active" : ""}
                        aria-pressed={highlighted}
                        onClick={() => onToggleFilter(sliceToFilter(s))}
                      >
                        <span className="mm-pct-badge" style={{ background: s.color }}>
                          {p >= 0.5 ? `${p.toFixed(0)}%` : "<1%"}
                        </span>
                        <span className="leg-name">{s.label}</span>
                        <span className="amt-stack tabular">
                          <span className="leg-amt mono">{usd(s.total)}</span>
                          {s.points.points > 0 && (
                            <span className="mm-tx-native">
                              {fmtPointsSubtext(s.points.points, s.points.cpp)}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="detail-col">
              <div className="detail-head">
                <div className="detail-head-title">
                  <strong>{activeFilterText ?? `All ${noun}`}</strong>
                  <span className="amt-stack tabular">
                    <span className="muted-sm mono">{usd(detailTotal)}</span>
                    {detailPointsText && <span className="mm-tx-native">{detailPointsText}</span>}
                  </span>
                </div>
                {activeFilter && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost deselect-btn"
                    onClick={onClearFilter}
                  >
                    Deselect ×
                  </button>
                )}
              </div>

              {selectedCatNode && selectedCatNode.subs.length > 0 && (
                <div className="mini-subs">
                  <div className="eyebrow">Subcategories (tap to filter)</div>
                  {selectedCatNode.subs.map((s) => {
                    const subTarget: CategoryFilter = {
                      kind,
                      category: selectedCatNode.name,
                      subcategory: s.name,
                    };
                    const isSubActive = isSameCategoryFilter(activeFilter, subTarget);
                    const subPts = fmtPointsSubtext(s.points.points, s.points.cpp);
                    return (
                      <button
                        key={s.name}
                        type="button"
                        className={`mini-sub-btn ${isSubActive ? "active" : ""}`}
                        aria-pressed={isSubActive}
                        onClick={() => onToggleFilter(subTarget)}
                      >
                        <span>
                          {s.name} ({s.n})
                        </span>
                        <span className="amt-stack tabular">
                          <span className="mono">{usd(s.total)}</span>
                          {subPts && <span className="mm-tx-native">{subPts}</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {activeOtherSlice?.folded && activeOtherSlice.folded.length > 0 && (
                <div className="mini-subs">
                  <div className="eyebrow">Included in Other (tap to filter)</div>
                  {activeOtherSlice.folded.map((f) => {
                    const fPts = fmtPointsSubtext(f.points.points, f.points.cpp);
                    return (
                      <button
                        key={f.key}
                        type="button"
                        className="mini-sub-btn"
                        onClick={() =>
                          onToggleFilter({
                            kind,
                            category: f.category,
                            subcategory: f.subcategory,
                          })
                        }
                      >
                        <span>
                          {f.label} ({f.n})
                        </span>
                        <span className="amt-stack tabular">
                          <span className="mono">{usd(f.total)}</span>
                          {fPts && <span className="mm-tx-native">{fPts}</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="top3-box">
                <div className="eyebrow">Top {top3.length} entries</div>
                {top3.length === 0 ? (
                  <p className="muted-sm">None</p>
                ) : (
                  <ol className="top3-list">
                    {top3.map((r) => {
                      const rowPts = r.points
                        ? fmtPointsSubtext(r.points, centsPerPoint(r.points, r.pointsCashPrice, r.amount))
                        : null;
                      return (
                        <li key={r.id}>
                          <span className="muted-sm mono">{fmtDay(r.date)}</span>
                          <span className="top3-note">{r.note || r.subcategory}</span>
                          <span className="amt-stack tabular">
                            <span className="mono">{usd(r.amount)}</span>
                            {rowPts && <span className="mm-tx-native">{rowPts}</span>}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>

              {matchingRows.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() =>
                    onOpenModal({
                      title: activeFilterText ?? `All ${noun}`,
                      subtitle: `${rangeLabel} · ${noun}`,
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
            const itemTarget: CategoryFilter = {
              kind,
              category: it.category,
              subcategory: it.subcategory,
            };
            const isExactActive = isSameCategoryFilter(activeFilter, itemTarget);
            const isParentOfActiveSub =
              level === "category" &&
              activeFilter?.category === it.category &&
              activeFilter?.subcategory !== undefined;
            const isHighlighted = isExactActive || isParentOfActiveSub;
            const isOpen = openKeys.has(it.key) || isHighlighted;
            const itemRows = rows.filter(
              (r) =>
                r.kind === txKind &&
                r.date >= range[0] &&
                r.date <= range[1] &&
                matchesCategoryFilter(r, isParentOfActiveSub ? activeFilter : itemTarget),
            );
            const modalTitle = isParentOfActiveSub && activeFilterText ? activeFilterText : it.label;

            return (
              <div key={it.key} className="cat-bar-item">
                <button
                  type="button"
                  className={`cat-bar-btn ${isHighlighted ? "active" : ""}`}
                  aria-pressed={isHighlighted}
                  onClick={() => {
                    onToggleFilter(itemTarget);
                    setOpenKeys((prev) => {
                      const next = new Set(prev);
                      if (isExactActive) next.delete(it.key);
                      else next.add(it.key);
                      return next;
                    });
                  }}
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
                  <span className="amt-stack tabular">
                    <span className="mono">{usd(it.total, 0)}</span>
                    {it.points.points > 0 && (
                      <span className="mm-tx-native">
                        {fmtPointsSubtext(it.points.points, it.points.cpp)}
                      </span>
                    )}
                  </span>
                  <span className="muted-sm">{share >= 0.5 ? `${share.toFixed(0)}%` : ""}</span>
                </button>
                {isOpen && (
                  <div className="cat-bar-detail">
                    {"cat" in it && it.cat && it.cat.subs.length > 0 && (
                      <div className="mini-subs">
                        {it.cat.subs.map((s) => {
                          const subTarget: CategoryFilter = {
                            kind,
                            category: it.category,
                            subcategory: s.name,
                          };
                          const isSubActive = isSameCategoryFilter(activeFilter, subTarget);
                          const subPts = fmtPointsSubtext(s.points.points, s.points.cpp);
                          return (
                            <button
                              key={s.name}
                              type="button"
                              className={`mini-sub-btn ${isSubActive ? "active" : ""}`}
                              aria-pressed={isSubActive}
                              onClick={() => onToggleFilter(subTarget)}
                            >
                              <span>
                                {s.name} ({s.n})
                              </span>
                              <span className="amt-stack tabular">
                                <span className="mono">{usd(s.total)}</span>
                                {subPts && <span className="mm-tx-native">{subPts}</span>}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() =>
                        onOpenModal({
                          title: modalTitle,
                          subtitle: `${rangeLabel} · ${noun}`,
                          rows: itemRows,
                        })
                      }
                    >
                      Show all {itemRows.length} transactions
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
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter | null>(null);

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

  const selectGroup = (val: "all" | TxGroup) => {
    setGroupFilter(val);
    setCategoryFilter(null);
    setCmpOpenCats(new Set());
  };

  const handleToggleCategoryFilter = (target: CategoryFilter) => {
    const next = toggleCategoryFilter(categoryFilter, target);
    setCategoryFilter(next);
    if (next) setCmpKind(next.kind);
  };

  const clearCategoryFilter = () => setCategoryFilter(null);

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

  const filteredRows = useMemo(
    () => filterLedgerRows(activeRows, categoryFilter),
    [activeRows, categoryFilter],
  );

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

  const unfilteredAgg = useMemo(() => aggregateRows(activeRows, activeRange), [activeRows, activeRange]);
  const curAgg = useMemo(() => aggregateRows(filteredRows, activeRange), [filteredRows, activeRange]);
  const kept = curAgg.income - curAgg.expense;
  const topCat = curAgg.spend.find((c) => c.total > 0);
  const hasDateDrill = Boolean(selYear || selMonth || selWeek || selDay || preset !== "ALL");
  const hasAnyFilter = hasDateDrill || Boolean(categoryFilter);
  const filterLabel = categoryFilter ? formatCategoryFilterLabel(categoryFilter) : null;
  const multiYear = clipped.years.length > 1;

  // Filtered KPI helpers
  const filteredIsSpend = categoryFilter?.kind === "spend";
  const filteredVal = categoryFilter ? (filteredIsSpend ? curAgg.expense : curAgg.income) : 0;
  const filteredCount = categoryFilter ? (filteredIsSpend ? curAgg.nExpense : curAgg.nIncome) : 0;
  const totalKindVal = categoryFilter ? (filteredIsSpend ? unfilteredAgg.expense : unfilteredAgg.income) : 0;
  const filteredShare = totalKindVal > 0 ? pct(filteredVal, totalKindVal) : 0;
  const filteredTopEntry = categoryFilter
    ? (filteredIsSpend ? curAgg.topExpenses : curAgg.topIncome)[0] ?? null
    : null;
  const filteredTopSub = useMemo(() => {
    if (!categoryFilter || categoryFilter.category === "__other" || categoryFilter.subcategory !== undefined) {
      return null;
    }
    const tree = categoryFilter.kind === "spend" ? curAgg.spend : curAgg.incomeTree;
    const node = tree.find((c) => c.name === categoryFilter.category);
    return node?.subs.find((s) => s.total > 0) ?? null;
  }, [categoryFilter, curAgg]);

  // Bar chart builder
  const buildBarOption = (
    rows: Array<{ key: string; label: string; title: string; inc: number; spend: number; points: PointsTotals }>,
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

    if (categoryFilter) {
      const isSpend = categoryFilter.kind === "spend";
      const barColor = isSpend ? spendColor : incomeColor;
      const seriesName = filterLabel ?? (isSpend ? "Spending" : "Income");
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
            const val = isSpend ? d.spend : d.inc;
            const ptsText = isSpend ? fmtPointsSubtext(d.points.points, d.points.cpp) : null;
            return `<b>${d.title}</b><br/>${seriesName}: ${usd(val)}${ptsText ? `<br/>Points: ${ptsText}` : ""}`;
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
            name: seriesName,
            type: "bar",
            barMaxWidth: 32,
            data: rows.map((r) => {
              const v = isSpend ? r.spend : r.inc;
              return {
                value: v,
                itemStyle: {
                  color: barColor,
                  opacity: picked && r.key !== selectedKey ? 0.28 : 1,
                  borderRadius: v >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4],
                },
              };
            }),
          },
        ],
      };
    }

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
          const ptsText = fmtPointsSubtext(d.points.points, d.points.cpp);
          return `<b>${d.title}</b><br/>Income: ${usd(d.inc)}<br/>Spending: ${usd(d.spend)}${ptsText ? `<br/>Points: ${ptsText}` : ""}<br/>Net: ${usd(d.inc - d.spend)}`;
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
        const a = aggregateRows(filteredRows, [y.start, y.end]);
        return { key: y.y, label: y.y, title: y.y, inc: a.income, spend: a.expense, points: a.points, year: y };
      });
    }
    return clipped.months.map((m) => {
      const a = aggregateRows(filteredRows, [m.start, m.end]);
      return {
        key: m.m,
        label: new Date(`${m.m}-15T00:00:00Z`).toLocaleString("en-US", { timeZone: "UTC", month: "short" }),
        title: fmtMonth(m.m),
        inc: a.income,
        spend: a.expense,
        points: a.points,
        month: m,
      };
    });
  }, [multiYear, clipped, filteredRows]);

  const monthsInSelYear = useMemo(() => {
    if (!selYear) return [];
    return clipped.months
      .filter((m) => m.m.startsWith(selYear.y))
      .map((m) => {
        const a = aggregateRows(filteredRows, [m.start, m.end]);
        return {
          key: m.m,
          label: new Date(`${m.m}-15T00:00:00Z`).toLocaleString("en-US", { timeZone: "UTC", month: "short" }),
          title: fmtMonth(m.m),
          inc: a.income,
          spend: a.expense,
          points: a.points,
          month: m,
        };
      });
  }, [selYear, clipped.months, filteredRows]);

  const weeksInSelMonth = useMemo(() => {
    if (!selMonth) return [];
    return selMonth.weeks.map((w) => {
      const a = aggregateRows(filteredRows, w);
      return {
        key: w[0],
        label: fmtWeek(w),
        title: `${fmtWeek(w)}, ${w[0].slice(0, 4)}`,
        inc: a.income,
        spend: a.expense,
        points: a.points,
        week: w,
      };
    });
  }, [selMonth, filteredRows]);

  const daysInSelWeek = useMemo(() => {
    if (!selWeek) return [];
    const list: Array<{ key: string; label: string; title: string; inc: number; spend: number; points: PointsTotals }> = [];
    for (let d = selWeek[0]; d <= selWeek[1]; d = addDaysIso(d, 1)) {
      const a = aggregateRows(filteredRows, [d, d]);
      const dt = new Date(`${d}T00:00:00Z`);
      const wd = dt.toLocaleString("en-US", { timeZone: "UTC", weekday: "short" });
      list.push({
        key: d,
        label: `${wd} ${dt.getUTCDate()}`,
        title: fmtFullDay(d),
        inc: a.income,
        spend: a.expense,
        points: a.points,
      });
    }
    return list;
  }, [selWeek, filteredRows]);

  // Compare Years data (shown when not date-drilled and spanning multiple years)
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

  const cmpFilter = categoryFilter && categoryFilter.kind === cmpKind ? categoryFilter : null;
  const cmpFilterLabel = cmpFilter ? formatCategoryFilterLabel(cmpFilter) : null;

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
    const baseCmpRows = cmpFilter ? filterLedgerRows(activeRows, cmpFilter) : activeRows;

    const series = shownYears.map((y, idx) => {
      const yRows = baseCmpRows.filter((r) => r.kind === txKind && r.date >= y.start && r.date <= y.end);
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
  }, [cmpYears, cmpKind, cmpMode, activeRows, cmpFilter]);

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
              onChange={selectGroup}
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
          {hasAnyFilter && (
            <button
              type="button"
              className="btn-link"
              onClick={() => {
                setPreset("ALL");
                setSelYear(null);
                setSelMonth(null);
                setSelWeek(null);
                setSelDay(null);
                setCategoryFilter(null);
              }}
            >
              Reset
            </button>
          )}
        </div>

        {categoryFilter && (
          <div className="active-filter-bar" role="status">
            <span className="active-filter-chip">
              <span className="active-filter-kind">
                {categoryFilter.kind === "spend" ? "Spending" : "Income"}:
              </span>{" "}
              <strong>{filterLabel}</strong>
            </span>
            <button
              type="button"
              className="btn btn-sm btn-ghost deselect-btn"
              onClick={clearCategoryFilter}
            >
              Deselect ×
            </button>
          </div>
        )}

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
      {categoryFilter ? (
        <div className="kpi-grid">
          <div className="kpi-tile">
            <span className="eyebrow">{filteredIsSpend ? "Filtered Spending" : "Filtered Income"}</span>
            <span className={`kpi-val ${filteredIsSpend ? "amt-exp" : "amt-inc"}`}>{usd(filteredVal, 0)}</span>
            {filteredIsSpend && curAgg.points.points > 0 && (
              <span className="mm-tx-native tabular">
                {fmtPointsSubtext(curAgg.points.points, curAgg.points.cpp)}
              </span>
            )}
            <span className="muted-sm">
              {filteredCount} {filteredCount === 1 ? "entry" : "entries"}
              {filteredIsSpend && curAgg.refunds.n ? ` (${curAgg.refunds.n} refunds)` : ""}
            </span>
          </div>
          <div className="kpi-tile">
            <span className="eyebrow">{filteredIsSpend ? "Share of Spending" : "Share of Income"}</span>
            <span className="kpi-val">
              {totalKindVal > 0
                ? `${filteredShare >= 0.5 ? Math.round(filteredShare) : filteredShare > 0 ? "<1" : 0}%`
                : "—"}
            </span>
            <span className="muted-sm">of {usd(totalKindVal, 0)}</span>
          </div>
          <div className="kpi-tile">
            <span className="eyebrow">Avg / Entry</span>
            <span className="kpi-val">{filteredCount > 0 ? usd(filteredVal / filteredCount, 0) : "—"}</span>
            <span className="muted-sm">{activeLabel}</span>
          </div>
          {filteredTopSub ? (
            <div className="kpi-tile">
              <span className="eyebrow">Top Subcategory</span>
              <span className="kpi-val small-text">{filteredTopSub.name}</span>
              <span className="muted-sm">
                {usd(filteredTopSub.total, 0)} · {Math.round(pct(filteredTopSub.total, filteredVal))}%
              </span>
              {filteredTopSub.points.points > 0 && (
                <span className="mm-tx-native tabular">
                  {fmtPointsSubtext(filteredTopSub.points.points, filteredTopSub.points.cpp)}
                </span>
              )}
            </div>
          ) : (
            <div className="kpi-tile">
              <span className="eyebrow">Largest Entry</span>
              <span className="kpi-val">{filteredTopEntry ? usd(filteredTopEntry.amount, 0) : "—"}</span>
              {filteredTopEntry?.points ? (
                <span className="mm-tx-native tabular">
                  {fmtPointsSubtext(
                    filteredTopEntry.points,
                    centsPerPoint(filteredTopEntry.points, filteredTopEntry.pointsCashPrice, filteredTopEntry.amount),
                  )}
                </span>
              ) : null}
              <span className="muted-sm">
                {filteredTopEntry
                  ? `${fmtDay(filteredTopEntry.date)}${filteredTopEntry.note ? ` · ${filteredTopEntry.note}` : ""}`
                  : "None"}
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="kpi-grid">
          <div className="kpi-tile">
            <span className="eyebrow">Income</span>
            <span className="kpi-val amt-inc">{usd(curAgg.income, 0)}</span>
            <span className="muted-sm">{curAgg.nIncome} entries</span>
          </div>
          <div className="kpi-tile">
            <span className="eyebrow">Spending</span>
            <span className="kpi-val amt-exp">{usd(curAgg.expense, 0)}</span>
            {curAgg.points.points > 0 && (
              <span className="mm-tx-native tabular">
                {fmtPointsSubtext(curAgg.points.points, curAgg.points.cpp)}
              </span>
            )}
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
            {topCat && topCat.points.points > 0 && (
              <span className="mm-tx-native tabular">
                {fmtPointsSubtext(topCat.points.points, topCat.points.cpp)}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Primary Year or Month Bar Chart */}
      <section className="card section-card">
        <div className="section-head">
          <div>
            <h3>
              {multiYear ? "Year by Year" : "Month by Month"}
              {filterLabel ? ` · ${filterLabel}` : ""}
            </h3>
            <p className="muted-sm">Tap a bar to drill down; tap again to go back up.</p>
          </div>
          {categoryFilter && (
            <button
              type="button"
              className="btn btn-sm btn-ghost deselect-btn"
              onClick={clearCategoryFilter}
            >
              Deselect ×
            </button>
          )}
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
          <h3>
            Months in {selYear.y}
            {filterLabel ? ` · ${filterLabel}` : ""}
          </h3>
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
          <h3>
            Weeks in {fmtMonth(selMonth.m)}
            {filterLabel ? ` · ${filterLabel}` : ""}
          </h3>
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
          <h3>
            Days in {fmtWeek(selWeek)}
            {filterLabel ? ` · ${filterLabel}` : ""}
          </h3>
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
        activeFilter={categoryFilter?.kind === "spend" ? categoryFilter : null}
        onToggleFilter={handleToggleCategoryFilter}
        onClearFilter={clearCategoryFilter}
        onOpenModal={setModal}
      />

      <ExplorerPanel
        title="Personal Income"
        kind="income"
        rows={activeRows}
        allRows={activeRows}
        range={activeRange}
        rangeLabel={activeLabel}
        activeFilter={categoryFilter?.kind === "income" ? categoryFilter : null}
        onToggleFilter={handleToggleCategoryFilter}
        onClearFilter={clearCategoryFilter}
        onOpenModal={setModal}
      />

      {/* Compare Years (shown when not date-drilled & multi-year) */}
      {!hasDateDrill && cmpTableData && cmpLineOption && (
        <section className="card section-card">
          <div className="section-head">
            <div>
              <h3>
                Compare Years
                {cmpFilterLabel ? ` · ${cmpFilterLabel}` : ""}
              </h3>
              <p className="muted-sm">
                Tap a category or subcategory to filter; tap a year value to view entries.
              </p>
            </div>
            <div className="control-pair">
              {cmpFilter && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost deselect-btn"
                  onClick={clearCategoryFilter}
                >
                  Deselect ×
                </button>
              )}
              <div className="seg-tabs compact">
                <button type="button" className={cmpKind === "spend" ? "active" : ""} onClick={() => setCmpKind("spend")}>
                  Spend
                </button>
                <button type="button" className={cmpKind === "income" ? "active" : ""} onClick={() => setCmpKind("income")}>
                  Income
                </button>
              </div>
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
                  {cmpTableData.totals.map((v, yi) => {
                    const yPts = cmpKind === "spend" ? cmpTableData.aggs[yi].points.points : 0;
                    return (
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
                        <div>{shortMoney(v)}</div>
                        {yPts > 0 && <div className="delta-sm muted-sm">{fmtPoints(yPts)}</div>}
                      </td>
                    );
                  })}
                </tr>
                {cmpTableData.names.map((catName) => {
                  const catTarget: CategoryFilter = { kind: cmpKind, category: catName };
                  const isCatSelected = isSameCategoryFilter(cmpFilter, catTarget);
                  const isParentOfSelectedSub =
                    cmpFilter?.category === catName && cmpFilter.subcategory !== undefined;
                  const isOpen = cmpOpenCats.has(catName) || isParentOfSelectedSub;
                  const subs = [
                    ...new Set(
                      cmpTableData.byName.flatMap((m) => m.get(catName)?.subs.map((s) => s.name) ?? []),
                    ),
                  ];
                  const multiSubs = subs.length > 1 || (subs.length === 1 && subs[0] !== "no subcategory");
                  return (
                    <Fragment key={catName}>
                      <tr className={isCatSelected ? "selected-row" : undefined}>
                        <td>
                          <div className="row-cat-cell">
                            {multiSubs && (
                              <button
                                type="button"
                                className="row-chev-btn"
                                aria-label={isOpen ? `Collapse ${catName}` : `Expand ${catName}`}
                                aria-expanded={isOpen}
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
                              </button>
                            )}
                            <button
                              type="button"
                              className={`row-filter-btn ${isCatSelected ? "active" : ""}`}
                              aria-pressed={isCatSelected}
                              onClick={() => {
                                handleToggleCategoryFilter(catTarget);
                                if (multiSubs && !isCatSelected) {
                                  setCmpOpenCats((prev) => new Set(prev).add(catName));
                                }
                              }}
                            >
                              {catName}
                            </button>
                          </div>
                        </td>
                        {cmpYears.map((y, yi) => {
                          const catNode = cmpTableData.byName[yi].get(catName);
                          const v = catNode?.total ?? 0;
                          const cPts = cmpKind === "spend" ? (catNode?.points.points ?? 0) : 0;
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
                              {cPts > 0 && <div className="delta-sm muted-sm">{fmtPoints(cPts)}</div>}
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
                        subs.map((subName) => {
                          const subTarget: CategoryFilter = {
                            kind: cmpKind,
                            category: catName,
                            subcategory: subName,
                          };
                          const isSubSelected = isSameCategoryFilter(cmpFilter, subTarget);
                          return (
                            <tr
                              key={`${catName}::${subName}`}
                              className={`sub-row ${isSubSelected ? "selected-row" : ""}`}
                            >
                              <td style={{ paddingLeft: 24 }}>
                                <button
                                  type="button"
                                  className={`row-filter-btn sub ${isSubSelected ? "active" : ""}`}
                                  aria-pressed={isSubSelected}
                                  onClick={() => handleToggleCategoryFilter(subTarget)}
                                >
                                  {subName}
                                </button>
                              </td>
                              {cmpYears.map((y, yi) => {
                                const subNode = cmpTableData.byName[yi].get(catName)?.subs.find((s) => s.name === subName);
                                const sv = subNode?.total ?? 0;
                                const sPts = cmpKind === "spend" ? (subNode?.points.points ?? 0) : 0;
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
                                    <div>{shortMoney(sv)}</div>
                                    {sPts > 0 && <div className="delta-sm muted-sm">{fmtPoints(sPts)}</div>}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="section-head" style={{ marginTop: 18 }}>
            <h4>
              {cmpMode === "cdf" ? "Cumulative through the year" : "Per month"}
              {cmpFilterLabel ? ` · ${cmpFilterLabel}` : ""}
            </h4>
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
            onClick={() => selectGroup(DEFAULT_GROUP_ID)}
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
              onClick={() => selectGroup(cg.id)}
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
