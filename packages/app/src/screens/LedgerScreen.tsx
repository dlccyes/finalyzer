import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { EChartsCoreOption } from "echarts";
import {
  ArrowLeft,
  ArrowRightLeft,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  MoreVertical,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  classifyTransaction,
  computeBoxPlotStats,
  destLeg,
  equityAccountIds,
  DEFAULT_GROUP_ID,
  resolveCustomGroups,
  resolveDefaultGroupName,
  resolveOwners,
  shiftMonths,
  sourceLeg,
  summarizePoints,
  todayIso,
  transactionCpp,
  TRANSFER_KIND_LABELS,
  transferKind,
  type BoxPlotStats,
  type FinDb,
  type PointsTotals,
  type Transaction,
  type TxGroup,
} from "@finalyzer/core";
import { deleteTransactionsBatch, updateTransactionsBatch } from "../data/db";
import { fmtCpp, fmtFullDay, fmtMonth, fmtPoints, fmtPointsSubtext, pct, shortMoney, usd } from "../utils/format";
import { useBackHandler } from "../utils/backStack";
import { TransactionSheet } from "../components/TransactionSheet";
import { MonthYearPickerModal } from "../components/MonthYearPickerModal";
import { PickerField, PillSelector } from "../components/PickerSheet";
import { CategoryPickerSheet } from "../components/CategoryPickerSheet";
import { AccountPickerSheet } from "../components/AccountPickerSheet";
import { EChart, cssVar } from "../components/EChart";

interface LedgerScreenProps {
  db: FinDb;
  onToast?: (msg: string) => void;
  openNewTxSeq?: number;
  onConsumeOpenNewTx?: () => void;
}

type ViewMode = "daily" | "calendar" | "monthly" | "search";
type SearchPeriod = "ALL" | "1M" | "6M" | "YTD" | "1Y" | "CUSTOM";
type SearchType = "all" | "expense" | "income" | "transfer";
type SearchSort = "date_desc" | "date_asc" | "amt_desc" | "amt_asc";
type BulkModal = null | "date" | "category" | "account" | "note";

const BADGE_COLORS = ["#ff6b6b", "#ff922b", "#fcc419", "#94d82d", "#20c997", "#22b8cf", "#5c7cfa", "#cc5de8"];

function shiftYm(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function enumerateMonths(startYm: string, endYm: string): string[] {
  if (!/^\d{4}-\d{2}$/.test(startYm) || !/^\d{4}-\d{2}$/.test(endYm) || startYm > endYm) {
    return [];
  }
  const out: string[] = [];
  let y = Number(startYm.slice(0, 4));
  let m = Number(startYm.slice(5, 7));
  const endY = Number(endYm.slice(0, 4));
  const endM = Number(endYm.slice(5, 7));
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (m === 12) {
      y++;
      m = 1;
    } else {
      m++;
    }
  }
  return out;
}

function fmtTime(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function replaceDateKeepTimeMs(dateIso: string, oldTs: number): number {
  const [y, m, d] = dateIso.split("-").map(Number);
  const old = oldTs ? new Date(oldTs) : new Date();
  const hh = Number.isNaN(old.getTime()) ? 12 : old.getHours();
  const mm = Number.isNaN(old.getTime()) ? 0 : old.getMinutes();
  const ss = Number.isNaN(old.getTime()) ? 0 : old.getSeconds();
  return new Date(y, (m || 1) - 1, d || 1, hh, mm, ss).getTime();
}

function dayBadgeParts(iso: string): { day: string; dow: string; my: string; isSun: boolean; isSat: boolean } {
  const d = new Date(`${iso}T00:00:00Z`);
  const dowIdx = d.getUTCDay();
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dowIdx] ?? "";
  return {
    day: iso.slice(8, 10),
    dow,
    my: `${iso.slice(5, 7)}.${iso.slice(0, 4)}`,
    isSun: dowIdx === 0,
    isSat: dowIdx === 6,
  };
}

function sortTxsNewest(a: Transaction, b: Transaction): number {
  if (a.date !== b.date) return a.date > b.date ? -1 : 1;
  if (a.timestamp !== b.timestamp) return b.timestamp - a.timestamp;
  return b.id.localeCompare(a.id);
}

/** Deterministic FNV-1a hash mapped to [-1, 1] for stable scatter jitter inside a box plot row. */
function hashUnit(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) / 0xffffffff) * 2 - 1;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function LedgerScreen({
  db,
  onToast,
  openNewTxSeq = 0,
  onConsumeOpenNewTx,
}: LedgerScreenProps) {
  const latestDate = useMemo(() => {
    let maxD = "";
    for (const t of db.transactions) {
      if (!t.deletedAt && t.date > maxD) maxD = t.date;
    }
    return maxD || todayIso();
  }, [db.transactions]);

  const [ym, setYm] = useState(() => latestDate.slice(0, 7));
  const [view, setView] = useState<ViewMode>("daily");
  const [groupFilter, setGroupFilter] = useState<"all" | TxGroup>("all");
  const [showGroupBar, setShowGroupBar] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [editingTx, setEditingTx] = useState<Transaction | null | "new">(null);
  const [newTxInstanceKey, setNewTxInstanceKey] = useState(0);
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);

  // Multi-select & bulk edit state
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);
  const [bulkModal, setBulkModal] = useState<BulkModal>(null);
  const [bulkCatKind, setBulkCatKind] = useState<"expense" | "income">("expense");
  const [bulkDateVal, setBulkDateVal] = useState(() => todayIso());
  const [bulkNoteVal, setBulkNoteVal] = useState("");

  // Long-press gesture refs
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  // Full Search & Filter state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMatchMode, setSearchMatchMode] = useState<"contains" | "word" | "exact">("contains");
  const [searchTextScope, setSearchTextScope] = useState<"both" | "title" | "desc">("both");
  const [searchPeriod, setSearchPeriod] = useState<SearchPeriod>("ALL");
  const [searchFrom, setSearchFrom] = useState("");
  const [searchTo, setSearchTo] = useState("");
  const [searchType, setSearchType] = useState<SearchType>("all");
  const [searchGroup, setSearchGroup] = useState<"all" | TxGroup>("all");
  const [searchCategoryId, setSearchCategoryId] = useState("");
  const [searchAccountId, setSearchAccountId] = useState("");
  const [searchMinAmt, setSearchMinAmt] = useState("");
  const [searchMaxAmt, setSearchMaxAmt] = useState("");
  const [searchSort, setSearchSort] = useState<SearchSort>("date_desc");
  const [searchChartGranularity, setSearchChartGranularity] = useState<"auto" | "year" | "month">("auto");
  const [searchDrillYear, setSearchDrillYear] = useState<string | null>(null);
  const [searchDrillMonth, setSearchDrillMonth] = useState<string | null>(null);
  const [searchDrillCat, setSearchDrillCat] = useState<{ primary: string; sub?: string } | null>(null);
  const [searchBreakdownLevel, setSearchBreakdownLevel] = useState<"cat" | "sub">("cat");
  const [expandedSearchCats, setExpandedSearchCats] = useState<Set<string>>(() => new Set());
  const [searchShowFilters, setSearchShowFilters] = useState(false);
  const [searchShowSummary, setSearchShowSummary] = useState(false);
  const [searchPicker, setSearchPicker] = useState<"catExp" | "catInc" | "account" | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (openNewTxSeq <= 0) return;
    setSelectionMode(false);
    setSelectedIds(new Set());
    setBulkMenuOpen(false);
    setBulkModal(null);
    setMonthPickerOpen(false);
    setSearchPicker(null);
    setSelectedDay(null);
    setYm(todayIso().slice(0, 7));
    setView("daily");
    setNewTxInstanceKey((k) => k + 1);
    setEditingTx("new");
    onConsumeOpenNewTx?.();
  }, [openNewTxSeq, onConsumeOpenNewTx]);

  useEffect(() => {
    if (view === "search") {
      const id = window.requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(id);
    }
  }, [view]);

  const openSearchView = () => {
    flushSync(() => {
      setSearchShowFilters(false);
      setSearchShowSummary(false);
      setView("search");
    });
    searchInputRef.current?.focus();
  };

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
    setBulkMenuOpen(false);
    setBulkModal(null);
  };

  useBackHandler(() => setBulkMenuOpen(false), bulkMenuOpen);
  useBackHandler(() => setBulkModal(null), bulkModal === "date" || bulkModal === "note");
  useBackHandler(exitSelectionMode, selectionMode);

  const accMap = useMemo(() => new Map(db.accounts.map((a) => [a.id, a])), [db.accounts]);
  const catMap = useMemo(() => new Map(db.categories.map((c) => [c.id, c])), [db.categories]);
  const curMap = useMemo(() => new Map(db.currencies.map((c) => [c.id, c])), [db.currencies]);

  const equityIds = useMemo(() => equityAccountIds(db), [db]);

  const catParts = (tx: Transaction): { primary: string; sub: string } => {
    if (tx.type === "transfer") return { primary: TRANSFER_KIND_LABELS[transferKind(tx)], sub: "" };
    if (tx.type === "adjust_in" || tx.type === "adjust_out") return { primary: "Adjust", sub: "" };
    const c = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
    if (!c) return { primary: "(None)", sub: "" };
    const p = c.parentId ? catMap.get(c.parentId) : undefined;
    return p ? { primary: p.name, sub: c.name } : { primary: c.name, sub: "" };
  };

  const liveTxs = useMemo(() => db.transactions.filter((t) => !t.deletedAt), [db.transactions]);
  const liveTxById = useMemo(() => new Map(liveTxs.map((t) => [t.id, t])), [liveTxs]);

  const customGroups = useMemo(() => resolveCustomGroups(db), [db]);
  const owners = useMemo(() => resolveOwners(db), [db]);
  const defaultGroupName = useMemo(
    () => resolveDefaultGroupName(db.settings.groupRules),
    [db.settings.groupRules],
  );
  const groupFilterOptions = useMemo(
    () => [
      { value: "all" as const, label: "All" },
      { value: DEFAULT_GROUP_ID as TxGroup, label: defaultGroupName },
      ...customGroups.map((g) => ({ value: g.id as TxGroup, label: g.name })),
    ],
    [defaultGroupName, customGroups],
  );

  const scopedTxs = useMemo(() => {
    if (groupFilter === "all") return liveTxs;
    return liveTxs.filter(
      (t) => classifyTransaction(t, accMap, catMap, db.settings.groupRules, customGroups, owners) === groupFilter,
    );
  }, [liveTxs, groupFilter, accMap, catMap, db.settings.groupRules, customGroups, owners]);

  const monthTxs = useMemo(
    () => scopedTxs.filter((t) => t.date.startsWith(ym)).sort(sortTxsNewest),
    [scopedTxs, ym],
  );

  const monthTotals = useMemo(() => {
    let inc = 0;
    let exp = 0;
    for (const t of monthTxs) {
      if (t.type === "income") inc += t.amountMain;
      else if (t.type === "expense") exp += t.amountMain;
    }
    return { inc, exp, net: inc - exp, points: summarizePoints(monthTxs) };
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

  // Monthly view for the selected year
  const activeYear = ym.slice(0, 4);
  const yearMonths = useMemo(() => {
    const out: Array<{ ym: string; inc: number; exp: number; n: number }> = [];
    for (let m = 12; m >= 1; m--) {
      const key = `${activeYear}-${String(m).padStart(2, "0")}`;
      let inc = 0;
      let exp = 0;
      let n = 0;
      for (const t of scopedTxs) {
        if (!t.date.startsWith(key)) continue;
        if (t.type === "income") inc += t.amountMain;
        else if (t.type === "expense") exp += t.amountMain;
        n++;
      }
      if (n > 0) out.push({ ym: key, inc, exp, n });
    }
    return out;
  }, [scopedTxs, activeYear]);

  // Full Search & Filter computation
  const searchDateBounds = useMemo<[string, string] | null>(() => {
    if (searchPeriod === "ALL") return null;
    if (searchPeriod === "1M") return [shiftMonths(latestDate, -1), latestDate];
    if (searchPeriod === "6M") return [shiftMonths(latestDate, -6), latestDate];
    if (searchPeriod === "1Y") return [shiftMonths(latestDate, -12), latestDate];
    if (searchPeriod === "YTD") return [`${latestDate.slice(0, 4)}-01-01`, latestDate];
    if (searchPeriod === "CUSTOM") return [searchFrom || "1900-01-01", searchTo || "9999-12-31"];
    return null;
  }, [searchPeriod, searchFrom, searchTo, latestDate]);

  const filteredSearchTxs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const wordRe =
      q && searchMatchMode === "word"
        ? new RegExp(`(?<![A-Za-z0-9_])${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_])`, "i")
        : null;
    const minVal = searchMinAmt.trim() !== "" ? Number(searchMinAmt) : null;
    const maxVal = searchMaxAmt.trim() !== "" ? Number(searchMaxAmt) : null;

    const matchCatIds = new Set<string>();
    if (searchCategoryId) {
      if (searchCategoryId.startsWith("nosub:")) {
        matchCatIds.add(searchCategoryId.slice(6));
      } else {
        matchCatIds.add(searchCategoryId);
        for (const c of db.categories) {
          if (!c.deletedAt && c.parentId === searchCategoryId) matchCatIds.add(c.id);
        }
      }
    }

    const res = liveTxs.filter((t) => {
      if (searchDateBounds && (t.date < searchDateBounds[0] || t.date > searchDateBounds[1])) return false;
      if (searchType !== "all" && t.type !== searchType) return false;
      if (searchGroup !== "all") {
        if (classifyTransaction(t, accMap, catMap, db.settings.groupRules, customGroups, owners) !== searchGroup) return false;
      }
      if (searchCategoryId && (!t.categoryId || !matchCatIds.has(t.categoryId))) return false;
      if (searchAccountId && t.accountId !== searchAccountId && t.toAccountId !== searchAccountId) return false;
      if (minVal !== null && Number.isFinite(minVal) && Math.abs(t.amountMain) < minVal) return false;
      if (maxVal !== null && Number.isFinite(maxVal) && Math.abs(t.amountMain) > maxVal) return false;
      if (q) {
        const title = (t.note || "").trim().toLowerCase();
        const desc = (t.memo || "").trim().toLowerCase();
        const matchField = (val: string) =>
          searchMatchMode === "exact"
            ? val === q
            : wordRe
              ? wordRe.test(val)
              : val.includes(q);
        const hit =
          searchTextScope === "title"
            ? matchField(title)
            : searchTextScope === "desc"
              ? matchField(desc)
              : matchField(title) || matchField(desc);
        if (!hit) return false;
      }
      return true;
    });

    res.sort((a, b) => {
      if (searchSort === "date_desc") return sortTxsNewest(a, b);
      if (searchSort === "date_asc") return -sortTxsNewest(a, b);
      if (searchSort === "amt_desc") return b.amountMain - a.amountMain || sortTxsNewest(a, b);
      return a.amountMain - b.amountMain || sortTxsNewest(a, b);
    });
    return res;
  }, [
    liveTxs,
    searchQuery,
    searchMatchMode,
    searchTextScope,
    searchDateBounds,
    searchType,
    searchGroup,
    searchCategoryId,
    searchAccountId,
    searchMinAmt,
    searchMaxAmt,
    searchSort,
    owners,
    accMap,
    catMap,
    db.categories,
    db.settings.groupRules,
    customGroups,
  ]);

  const matchesDrillCat = (t: Transaction, drill: { primary: string; sub?: string }): boolean => {
    if (t.type !== "expense" && t.type !== "income") return false;
    const cp = catParts(t);
    if (cp.primary !== drill.primary) return false;
    if (drill.sub !== undefined) return (cp.sub || "(no subcategory)") === drill.sub;
    return true;
  };

  // Apply category/subcategory drill-down before building the timeline so clicking a category/sub updates the bar charts too
  const catFilteredSearchTxs = useMemo(() => {
    if (!searchDrillCat) return filteredSearchTxs;
    return filteredSearchTxs.filter((t) => matchesDrillCat(t, searchDrillCat));
  }, [filteredSearchTxs, searchDrillCat, catMap]);

  // Full timeline totals for interactive Year / Month bar charts (keeps all bars visible and zero-fills empty months/years)
  const searchTimeline = useMemo(() => {
    type TimelineBucket = { inc: number; exp: number; txs: Transaction[] };
    const byMonth = new Map<string, TimelineBucket>();
    const byYear = new Map<string, TimelineBucket>();
    let minTxYm = "";
    let maxTxYm = "";
    for (const t of catFilteredSearchTxs) {
      const m = t.date.slice(0, 7);
      const y = t.date.slice(0, 4);
      if (!minTxYm || m < minTxYm) minTxYm = m;
      if (!maxTxYm || m > maxTxYm) maxTxYm = m;
      const bm = byMonth.get(m) ?? { inc: 0, exp: 0, txs: [] };
      const by = byYear.get(y) ?? { inc: 0, exp: 0, txs: [] };
      if (t.type === "income") {
        bm.inc += t.amountMain;
        by.inc += t.amountMain;
      } else if (t.type === "expense") {
        bm.exp += t.amountMain;
        by.exp += t.amountMain;
        if (t.points) {
          bm.txs.push(t);
          by.txs.push(t);
        }
      }
      byMonth.set(m, bm);
      byYear.set(y, by);
    }
    const emptyPoints: PointsTotals = { count: 0, points: 0, value: 0, cpp: null };
    if (!minTxYm || !maxTxYm) {
      return {
        months: [] as Array<[string, { inc: number; exp: number; points: PointsTotals }]>,
        years: [] as Array<[string, { inc: number; exp: number; points: PointsTotals }]>,
      };
    }

    const boundStartYm =
      searchPeriod === "CUSTOM"
        ? searchFrom
          ? searchFrom.slice(0, 7)
          : null
        : (searchDateBounds?.[0]?.slice(0, 7) ?? null);
    const boundEndYm =
      searchPeriod === "CUSTOM"
        ? searchTo
          ? searchTo.slice(0, 7)
          : null
        : (searchDateBounds?.[1]?.slice(0, 7) ?? null);

    const startYm = boundStartYm && boundStartYm < minTxYm ? boundStartYm : minTxYm;
    const endYm = boundEndYm && boundEndYm > maxTxYm ? boundEndYm : maxTxYm;

    const months: Array<[string, { inc: number; exp: number; points: PointsTotals }]> = enumerateMonths(startYm, endYm).map((m) => {
      const b = byMonth.get(m);
      return [m, b ? { inc: b.inc, exp: b.exp, points: summarizePoints(b.txs) } : { inc: 0, exp: 0, points: emptyPoints }];
    });

    const startY = Number(startYm.slice(0, 4));
    const endY = Number(endYm.slice(0, 4));
    const years: Array<[string, { inc: number; exp: number; points: PointsTotals }]> = [];
    for (let y = startY; y <= endY; y++) {
      const yStr = String(y);
      const b = byYear.get(yStr);
      years.push([yStr, b ? { inc: b.inc, exp: b.exp, points: summarizePoints(b.txs) } : { inc: 0, exp: 0, points: emptyPoints }]);
    }

    return { months, years };
  }, [catFilteredSearchTxs, searchPeriod, searchFrom, searchTo, searchDateBounds]);

  const effectiveSearchGranularity: "year" | "month" =
    searchChartGranularity === "auto"
      ? searchTimeline.years.length > 1 && searchTimeline.months.length > 14
        ? "year"
        : "month"
      : searchChartGranularity;

  const activeDrillYear =
    searchDrillYear && searchTimeline.years.some(([k]) => k === searchDrillYear) ? searchDrillYear : null;

  // Months inside the clicked Year (zero-filled across the year, bounded by active date filter / latest data month)
  const drillYearMonths = useMemo(() => {
    if (effectiveSearchGranularity !== "year" || !activeDrillYear) return [];
    const byM = new Map(searchTimeline.months);
    const yearStart = `${activeDrillYear}-01`;
    const yearEnd = `${activeDrillYear}-12`;
    const latestYm = latestDate.slice(0, 7);
    const boundStart =
      searchPeriod === "CUSTOM"
        ? searchFrom
          ? searchFrom.slice(0, 7)
          : null
        : (searchDateBounds?.[0]?.slice(0, 7) ?? null);
    const boundEnd =
      searchPeriod === "CUSTOM"
        ? searchTo
          ? searchTo.slice(0, 7)
          : null
        : (searchDateBounds?.[1]?.slice(0, 7) ?? null);

    const startYm = boundStart && boundStart > yearStart ? boundStart : yearStart;
    let endYm = boundEnd && boundEnd < yearEnd ? boundEnd : yearEnd;
    if (activeDrillYear === latestYm.slice(0, 4) && latestYm < endYm) {
      const maxInYear = searchTimeline.months
        .filter(([m]) => m.startsWith(activeDrillYear))
        .map(([m]) => m)
        .pop();
      endYm = maxInYear && maxInYear > latestYm ? maxInYear : latestYm;
    }

    const emptyPoints: PointsTotals = { count: 0, points: 0, value: 0, cpp: null };
    return enumerateMonths(startYm, endYm).map(
      (m): [string, { inc: number; exp: number; points: PointsTotals }] => [
        m,
        byM.get(m) ?? { inc: 0, exp: 0, points: emptyPoints },
      ],
    );
  }, [
    effectiveSearchGranularity,
    activeDrillYear,
    searchTimeline.months,
    searchPeriod,
    searchFrom,
    searchTo,
    searchDateBounds,
    latestDate,
  ]);

  // Scoped search results after clicking a Year or Month bar in the chart
  const activeDrillMonth =
    searchDrillMonth &&
    (searchTimeline.months.some(([k]) => k === searchDrillMonth) ||
      drillYearMonths.some(([k]) => k === searchDrillMonth))
      ? searchDrillMonth
      : null;

  // Period-filtered txs (without searchDrillCat) so the Breakdown list keeps sibling categories/subs visible & switchable
  const periodFilteredSearchTxs = useMemo(() => {
    if (activeDrillMonth) return filteredSearchTxs.filter((t) => t.date.startsWith(activeDrillMonth));
    if (activeDrillYear) return filteredSearchTxs.filter((t) => t.date.startsWith(activeDrillYear));
    return filteredSearchTxs;
  }, [filteredSearchTxs, activeDrillYear, activeDrillMonth]);

  // Fully scoped txs (both Year/Month AND Category/Subcategory drill-down applied) for totals & Results list
  const scopedSearchTxs = useMemo(() => {
    if (!searchDrillCat) return periodFilteredSearchTxs;
    return periodFilteredSearchTxs.filter((t) => matchesDrillCat(t, searchDrillCat));
  }, [periodFilteredSearchTxs, searchDrillCat, catMap]);

  const searchDashboard = useMemo(() => {
    let inc = 0;
    let exp = 0;
    let expCount = 0;

    for (const t of scopedSearchTxs) {
      if (t.type === "income") {
        inc += t.amountMain;
      } else if (t.type === "expense") {
        exp += t.amountMain;
        expCount++;
      }
    }
    const points = summarizePoints(scopedSearchTxs);

    const catTotals = new Map<
      string,
      {
        name: string;
        total: number;
        n: number;
        txs: Transaction[];
        subs: Map<string, { name: string; total: number; n: number; txs: Transaction[] }>;
      }
    >();
    const flatSubs = new Map<
      string,
      { key: string; primary: string; sub: string; total: number; n: number; txs: Transaction[] }
    >();

    for (const t of periodFilteredSearchTxs) {
      if (t.type === "expense" || t.type === "income") {
        const cp = catParts(t);
        const cur = catTotals.get(cp.primary) ?? {
          name: cp.primary,
          total: 0,
          n: 0,
          txs: [] as Transaction[],
          subs: new Map<string, { name: string; total: number; n: number; txs: Transaction[] }>(),
        };
        cur.total += t.amountMain;
        cur.n++;
        cur.txs.push(t);
        const subName = cp.sub || "(no subcategory)";
        const subEntry = cur.subs.get(subName) ?? { name: subName, total: 0, n: 0, txs: [] as Transaction[] };
        subEntry.total += t.amountMain;
        subEntry.n++;
        subEntry.txs.push(t);
        cur.subs.set(subName, subEntry);
        catTotals.set(cp.primary, cur);

        const flatKey = `${cp.primary}›${subName}`;
        const f = flatSubs.get(flatKey) ?? {
          key: flatKey,
          primary: cp.primary,
          sub: subName,
          total: 0,
          n: 0,
          txs: [] as Transaction[],
        };
        f.total += t.amountMain;
        f.n++;
        f.txs.push(t);
        flatSubs.set(flatKey, f);
      }
    }

    const cats = [...catTotals.values()]
      .map((c) => {
        const cPoints = summarizePoints(c.txs);
        return {
          name: c.name,
          total: Math.round(c.total * 100) / 100,
          n: c.n,
          points: cPoints,
          subs: [...c.subs.values()]
            .map((s) => ({
              name: s.name,
              total: Math.round(s.total * 100) / 100,
              n: s.n,
              points: summarizePoints(s.txs),
            }))
            .filter((s) => s.total !== 0 || s.points.points > 0)
            .sort((a, b) => b.total - a.total || b.points.points - a.points.points),
        };
      })
      .filter((c) => c.total > 0 || c.points.points > 0)
      .sort((a, b) => b.total - a.total || b.points.points - a.points.points);

    const subs = [...flatSubs.values()]
      .map((s) => ({
        key: s.key,
        primary: s.primary,
        sub: s.sub,
        total: Math.round(s.total * 100) / 100,
        n: s.n,
        points: summarizePoints(s.txs),
      }))
      .filter((s) => s.total > 0 || s.points.points > 0)
      .sort((a, b) => b.total - a.total || b.points.points - a.points.points);

    const catsSum = cats.reduce((s, c) => s + c.total, 0);
    const subsSum = subs.reduce((s, x) => s + x.total, 0);

    return {
      count: scopedSearchTxs.length,
      inc: Math.round(inc * 100) / 100,
      exp: Math.round(exp * 100) / 100,
      net: Math.round((inc - exp) * 100) / 100,
      avgExp: expCount ? exp / expCount : 0,
      points,
      cats,
      catsSum,
      subs,
      subsSum,
    };
  }, [scopedSearchTxs, periodFilteredSearchTxs]);

  const primarySearchSeries =
    effectiveSearchGranularity === "year" ? searchTimeline.years : searchTimeline.months;

  const buildSearchBarOption = (
    seriesSource: Array<[string, { inc: number; exp: number; points: PointsTotals }]>,
    mode: "year" | "month",
    selectedKey: string | null,
  ): EChartsCoreOption | null => {
    if (seriesSource.length === 0) return null;
    if (seriesSource.length < 2 && !selectedKey) return null;
    const ink = cssVar("--ink") || "#eef2f6";
    const muted = cssVar("--muted") || "#8b949e";
    const surface = cssVar("--surface") || "#181c22";
    const rule = cssVar("--rule") || "#2d333d";
    const grid = cssVar("--grid") || "rgba(128,128,128,0.15)";
    const incColor = cssVar("--income") || "#20c997";
    const expColor = cssVar("--spend") || "#ff6b6b";
    const picked = selectedKey != null;

    return {
      grid: { left: 6, right: 6, top: 10, bottom: 2, containLabel: true },
      tooltip: {
        trigger: "axis",
        triggerOn: "mousemove",
        confine: true,
        hideDelay: 0,
        axisPointer: { type: "shadow" },
        backgroundColor: surface,
        borderColor: rule,
        textStyle: { color: ink, fontSize: 12 },
        extraCssText:
          "max-width: min(260px, 82vw); white-space: normal; word-break: break-word; pointer-events: none;",
        formatter: (ps: Array<{ dataIndex: number }>) => {
          const entry = seriesSource[ps[0]?.dataIndex ?? 0];
          if (!entry) return "";
          const [key, val] = entry;
          const title = mode === "year" ? key : fmtMonth(key);
          const ptsText = fmtPointsSubtext(val.points.points, val.points.cpp);
          return `<b>${escapeHtml(title)}</b><br/>Income: ${usd(val.inc)}<br/>Spending: ${usd(val.exp)}${ptsText ? `<br/>Points: ${escapeHtml(ptsText)}` : ""}<br/>Net: ${usd(val.inc - val.exp)}`;
        },
      },
      xAxis: {
        type: "category",
        data: seriesSource.map(([k]) =>
          mode === "year"
            ? k
            : seriesSource.length <= 12 && seriesSource[0][0].slice(0, 4) === seriesSource[seriesSource.length - 1][0].slice(0, 4)
              ? new Date(`${k}-15T00:00:00Z`).toLocaleString("en-US", { timeZone: "UTC", month: "short" })
              : k.slice(2),
        ),
        axisLabel: { color: muted, fontSize: 10, interval: seriesSource.length > 14 ? "auto" : 0 },
        axisTick: { show: false },
      },
      yAxis: {
        type: "value",
        axisLabel: { color: muted, fontSize: 10, formatter: (v: number) => shortMoney(v) },
        splitLine: { lineStyle: { color: grid } },
      },
      series: [
        {
          name: "Income",
          type: "bar",
          barMaxWidth: 22,
          data: seriesSource.map(([k, v]) => ({
            value: Math.round(v.inc * 100) / 100,
            itemStyle: {
              color: incColor,
              opacity: picked && k !== selectedKey ? 0.28 : 1,
              borderRadius: [3, 3, 0, 0],
            },
          })),
        },
        {
          name: "Expense",
          type: "bar",
          barMaxWidth: 22,
          data: seriesSource.map(([k, v]) => ({
            value: Math.round(v.exp * 100) / 100,
            itemStyle: {
              color: expColor,
              opacity: picked && k !== selectedKey ? 0.28 : 1,
              borderRadius: [3, 3, 0, 0],
            },
          })),
        },
      ],
    };
  };

  const searchBarOption = useMemo(
    () =>
      buildSearchBarOption(
        primarySearchSeries,
        effectiveSearchGranularity,
        effectiveSearchGranularity === "year" ? activeDrillYear : activeDrillMonth,
      ),
    [primarySearchSeries, effectiveSearchGranularity, activeDrillYear, activeDrillMonth],
  );

  const drillMonthBarOption = useMemo(
    () => buildSearchBarOption(drillYearMonths, "month", activeDrillMonth),
    [drillYearMonths, activeDrillMonth],
  );

  // Horizontal Box Plot + Strip Scatter (1 dot = 1 entry) for the currently scoped filtered results
  const searchBoxPlot = useMemo<{
    option: EChartsCoreOption;
    height: number;
    summaryText: string;
    totalCount: number;
  } | null>(() => {
    if (scopedSearchTxs.length === 0) return null;

    const muted = cssVar("--muted") || "#8b949e";
    const ink = cssVar("--ink") || "#eef2f6";
    const surface = cssVar("--surface") || "#181c22";
    const rule = cssVar("--rule") || "#2d333d";
    const grid = cssVar("--grid") || "rgba(128,128,128,0.15)";
    const incColor = cssVar("--income") || "#20c997";
    const expColor = cssVar("--spend") || "#ff6b6b";
    const accentColor = cssVar("--accent") || "#5c7cfa";

    const expTxs: Transaction[] = [];
    const incTxs: Transaction[] = [];
    const trfTxs: Transaction[] = [];
    const adjTxs: Transaction[] = [];
    for (const t of scopedSearchTxs) {
      if (t.type === "expense") expTxs.push(t);
      else if (t.type === "income") incTxs.push(t);
      else if (t.type === "transfer") trfTxs.push(t);
      else adjTxs.push(t);
    }

    type BoxGroup = {
      label: string;
      color: string;
      fill: string;
      txs: Transaction[];
      stats: BoxPlotStats;
    };

    const groups: BoxGroup[] = [];
    const pushGroup = (label: string, color: string, fill: string, txs: Transaction[]) => {
      if (txs.length === 0) return;
      const stats = computeBoxPlotStats(txs.map((t) => t.amountMain));
      if (!stats) return;
      groups.push({ label, color, fill, txs, stats });
    };

    pushGroup("Expense", expColor, "rgba(255, 107, 107, 0.14)", expTxs);
    pushGroup("Income", incColor, "rgba(32, 201, 151, 0.14)", incTxs);
    pushGroup("Transfer", accentColor, "rgba(92, 124, 250, 0.14)", trfTxs);
    if (groups.length === 0) {
      pushGroup("Adjust", muted, "rgba(139, 148, 158, 0.14)", adjTxs);
    }
    if (groups.length === 0) return null;

    let dataMin = Infinity;
    let dataMax = -Infinity;
    let totalCount = 0;
    for (const g of groups) {
      totalCount += g.txs.length;
      if (g.stats.min < dataMin) dataMin = g.stats.min;
      if (g.stats.max > dataMax) dataMax = g.stats.max;
    }

    let xMin: number;
    let xMax: number;
    if (dataMin === dataMax) {
      const pad = dataMin === 0 ? 1 : Math.max(Math.abs(dataMin) * 0.15, 1);
      xMin = dataMin > 0 ? Math.max(0, dataMin - pad) : dataMin - pad;
      xMax = dataMax + pad;
    } else {
      const span = dataMax - dataMin;
      const pad = span * 0.06;
      xMin = dataMin > 0 ? Math.max(0, dataMin - pad) : dataMin - pad;
      xMax = dataMax + pad;
    }
    xMin = Math.round(xMin * 100) / 100;
    xMax = Math.round(xMax * 100) / 100;

    const dotSize = totalCount <= 30 ? 7 : totalCount <= 120 ? 5.5 : totalCount <= 500 ? 4.5 : 3.5;
    const dotOpacity = totalCount <= 30 ? 0.88 : totalCount <= 150 ? 0.72 : totalCount <= 500 ? 0.52 : 0.36;

    const option: EChartsCoreOption = {
      animation: totalCount <= 300,
      grid: { left: 6, right: 12, top: 8, bottom: 2, containLabel: true },
      tooltip: {
        trigger: "item",
        triggerOn: "mousemove",
        confine: true,
        hideDelay: 0,
        backgroundColor: surface,
        borderColor: rule,
        padding: [6, 9],
        textStyle: { color: ink, fontSize: 11.5 },
        extraCssText:
          "max-width: min(260px, 82vw); white-space: normal; word-break: break-word; line-height: 1.35; pointer-events: none;",
        formatter: (raw: unknown) => {
          const p = raw as {
            seriesType?: string;
            seriesName?: string;
            data?: {
              value?: number[];
              stats?: BoxPlotStats;
              groupLabel?: string;
              txDate?: string;
              txNote?: string;
              txCat?: string;
              txAcc?: string;
            };
          };
          const d = p?.data;
          if (!d) return "";
          if (p.seriesType === "boxplot" && d.stats) {
            const s = d.stats;
            return [
              `<strong>${escapeHtml(d.groupLabel || p.seriesName || "")}</strong> (n=${s.count})`,
              `Max ${usd(s.max)} · Q3 ${usd(s.q3)}`,
              `Median <strong>${usd(s.median)}</strong> · Mean ${usd(s.mean)}`,
              `Q1 ${usd(s.q1)} · Min ${usd(s.min)}`,
            ].join("<br/>");
          }
          if (p.seriesType === "scatter" && Array.isArray(d.value)) {
            const title = escapeHtml(d.txNote || d.txCat || p.seriesName || "Entry");
            const meta = [d.txCat, d.txAcc]
              .filter((v): v is string => Boolean(v))
              .map(escapeHtml)
              .join(" · ");
            return [
              `<strong>${title}</strong>`,
              `${escapeHtml(d.txDate || "")} · <strong>${usd(d.value[0])}</strong>`,
              meta ? `<span style="opacity:0.75">${meta}</span>` : "",
            ]
              .filter(Boolean)
              .join("<br/>");
          }
          return "";
        },
      },
      xAxis: {
        type: "value",
        min: xMin,
        max: xMax,
        axisLabel: { color: muted, fontSize: 10, formatter: (v: number) => shortMoney(v) },
        splitLine: { lineStyle: { color: grid } },
      },
      yAxis: [
        {
          type: "category",
          data: groups.map((g) => g.label),
          inverse: true,
          axisLabel: { color: muted, fontSize: 10.5 },
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
        },
        {
          type: "value",
          min: -0.5,
          max: groups.length - 0.5,
          inverse: true,
          show: false,
        },
      ],
      series: [
        {
          name: "Summary",
          type: "boxplot",
          layout: "vertical",
          yAxisIndex: 0,
          z: 2,
          boxWidth: [14, 34],
          data: groups.map((g) => ({
            value: [g.stats.whiskerLow, g.stats.q1, g.stats.median, g.stats.q3, g.stats.whiskerHigh],
            stats: g.stats,
            groupLabel: g.label,
            itemStyle: {
              color: g.fill,
              borderColor: g.color,
              borderWidth: 1.6,
            },
          })),
        },
        ...groups.map((g, rowIdx) => ({
          name: g.label,
          type: "scatter" as const,
          yAxisIndex: 1,
          z: 4,
          symbolSize: dotSize,
          progressive: 1000,
          progressiveThreshold: 1500,
          itemStyle: {
            color: g.color,
            opacity: dotOpacity,
          },
          emphasis: {
            scale: 1.6,
            itemStyle: {
              opacity: 1,
              borderColor: ink,
              borderWidth: 1.5,
            },
          },
          data: g.txs.map((t) => {
            const val = Math.round(t.amountMain * 100) / 100;
            const isOutlier = val < g.stats.whiskerLow || val > g.stats.whiskerHigh;
            const jitter = g.txs.length === 1 ? 0 : hashUnit(t.id) * 0.24;
            const cp = catParts(t);
            const catLabel = cp.sub ? `${cp.primary} / ${cp.sub}` : cp.primary;
            const accName = accMap.get(t.accountId)?.name ?? "";
            return {
              value: [val, rowIdx + jitter],
              txDate: t.date,
              txNote: (t.note || "").trim(),
              txCat: catLabel,
              txAcc: accName,
              ...(isOutlier
                ? {
                    itemStyle: {
                      color: g.color,
                      opacity: Math.min(1, dotOpacity + 0.22),
                      borderColor: ink,
                      borderWidth: 1,
                    },
                  }
                : {}),
            };
          }),
        })),
      ],
    };

    const height = groups.length === 1 ? 114 : groups.length === 2 ? 154 : 194;
    const summaryText =
      groups.length === 1
        ? `med ${usd(groups[0].stats.median)} · avg ${usd(groups[0].stats.mean)}`
        : `${totalCount} entries`;

    return { option, height, summaryText, totalCount };
  }, [scopedSearchTxs, accMap, catMap]);

  const activeSearchFilterCount = [
    searchQuery.trim(),
    searchPeriod !== "ALL" ? "1" : "",
    searchType !== "all" ? "1" : "",
    searchGroup !== "all" ? "1" : "",
    searchCategoryId,
    searchAccountId,
    searchMinAmt.trim(),
    searchMaxAmt.trim(),
    activeDrillYear || activeDrillMonth ? "1" : "",
    searchDrillCat ? "1" : "",
  ].filter(Boolean).length;

  const clearSearchFilters = () => {
    setSearchQuery("");
    setSearchMatchMode("contains");
    setSearchTextScope("both");
    setSearchPeriod("ALL");
    setSearchFrom("");
    setSearchTo("");
    setSearchType("all");
    setSearchGroup("all");
    setSearchCategoryId("");
    setSearchAccountId("");
    setSearchMinAmt("");
    setSearchMaxAmt("");
    setSearchSort("date_desc");
    setSearchDrillYear(null);
    setSearchDrillMonth(null);
    setSearchDrillCat(null);
  };

  // Multi-select helpers
  const visibleSelectableIds = useMemo(() => {
    if (view === "search") return scopedSearchTxs.slice(0, 250).map((t) => t.id);
    if (view === "daily" || view === "calendar") return groupedByDay.flatMap((g) => g.items.map((t) => t.id));
    return [];
  }, [view, scopedSearchTxs, groupedByDay]);

  const selectedList = useMemo(() => {
    const out: Transaction[] = [];
    for (const id of selectedIds) {
      const tx = liveTxById.get(id);
      if (tx) out.push(tx);
    }
    return out;
  }, [selectedIds, liveTxById]);

  const selectedCount = selectedList.length;

  const toggleSelectTx = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectGroup = (ids: string[]) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allIn = ids.length > 0 && ids.every((id) => next.has(id));
      for (const id of ids) {
        if (allIn) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  };

  const startLongPress = (tx: Transaction, e: React.PointerEvent) => {
    if (selectionMode) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    clearLongPress();
    longPressStartRef.current = { x: e.clientX, y: e.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      suppressNextClickRef.current = true;
      setSelectionMode(true);
      setSelectedIds(new Set([tx.id]));
    }, 380);
  };

  const moveLongPress = (e: React.PointerEvent) => {
    const start = longPressStartRef.current;
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) {
      clearLongPress();
    }
  };

  // Bulk actions
  const handleBulkDelete = async () => {
    if (selectedCount === 0) return;
    if (!confirm(`Delete ${selectedCount} selected transaction${selectedCount === 1 ? "" : "s"}?`)) return;
    const ids = selectedList.map((t) => t.id);
    const n = await deleteTransactionsBatch(ids);
    exitSelectionMode();
    onToast?.(`Deleted ${n} transaction${n === 1 ? "" : "s"}`);
  };

  const openBulkDate = () => {
    setBulkMenuOpen(false);
    setBulkDateVal(selectedList[0]?.date ?? todayIso());
    setBulkModal("date");
  };

  const applyBulkDate = async () => {
    if (!bulkDateVal || selectedCount === 0) return;
    const ids = selectedList.map((t) => t.id);
    const n = await updateTransactionsBatch(ids, (tx) => {
      tx.date = bulkDateVal;
      tx.timestamp = replaceDateKeepTimeMs(bulkDateVal, tx.timestamp);
    });
    exitSelectionMode();
    onToast?.(`Updated date on ${n} transaction${n === 1 ? "" : "s"}`);
  };

  const openBulkCategory = () => {
    setBulkMenuOpen(false);
    const nonXfer = selectedList.filter((t) => t.type === "income" || t.type === "expense");
    const allIncome = nonXfer.length > 0 && nonXfer.every((t) => t.type === "income");
    setBulkCatKind(allIncome ? "income" : "expense");
    setBulkModal("category");
  };

  const applyBulkCategory = async (categoryId: string) => {
    if (!categoryId || selectedCount === 0) return;
    const chosen = catMap.get(categoryId);
    const ids = selectedList.map((t) => t.id);
    const n = await updateTransactionsBatch(ids, (tx) => {
      if (tx.type === "transfer" || tx.type === "adjust_in" || tx.type === "adjust_out") return false;
      tx.categoryId = categoryId;
      if (chosen && (chosen.type === "expense" || chosen.type === "income")) {
        tx.type = chosen.type;
      }
      return true;
    });
    exitSelectionMode();
    onToast?.(`Updated category on ${n} transaction${n === 1 ? "" : "s"}`);
  };

  const openBulkAccount = () => {
    setBulkMenuOpen(false);
    setBulkModal("account");
  };

  const applyBulkAccount = async (accountId: string) => {
    if (!accountId || selectedCount === 0) return;
    const acc = accMap.get(accountId);
    const cur = acc ? curMap.get(acc.currencyId) : undefined;
    const mainIso = db.settings.mainCurrencyIso || "USD";
    const nextIso = cur?.iso ?? mainIso;
    const rate = cur?.rateToMain ?? 1;

    const ids = selectedList.map((t) => t.id);
    const n = await updateTransactionsBatch(ids, (tx) => {
      const isEquity = equityIds.has(accountId);
      if (tx.type === "transfer" && tx.toAccountId === tx.accountId) {
        // A buy or sell moves as a whole; it needs an account with both sides
        if (!isEquity) return false;
        tx.toAccountId = accountId;
      } else if (tx.type === "transfer" && tx.toAccountId === accountId) {
        return false;
      }
      tx.accountId = accountId;
      if (!isEquity) tx.accountLeg = null;
      if (tx.currencyIso !== nextIso) {
        tx.currencyIso = nextIso;
        tx.amountMain = nextIso === mainIso ? tx.amount : Math.round(tx.amount * rate * 100) / 100;
      }
      return true;
    });
    exitSelectionMode();
    onToast?.(`Updated account on ${n} transaction${n === 1 ? "" : "s"}`);
  };

  const openBulkNote = () => {
    setBulkMenuOpen(false);
    setBulkNoteVal(selectedList[0]?.note ?? "");
    setBulkModal("note");
  };

  const applyBulkNote = async () => {
    if (selectedCount === 0) return;
    const nextNote = bulkNoteVal.trim();
    const ids = selectedList.map((t) => t.id);
    const n = await updateTransactionsBatch(ids, (tx) => {
      tx.note = nextNote;
    });
    exitSelectionMode();
    onToast?.(`Updated note on ${n} transaction${n === 1 ? "" : "s"}`);
  };

  const renderMoneyManagerRow = (tx: Transaction, showDate = false) => {
    const kind = transferKind(tx);
    const legName = (name: string, leg: "cash" | "equity") => (leg === "equity" ? `${name} · Equity` : name);
    const accName = legName(accMap.get(tx.accountId)?.name ?? "?", sourceLeg(tx));
    const toAccName = tx.toAccountId
      ? legName(accMap.get(tx.toAccountId)?.name ?? "?", destLeg(tx))
      : "";
    // A buy or sell inside one account reads better as just the account name
    const xferName =
      (kind === "buy" || kind === "sell") && tx.accountId === tx.toAccountId
        ? (accMap.get(tx.accountId)?.name ?? "?")
        : `${accName} → ${toAccName}`;
    const { primary, sub } = catParts(tx);
    const isInc = tx.type === "income" || tx.type === "adjust_in";
    const isExp = tx.type === "expense" || tx.type === "adjust_out";
    const isTransfer = tx.type === "transfer";
    const amtClass = isInc ? "mm-amt-inc" : isExp ? "mm-amt-exp" : "mm-amt-xfer";
    const timeLabel = fmtTime(tx.timestamp);
    const cpp = transactionCpp(tx);
    const isSelected = selectionMode && selectedIds.has(tx.id);

    return (
      <button
        key={tx.id}
        type="button"
        className={`mm-tx-row ${showDate ? "has-date" : ""} ${isSelected ? "selected" : ""}`}
        onPointerDown={(e) => startLongPress(tx, e)}
        onPointerMove={moveLongPress}
        onPointerUp={clearLongPress}
        onPointerCancel={clearLongPress}
        onContextMenu={(e) => {
          e.preventDefault();
        }}
        onClick={() => {
          if (suppressNextClickRef.current) {
            suppressNextClickRef.current = false;
            return;
          }
          if (selectionMode) {
            toggleSelectTx(tx.id);
          } else {
            setEditingTx(tx);
          }
        }}
      >
        <div className="mm-tx-cat-col">
          {showDate ? (
            <>
              <div className="mm-search-date tabular">{tx.date}</div>
              <div className="mm-tx-cat-sub">
                {isTransfer && <ArrowRightLeft size={10} className="inline-icon" />}
                {sub ? `${primary}/${sub}` : primary}
              </div>
            </>
          ) : (
            <>
              <div className="mm-tx-cat-main">
                {isTransfer && <ArrowRightLeft size={10} className="inline-icon" />}
                {primary}
              </div>
              {sub && <div className="mm-tx-cat-sub">{sub}</div>}
            </>
          )}
        </div>
        <div className="mm-tx-mid-col">
          <div className="mm-tx-note">
            {tx.note || (isTransfer ? xferName : primary)}
          </div>
          <div className="mm-tx-meta">
            <span>{isTransfer ? xferName : accName}</span>
            {!showDate && timeLabel && <span> · {timeLabel}</span>}
          </div>
        </div>
        <div className={`mm-tx-amt-col ${amtClass}`}>
          <div className="mm-tx-amt tabular">
            {usd(tx.amountMain)}
          </div>
          {tx.currencyIso !== db.settings.mainCurrencyIso && (
            <div className="mm-tx-native tabular">
              {tx.amount.toLocaleString("en-US")} {tx.currencyIso}
            </div>
          )}
          {tx.creditRealValue != null && (
            <div className="mm-tx-native tabular">Real {usd(tx.creditRealValue)}</div>
          )}
          {tx.points ? (
            <div className="mm-tx-native tabular">
              {fmtPoints(tx.points)}
              {cpp !== null && ` · ${fmtCpp(cpp)}`}
            </div>
          ) : null}
        </div>
      </button>
    );
  };

  const selectedSearchCatLabel = useMemo(() => {
    if (!searchCategoryId) return "";
    if (searchCategoryId.startsWith("nosub:")) {
      const p = catMap.get(searchCategoryId.slice(6));
      return p ? `${p.name} (No subcategory)` : "";
    }
    const c = catMap.get(searchCategoryId);
    if (!c) return "";
    const p = c.parentId ? catMap.get(c.parentId) : undefined;
    return p ? `${p.name} › ${c.name}` : c.name;
  }, [searchCategoryId, catMap]);

  const allVisibleSelected =
    visibleSelectableIds.length > 0 && visibleSelectableIds.every((id) => selectedIds.has(id));

  return (
    <div className="page-pad ledger-pad">
      {/* Multi-Select Sticky Action Bar (matches Money Manager Screenshot 2) */}
      {selectionMode && (
        <div className="mm-sel-sticky">
          <div className="mm-sel-bar">
            <div className="mm-sel-left">
              <button type="button" className="icon-btn mm-sel-icon" onClick={exitSelectionMode} aria-label="Exit selection">
                <ArrowLeft size={19} />
              </button>
              <strong>Edit</strong>
            </div>
            <div className="mm-sel-right">
              <button
                type="button"
                className="icon-btn mm-sel-icon"
                disabled={selectedCount === 0}
                onClick={() => void handleBulkDelete()}
                aria-label="Delete selected"
                title="Delete selected"
              >
                <Trash2 size={18} />
              </button>
              <button
                type="button"
                className="icon-btn mm-sel-icon"
                disabled={selectedCount === 0}
                onClick={() => setBulkMenuOpen((v) => !v)}
                aria-label="Bulk edit options"
                title="Bulk edit options"
              >
                <MoreVertical size={18} />
              </button>
            </div>
          </div>

          <div className="mm-sel-subbar">
            <span>{selectedCount}(s) selected</span>
            {visibleSelectableIds.length > 0 && (
              <button
                type="button"
                className="mm-sel-all-btn"
                onClick={() => toggleSelectGroup(visibleSelectableIds)}
              >
                {allVisibleSelected ? "Deselect all" : "Select all"}
              </button>
            )}
          </div>

          {bulkMenuOpen && (
            <>
              <div className="mm-menu-scrim" onClick={() => setBulkMenuOpen(false)} />
              <div className="mm-sel-menu" role="menu">
                <button type="button" role="menuitem" onClick={openBulkDate}>
                  Edit All Dates
                </button>
                <button type="button" role="menuitem" onClick={openBulkCategory}>
                  Edit All Categories
                </button>
                <button type="button" role="menuitem" onClick={openBulkAccount}>
                  Edit All Accounts
                </button>
                <button type="button" role="menuitem" onClick={openBulkNote}>
                  Edit All Notes
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Unified Compact Header Block (Month bar + Subtabs + Income/Expenses/Total bar) */}
      <div className="mm-header-block">
        {!selectionMode && view !== "search" && (
          <div className="mm-ledger-top">
            <div className="mm-month-nav">
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setYm(view === "monthly" ? `${Number(activeYear) - 1}-01` : shiftYm(ym, -1));
                  setSelectedDay(null);
                }}
                aria-label="Previous"
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                className="mm-month-trigger"
                onClick={() => setMonthPickerOpen(true)}
                aria-label="Pick month and year"
              >
                {view === "monthly" ? activeYear : fmtMonth(ym)}
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setYm(view === "monthly" ? `${Number(activeYear) + 1}-01` : shiftYm(ym, 1));
                  setSelectedDay(null);
                }}
                aria-label="Next"
              >
                <ChevronRight size={18} />
              </button>
            </div>
            <div className="row-actions">
              {(view === "daily" || view === "calendar") && (
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setSelectionMode(true)}
                  title="Multi-select transactions"
                  aria-label="Multi-select transactions"
                >
                  <CheckSquare size={17} />
                </button>
              )}
              <button
                type="button"
                className={`icon-btn ${groupFilter !== "all" || showGroupBar ? "active" : ""}`}
                onClick={() => setShowGroupBar((v) => !v)}
                title="Filter by group"
              >
                <SlidersHorizontal size={17} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={openSearchView}
                title="Full search & filters"
              >
                <Search size={17} />
              </button>
            </div>
          </div>
        )}

        {!selectionMode && (
          <div className="mm-subtabs">
            {(
              [
                ["daily", "Daily"],
                ["calendar", "Calendar"],
                ["monthly", "Monthly"],
                ["search", "Search"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={view === id ? "active" : ""}
                onClick={() => (id === "search" ? openSearchView() : setView(id))}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Summary strip for Daily / Calendar — flat full-width Money Manager bar */}
        {(view === "daily" || view === "calendar") && (
          <div className="summary-strip mm-flat-strip">
            <div className="strip-cell">
              <span className="eyebrow">Income</span>
              <span className="val mm-amt-inc">{usd(monthTotals.inc)}</span>
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Expenses</span>
              <span className="val mm-amt-exp">{usd(monthTotals.exp)}</span>
              {monthTotals.points.points > 0 && (
                <span className="strip-subtext tabular">
                  {fmtPointsSubtext(monthTotals.points.points, monthTotals.points.cpp)}
                </span>
              )}
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Total</span>
              <span className="val">{usd(monthTotals.net)}</span>
            </div>
          </div>
        )}
      </div>

      {showGroupBar && view !== "search" && !selectionMode && (
        <PillSelector
          value={groupFilter}
          onChange={setGroupFilter}
          options={groupFilterOptions}
        />
      )}

      {/* Calendar View */}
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

      {/* Monthly View */}
      {view === "monthly" && (
        <div className="card">
          {yearMonths.length === 0 ? (
            <p className="muted-sm" style={{ textAlign: "center", padding: 14 }}>
              No transactions in {activeYear}.
            </p>
          ) : (
            <div className="acc-list">
              {yearMonths.map((m) => (
                <button
                  key={m.ym}
                  type="button"
                  className="tx-row"
                  onClick={() => {
                    setYm(m.ym);
                    setView("daily");
                  }}
                >
                  <div className="tx-left">
                    <strong>{fmtMonth(m.ym)}</strong>
                    <div className="muted-sm">{m.n} entries</div>
                  </div>
                  <div className="tx-right">
                    <div className="tabular mm-amt-inc">+{usd(m.inc, 0)}</div>
                    <div className="tabular mm-amt-exp">−{usd(m.exp, 0)}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Full Search & Filter Tool + Quick Filtered Dashboard */}
      {view === "search" && (
        <>
          <div className="card stack-form">
            <div className="inline-form">
              <div className="search-box">
                <Search size={15} />
                <input
                  ref={searchInputRef}
                  autoFocus
                  type="search"
                  className="no-native-clear"
                  placeholder={
                    searchTextScope === "title"
                      ? "Search title only…"
                      : searchTextScope === "desc"
                        ? "Search description only…"
                        : "Search title or description…"
                  }
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button type="button" className="icon-btn" onClick={() => setSearchQuery("")}>
                    <X size={14} />
                  </button>
                )}
              </div>
              <button
                type="button"
                className={`btn btn-sm ${searchShowFilters ? "btn-primary" : ""}`}
                onClick={() => setSearchShowFilters((v) => !v)}
              >
                <SlidersHorizontal size={14} /> Filters{activeSearchFilterCount > 0 ? ` (${activeSearchFilterCount})` : ""}
              </button>
            </div>

            <div className="search-opt-row" role="group" aria-label="Text search options">
              <button
                type="button"
                className={`search-opt-chip ${searchMatchMode === "word" ? "active" : ""}`}
                aria-pressed={searchMatchMode === "word"}
                onClick={() => setSearchMatchMode((cur) => (cur === "word" ? "contains" : "word"))}
              >
                Whole word
              </button>
              <button
                type="button"
                className={`search-opt-chip ${searchMatchMode === "exact" ? "active" : ""}`}
                aria-pressed={searchMatchMode === "exact"}
                onClick={() => setSearchMatchMode((cur) => (cur === "exact" ? "contains" : "exact"))}
              >
                Exact match
              </button>
              <button
                type="button"
                className={`search-opt-chip ${searchTextScope === "title" ? "active" : ""}`}
                aria-pressed={searchTextScope === "title"}
                onClick={() => setSearchTextScope((cur) => (cur === "title" ? "both" : "title"))}
              >
                Title only
              </button>
              <button
                type="button"
                className={`search-opt-chip ${searchTextScope === "desc" ? "active" : ""}`}
                aria-pressed={searchTextScope === "desc"}
                onClick={() => setSearchTextScope((cur) => (cur === "desc" ? "both" : "desc"))}
              >
                Description only
              </button>
            </div>

            {searchShowFilters && (
              <div className="stack-form" style={{ paddingTop: 4 }}>
                <div className="field-row">
                  <label>Period</label>
                  <PillSelector
                    value={searchPeriod}
                    onChange={setSearchPeriod}
                    options={[
                      { value: "ALL", label: "All time" },
                      { value: "1M", label: "1M" },
                      { value: "6M", label: "6M" },
                      { value: "YTD", label: "YTD" },
                      { value: "1Y", label: "1Y" },
                      { value: "CUSTOM", label: "Custom" },
                    ]}
                  />
                </div>
                {searchPeriod === "CUSTOM" && (
                  <div className="inline-form">
                    <input type="date" value={searchFrom} onChange={(e) => setSearchFrom(e.target.value)} />
                    <span className="muted-sm">to</span>
                    <input type="date" value={searchTo} onChange={(e) => setSearchTo(e.target.value)} />
                  </div>
                )}

                <div className="field-row">
                  <label>Type</label>
                  <PillSelector
                    value={searchType}
                    onChange={setSearchType}
                    options={[
                      { value: "all", label: "All" },
                      { value: "expense", label: "Expense" },
                      { value: "income", label: "Income" },
                      { value: "transfer", label: "Transfer" },
                    ]}
                  />
                </div>

                <div className="field-row">
                  <label>Group</label>
                  <PillSelector
                    value={searchGroup}
                    onChange={setSearchGroup}
                    options={groupFilterOptions}
                  />
                </div>

                <div className="field-grid-2">
                  <PickerField
                    label="Category"
                    valueLabel={selectedSearchCatLabel}
                    placeholder="Any category"
                    onClick={() => setSearchPicker(searchType === "income" ? "catInc" : "catExp")}
                  />
                  <PickerField
                    label="Account"
                    valueLabel={searchAccountId ? (accMap.get(searchAccountId)?.name ?? "") : ""}
                    placeholder="Any account"
                    onClick={() => setSearchPicker("account")}
                  />
                </div>

                <div className="field-grid-2">
                  <div className="field-row">
                    <label>Min Amount (USD)</label>
                    <input
                      type="number"
                      placeholder="0"
                      value={searchMinAmt}
                      onChange={(e) => setSearchMinAmt(e.target.value)}
                    />
                  </div>
                  <div className="field-row">
                    <label>Max Amount (USD)</label>
                    <input
                      type="number"
                      placeholder="Any"
                      value={searchMaxAmt}
                      onChange={(e) => setSearchMaxAmt(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field-row">
                  <label>Sort By</label>
                  <PillSelector
                    value={searchSort}
                    onChange={setSearchSort}
                    options={[
                      { value: "date_desc", label: "Newest" },
                      { value: "date_asc", label: "Oldest" },
                      { value: "amt_desc", label: "Largest" },
                      { value: "amt_asc", label: "Smallest" },
                    ]}
                  />
                </div>

                {activeSearchFilterCount > 0 && (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={clearSearchFilters}>
                    Clear all filters
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Collapsible Quick Dashboard for Filtered Search Results (collapsed by default) */}
          <div className="card section-card">
            <div
              className="section-head clickable"
              style={{ marginBottom: searchShowSummary ? 6 : 0, alignItems: "center" }}
              onClick={() => setSearchShowSummary((v) => !v)}
            >
              <div>
                <h3 style={{ margin: 0 }}>
                  <span className={`chev ${searchShowSummary ? "open" : ""}`} style={{ marginRight: 5 }}>
                    ▶
                  </span>
                  Filtered Summary
                  {activeDrillMonth
                    ? ` · ${fmtMonth(activeDrillMonth)}`
                    : activeDrillYear
                      ? ` · ${activeDrillYear}`
                      : ""}
                  {searchDrillCat
                    ? ` · ${searchDrillCat.sub ? `${searchDrillCat.primary} › ${searchDrillCat.sub}` : searchDrillCat.primary}`
                    : ""}
                </h3>
                <p className="muted-sm">
                  {searchDashboard.count} match{searchDashboard.count === 1 ? "" : "es"}
                  {!searchShowSummary && searchDashboard.exp > 0 ? ` · exp ${usd(searchDashboard.exp)}` : ""}
                  {!searchShowSummary && searchDashboard.points.points > 0
                    ? ` · ${fmtPointsSubtext(searchDashboard.points.points, searchDashboard.points.cpp)}`
                    : ""}
                  {!searchShowSummary && searchDashboard.inc > 0 ? ` · inc ${usd(searchDashboard.inc)}` : ""}
                  {searchShowSummary && searchDashboard.avgExp > 0 ? ` · avg expense ${usd(searchDashboard.avgExp)}` : ""}
                </p>
              </div>
              <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                {(activeDrillYear || activeDrillMonth || searchDrillCat) && (
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => {
                      setSearchDrillYear(null);
                      setSearchDrillMonth(null);
                      setSearchDrillCat(null);
                    }}
                  >
                    Reset ×
                  </button>
                )}
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => setSearchShowSummary((v) => !v)}
                >
                  {searchShowSummary ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            {searchShowSummary && (
              <>
            <div className="summary-strip mm-boxed-strip">
              <div className="strip-cell">
                <span className="eyebrow">Income</span>
                <span className="val mm-amt-inc">{usd(searchDashboard.inc)}</span>
              </div>
              <div className="strip-cell">
                <span className="eyebrow">Expenses</span>
                <span className="val mm-amt-exp">{usd(searchDashboard.exp)}</span>
                {searchDashboard.points.points > 0 && (
                  <span className="strip-subtext tabular">
                    {fmtPointsSubtext(searchDashboard.points.points, searchDashboard.points.cpp)}
                  </span>
                )}
              </div>
              <div className="strip-cell">
                <span className="eyebrow">Net</span>
                <span className="val">{usd(searchDashboard.net)}</span>
              </div>
            </div>

            {searchBarOption && (
              <div style={{ marginTop: 8 }}>
                <div className="section-head" style={{ marginBottom: 4 }}>
                  <span className="muted-sm">
                    {effectiveSearchGranularity === "year"
                      ? `${searchTimeline.years[0][0]}–${searchTimeline.years[searchTimeline.years.length - 1][0]} by year (tap a bar to filter)`
                      : `${searchTimeline.months[0][0]}–${searchTimeline.months[searchTimeline.months.length - 1][0]} by month (tap a bar to filter)`}
                  </span>
                  {searchTimeline.years.length > 1 && (
                    <div className="seg-tabs compact">
                      <button
                        type="button"
                        className={effectiveSearchGranularity === "year" ? "active" : ""}
                        onClick={() => {
                          setSearchChartGranularity("year");
                          setSearchDrillMonth(null);
                        }}
                      >
                        Year
                      </button>
                      <button
                        type="button"
                        className={effectiveSearchGranularity === "month" ? "active" : ""}
                        onClick={() => {
                          setSearchChartGranularity("month");
                          setSearchDrillYear(null);
                        }}
                      >
                        Month
                      </button>
                    </div>
                  )}
                </div>
                <EChart
                  option={searchBarOption}
                  height={150}
                  columnCount={primarySearchSeries.length}
                  onColumnClick={(idx) => {
                    const entry = primarySearchSeries[idx];
                    if (!entry) return;
                    const key = entry[0];
                    if (effectiveSearchGranularity === "year") {
                      if (activeDrillYear === key) {
                        setSearchDrillYear(null);
                        setSearchDrillMonth(null);
                      } else {
                        setSearchDrillYear(key);
                        setSearchDrillMonth(null);
                      }
                    } else {
                      if (activeDrillMonth === key) {
                        setSearchDrillMonth(null);
                        setSearchDrillYear(null);
                      } else {
                        setSearchDrillMonth(key);
                        setSearchDrillYear(key.slice(0, 4));
                      }
                    }
                  }}
                />
              </div>
            )}

            {/* Drill-down Months Chart when a Year bar is selected (matching Stats) */}
            {drillMonthBarOption && activeDrillYear && (
              <div style={{ marginTop: 8, paddingTop: 6, borderTop: "1px solid var(--rule)" }}>
                <div className="section-head" style={{ marginBottom: 4 }}>
                  <span className="muted-sm">
                    Months in <strong>{activeDrillYear}</strong> (tap a month to filter)
                  </span>
                  {activeDrillMonth && (
                    <button type="button" className="btn-link" onClick={() => setSearchDrillMonth(null)}>
                      All {activeDrillYear}
                    </button>
                  )}
                </div>
                <EChart
                  option={drillMonthBarOption}
                  height={135}
                  columnCount={drillYearMonths.length}
                  onColumnClick={(idx) => {
                    const entry = drillYearMonths[idx];
                    if (!entry) return;
                    const mKey = entry[0];
                    setSearchDrillMonth((cur) => (cur === mKey ? null : mKey));
                  }}
                />
              </div>
            )}

            {/* Box Plot + Entry Dots (1 dot = 1 entry) */}
            {searchBoxPlot && (
              <div style={{ marginTop: 8, paddingTop: 6, borderTop: "1px solid var(--rule)" }}>
                <div className="section-head" style={{ marginBottom: 4 }}>
                  <span className="muted-sm">
                    Distribution (1 dot = 1 entry)
                  </span>
                  <span className="muted-sm mono">{searchBoxPlot.summaryText}</span>
                </div>
                <EChart option={searchBoxPlot.option} height={searchBoxPlot.height} />
              </div>
            )}

            {/* Category & Subcategory Breakdown (tap any category or subcategory to filter!) */}
            {searchDashboard.cats.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div className="section-head" style={{ marginBottom: 4 }}>
                  <span className="eyebrow">
                    Breakdown (tap to filter)
                    {searchDrillCat && (
                      <>
                        {" "}
                        <button
                          type="button"
                          className="btn-link"
                          style={{ marginLeft: 4 }}
                          onClick={() => setSearchDrillCat(null)}
                        >
                          Clear ×
                        </button>
                      </>
                    )}
                  </span>
                  <div className="seg-tabs compact">
                    <button
                      type="button"
                      className={searchBreakdownLevel === "cat" ? "active" : ""}
                      onClick={() => setSearchBreakdownLevel("cat")}
                    >
                      Cat
                    </button>
                    <button
                      type="button"
                      className={searchBreakdownLevel === "sub" ? "active" : ""}
                      onClick={() => setSearchBreakdownLevel("sub")}
                    >
                      Sub
                    </button>
                  </div>
                </div>

                {searchBreakdownLevel === "cat" ? (
                  <div className="mm-pct-list">
                    {searchDashboard.cats.map((c, idx) => {
                      const p = Math.round(pct(c.total, searchDashboard.catsSum));
                      const hasSubs =
                        c.subs.length > 0 && !(c.subs.length === 1 && c.subs[0].name === "(no subcategory)");
                      const isCatActive = searchDrillCat?.primary === c.name && searchDrillCat.sub === undefined;
                      const isCatOrSubActive = searchDrillCat?.primary === c.name;
                      const autoExpand = searchDashboard.cats.length === 1 && hasSubs;
                      const isExpanded = autoExpand || isCatOrSubActive || expandedSearchCats.has(c.name);
                      return (
                        <div key={c.name} className="mm-pct-group">
                          <button
                            type="button"
                            className={`mm-pct-row mm-pct-btn clickable ${isCatActive ? "active-drill" : ""} ${
                              searchDrillCat && !isCatOrSubActive ? "dimmed-drill" : ""
                            }`}
                            onClick={() => {
                              if (isCatActive) {
                                setSearchDrillCat(null);
                              } else {
                                setSearchDrillCat({ primary: c.name });
                                if (hasSubs) {
                                  setExpandedSearchCats((prev) => new Set(prev).add(c.name));
                                }
                              }
                            }}
                          >
                            <span
                              className="mm-pct-badge"
                              style={{ background: BADGE_COLORS[idx % BADGE_COLORS.length] }}
                            >
                              {p}%
                            </span>
                            <span className="mm-pct-name">
                              {hasSubs && !autoExpand && (
                                <span
                                  className={`chev ${isExpanded ? "open" : ""}`}
                                  style={{ marginRight: 4 }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExpandedSearchCats((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(c.name)) next.delete(c.name);
                                      else next.add(c.name);
                                      return next;
                                    });
                                  }}
                                >
                                  ▶
                                </span>
                              )}
                              {c.name}
                            </span>
                            <span className="muted-sm">{c.n}</span>
                            <span className="amt-stack tabular">
                              <span className="mm-pct-amt">{usd(c.total)}</span>
                              {c.points.points > 0 && (
                                <span className="mm-tx-native">
                                  {fmtPointsSubtext(c.points.points, c.points.cpp)}
                                </span>
                              )}
                            </span>
                          </button>
                          {isExpanded && hasSubs && (
                            <div className="mm-sub-breakdown">
                              {c.subs.map((s) => {
                                const sp = Math.round(pct(s.total, c.total));
                                const isSubActive =
                                  searchDrillCat?.primary === c.name && searchDrillCat.sub === s.name;
                                return (
                                  <button
                                    key={s.name}
                                    type="button"
                                    className={`mm-sub-row mm-sub-btn ${isSubActive ? "active-drill" : ""} ${
                                      searchDrillCat && !isSubActive && !isCatActive ? "dimmed-drill" : ""
                                    }`}
                                    onClick={() => {
                                      if (isSubActive) {
                                        setSearchDrillCat(null);
                                      } else {
                                        setSearchDrillCat({ primary: c.name, sub: s.name });
                                      }
                                    }}
                                  >
                                    <span className="mm-sub-pct muted-sm tabular">{sp}%</span>
                                    <span className="mm-sub-name">{s.name}</span>
                                    <span className="muted-sm">{s.n}</span>
                                    <span className="amt-stack tabular">
                                      <span className="mm-sub-amt">{usd(s.total)}</span>
                                      {s.points.points > 0 && (
                                        <span className="mm-tx-native">
                                          {fmtPointsSubtext(s.points.points, s.points.cpp)}
                                        </span>
                                      )}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="mm-pct-list">
                    {searchDashboard.subs.map((s, idx) => {
                      const p = Math.round(pct(s.total, searchDashboard.subsSum));
                      const isSubActive = searchDrillCat?.primary === s.primary && searchDrillCat.sub === s.sub;
                      return (
                        <button
                          key={s.key}
                          type="button"
                          className={`mm-pct-row mm-pct-btn clickable ${isSubActive ? "active-drill" : ""} ${
                            searchDrillCat && !isSubActive ? "dimmed-drill" : ""
                          }`}
                          onClick={() => {
                            if (isSubActive) {
                              setSearchDrillCat(null);
                            } else {
                              setSearchDrillCat({ primary: s.primary, sub: s.sub });
                            }
                          }}
                        >
                          <span
                            className="mm-pct-badge"
                            style={{ background: BADGE_COLORS[idx % BADGE_COLORS.length] }}
                          >
                            {p}%
                          </span>
                          <span className="mm-pct-name">
                            {s.sub === "(no subcategory)" ? s.primary : `${s.primary} › ${s.sub}`}
                          </span>
                          <span className="muted-sm">{s.n}</span>
                          <span className="amt-stack tabular">
                            <span className="mm-pct-amt">{usd(s.total)}</span>
                            {s.points.points > 0 && (
                              <span className="mm-tx-native">
                                {fmtPointsSubtext(s.points.points, s.points.cpp)}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
              </>
            )}
          </div>

          {/* Matching Transactions List */}
          <div className="card day-card">
            <div className="day-head">
              <span>Results ({scopedSearchTxs.length}{scopedSearchTxs.length > 250 ? ", top 250" : ""})</span>
              {!selectionMode && scopedSearchTxs.length > 0 && (
                <button type="button" className="btn-link" onClick={() => setSelectionMode(true)}>
                  <CheckSquare size={13} /> Select
                </button>
              )}
            </div>
            <div className="tx-list">
              {scopedSearchTxs.length === 0 ? (
                <p className="muted-sm" style={{ padding: 16, textAlign: "center" }}>
                  No transactions match the current filters.
                </p>
              ) : (
                scopedSearchTxs.slice(0, 250).map((tx) => renderMoneyManagerRow(tx, true))
              )}
            </div>
          </div>
        </>
      )}

      {/* Daily / Calendar Day Groups */}
      {(view === "daily" || view === "calendar") &&
        (groupedByDay.length === 0 ? (
          <div className="card empty-card">
            <p>No transactions in {selectedDay ? fmtFullDay(selectedDay) : fmtMonth(ym)}.</p>
            <p className="muted-sm">Tap <strong>+</strong> to log one.</p>
          </div>
        ) : (
          <div className="day-groups">
            {groupedByDay.map((g) => {
              const b = dayBadgeParts(g.date);
              const dayIds = g.items.map((t) => t.id);
              return (
                <div key={g.date} className="card day-card">
                  <div
                    className={`mm-day-head ${selectionMode ? "clickable" : ""}`}
                    onClick={() => {
                      if (selectionMode) toggleSelectGroup(dayIds);
                    }}
                  >
                    <div className="mm-day-left">
                      <span className="mm-day-num">{b.day}</span>
                      <span className={`mm-dow-pill ${b.isSun ? "sun" : b.isSat ? "sat" : ""}`}>{b.dow}</span>
                      <span className="mm-day-my">{b.my}</span>
                    </div>
                    <div className="day-sums">
                      {g.inc !== 0 && <span className="mm-amt-inc">{usd(g.inc)}</span>}
                      {g.exp !== 0 && <span className="mm-amt-exp">{usd(g.exp)}</span>}
                    </div>
                  </div>
                  <div className="tx-list">{g.items.map((tx) => renderMoneyManagerRow(tx, false))}</div>
                </div>
              );
            })}
          </div>
        ))}

      {!selectionMode && (
        <button type="button" className="fab" onClick={() => setEditingTx("new")} aria-label="Add transaction">
          <Plus size={22} />
        </button>
      )}

      {/* Month / Year Picker Modal (Screenshot 1) */}
      {monthPickerOpen && (
        <MonthYearPickerModal
          value={ym}
          onSelect={(nextYm) => {
            setYm(nextYm);
            setSelectedDay(null);
          }}
          onClose={() => setMonthPickerOpen(false)}
        />
      )}

      {editingTx && (
        <TransactionSheet
          key={editingTx === "new" ? `new-${newTxInstanceKey}` : editingTx.id}
          db={db}
          initial={editingTx === "new" ? null : editingTx}
          defaultDate={selectedDay ?? (ym === todayIso().slice(0, 7) ? todayIso() : `${ym}-01`)}
          onClose={() => setEditingTx(null)}
        />
      )}

      {/* Bulk Edit: Date */}
      {bulkModal === "date" && (
        <div
          className="modal-backdrop picker-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setBulkModal(null);
          }}
        >
          <div className="modal-sheet mm-bulk-dialog" role="dialog" aria-modal="true" aria-label="Edit All Dates">
            <div className="modal-header">
              <h3>Edit All Dates ({selectedCount})</h3>
              <button type="button" className="icon-btn" onClick={() => setBulkModal(null)} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <div className="field-row">
                <label>New Date</label>
                <input
                  type="date"
                  value={bulkDateVal}
                  onChange={(e) => setBulkDateVal(e.target.value)}
                />
              </div>
              <p className="muted-sm">Each transaction keeps its original time of day.</p>
              <div className="modal-footer-row">
                <button type="button" className="btn btn-ghost" onClick={() => setBulkModal(null)}>
                  Cancel
                </button>
                <button type="button" className="btn btn-primary" onClick={() => void applyBulkDate()}>
                  Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Edit: Note */}
      {bulkModal === "note" && (
        <div
          className="modal-backdrop picker-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setBulkModal(null);
          }}
        >
          <div className="modal-sheet mm-bulk-dialog" role="dialog" aria-modal="true" aria-label="Edit All Notes">
            <div className="modal-header">
              <h3>Edit All Notes ({selectedCount})</h3>
              <button type="button" className="icon-btn" onClick={() => setBulkModal(null)} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <div className="field-row">
                <label>New Note</label>
                <input
                  type="text"
                  autoFocus
                  placeholder="Leave empty to clear note"
                  value={bulkNoteVal}
                  onChange={(e) => setBulkNoteVal(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void applyBulkNote();
                  }}
                />
              </div>
              <div className="modal-footer-row">
                <button type="button" className="btn btn-ghost" onClick={() => setBulkModal(null)}>
                  Cancel
                </button>
                <button type="button" className="btn btn-primary" onClick={() => void applyBulkNote()}>
                  Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Edit: Category (with quick Expense / Income switch if needed) */}
      {bulkModal === "category" && (
        <CategoryPickerSheet
          db={db}
          kind={bulkCatKind}
          value=""
          onSelect={(catId) => void applyBulkCategory(catId)}
          onClose={() => setBulkModal(null)}
          onSwitchKind={() => setBulkCatKind((k) => (k === "expense" ? "income" : "expense"))}
        />
      )}

      {/* Bulk Edit: Account */}
      {bulkModal === "account" && (
        <AccountPickerSheet
          db={db}
          title={`Edit Account (${selectedCount})`}
          value=""
          onSelect={(accId) => void applyBulkAccount(accId)}
          onClose={() => setBulkModal(null)}
        />
      )}

      {(searchPicker === "catExp" || searchPicker === "catInc") && (
        <CategoryPickerSheet
          db={db}
          kind={searchPicker === "catInc" ? "income" : "expense"}
          value={searchCategoryId}
          filterMode
          allowClear={{ label: "Any category" }}
          onSwitchKind={
            searchType === "all"
              ? () => setSearchPicker((cur) => (cur === "catInc" ? "catExp" : "catInc"))
              : undefined
          }
          onSelect={setSearchCategoryId}
          onClose={() => setSearchPicker(null)}
        />
      )}

      {searchPicker === "account" && (
        <AccountPickerSheet
          db={db}
          title="Filter by Account"
          value={searchAccountId}
          includeHidden
          allowClear={{ label: "Any account" }}
          onSelect={setSearchAccountId}
          onClose={() => setSearchPicker(null)}
        />
      )}
    </div>
  );
}
