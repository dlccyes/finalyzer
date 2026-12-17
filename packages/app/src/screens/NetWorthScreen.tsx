import { useMemo, useState } from "react";
import type { EChartsCoreOption } from "echarts";
import { buildNetWorthSeries, resolveDefaultGroupName, type FinDb, type PeriodPreset } from "@finalyzer/core";
import { EChart, cssVar } from "../components/EChart";
import { fmtDay, fmtMonth, fmtShortMonth, formatDelta, pct, shortMoney, usd } from "../utils/format";

interface NetWorthScreenProps {
  db: FinDb;
}

const PRESETS: PeriodPreset[] = ["1M", "6M", "YTD", "1Y", "ALL", "CUSTOM"];
const CURRENCY_FILTERS = ["ALL", "USD", "TWD"] as const;
type CurrencyFilter = (typeof CURRENCY_FILTERS)[number];
const PALETTE = ["#5c7cfa", "#20c997", "#fcc419", "#ff6b6b", "#cc5de8", "#22b8cf", "#ff922b"];

export function NetWorthScreen({ db }: NetWorthScreenProps) {
  const nw = useMemo(() => buildNetWorthSeries(db), [db]);
  const defaultGroupName = useMemo(
    () => resolveDefaultGroupName(db.settings.groupRules),
    [db.settings.groupRules],
  );
  const displayPortfolioName = (p: string) =>
    p.toLowerCase() === "me" ? defaultGroupName : p.charAt(0).toUpperCase() + p.slice(1);

  const [pf, setPf] = useState<string>("me");
  const [curFilter, setCurFilter] = useState<CurrencyFilter>("USD");
  const [range, setRange] = useState<PeriodPreset>("ALL");
  const [cfrom, setCfrom] = useState("");
  const [cto, setCto] = useState("");
  const [selMonthIdx, setSelMonthIdx] = useState<number | null>(null);
  const [scopeKey, setScopeKey] = useState<string | null>(null);
  const [view, setView] = useState<"pie" | "list">("pie");
  const [level, setLevel] = useState<"group" | "account">("group");

  const portfolios = useMemo(() => {
    if (!nw) return ["me"];
    const names = [...new Set(nw.accounts.map((a) => a.portfolio))];
    return names.length ? names : ["me"];
  }, [nw]);

  const effectivePf = pf === "all" || portfolios.includes(pf) ? pf : portfolios[0];

  const filteredAccts = useMemo(() => {
    if (!nw) return [];
    return nw.accounts.filter(
      (a) =>
        (effectivePf === "all" || a.portfolio === effectivePf) &&
        (curFilter === "ALL" || a.currencyIso === curFilter),
    );
  }, [nw, effectivePf, curFilter]);

  const span = useMemo<[number, number]>(() => {
    if (!nw || filteredAccts.length === 0) return [0, 0];
    let first = "9999-99";
    let last = "";
    for (const a of filteredAccts) {
      if (a.first.slice(0, 7) < first) first = a.first.slice(0, 7);
      if (a.last.slice(0, 7) > last) last = a.last.slice(0, 7);
    }
    const fi = Math.max(0, nw.months.findIndex((m) => m.m === first));
    const li = Math.max(fi, nw.months.findIndex((m) => m.m === last));
    return [fi, li];
  }, [nw, filteredAccts]);

  const win = useMemo<[number, number]>(() => {
    if (!nw) return [0, 0];
    const [f, l] = span;
    const at = (ym: string) => nw.months.findIndex((mo) => mo.m === ym);
    let a = f;
    let b = l;
    if (range === "1M") a = l - 1;
    else if (range === "6M") a = l - 6;
    else if (range === "1Y") a = l - 12;
    else if (range === "YTD") {
      const k = at(`${Number(nw.months[l].m.slice(0, 4)) - 1}-12`);
      a = k >= 0 ? k : f;
    } else if (range === "CUSTOM") {
      const x = at(cfrom);
      const y = at(cto);
      if (x >= 0) a = x;
      if (y >= 0) b = y;
      if (a > b) [a, b] = [b, a];
    }
    const clamp = (k: number) => Math.max(f, Math.min(k, l));
    return [clamp(a), clamp(b)];
  }, [nw, span, range, cfrom, cto]);

  const groups = useMemo(() => {
    const raw = ["Cash", "Brokerage", "Retirement", ...new Set(filteredAccts.map((a) => a.group))];
    return raw.filter((g, i, arr) => arr.indexOf(g) === i && filteredAccts.some((a) => a.group === g));
  }, [filteredAccts]);

  const inScope = (a: (typeof filteredAccts)[number]) =>
    !scopeKey || (scopeKey.startsWith("g:") ? a.group === scopeKey.slice(2) : `a:${a.id}` === scopeKey);

  const totalAt = (monthIdx: number, pred: (a: (typeof filteredAccts)[number]) => boolean = () => true) =>
    monthIdx < 0
      ? 0
      : Math.round(filteredAccts.filter(pred).reduce((s, a) => s + (a.values[monthIdx] || 0), 0) * 100) / 100;

  if (!nw) {
    return (
      <div className="page-pad">
        <div className="card empty-card">
          <h3>No Net Worth Snapshots Yet</h3>
          <p className="muted-sm">
            Add brokerage accounts &amp; valuations under <strong>Accounts → Snapshots</strong> or record cash transactions in the Ledger.
          </p>
        </div>
      </div>
    );
  }

  const filterBar = (
    <div className="card filter-card">
      <div className="nw-filter-row">
        <div className="seg-tabs">
          {portfolios.map((p) => (
            <button
              key={p}
              type="button"
              className={effectivePf === p ? "active" : ""}
              onClick={() => {
                setPf(p);
                setScopeKey(null);
                setSelMonthIdx(null);
              }}
            >
              {displayPortfolioName(p)}
            </button>
          ))}
          {portfolios.length > 1 && (
            <button
              type="button"
              className={effectivePf === "all" ? "active" : ""}
              onClick={() => {
                setPf("all");
                setScopeKey(null);
                setSelMonthIdx(null);
              }}
            >
              All
            </button>
          )}
        </div>

        <div className="seg-tabs">
          {CURRENCY_FILTERS.map((c) => (
            <button
              key={c}
              type="button"
              className={curFilter === c ? "active" : ""}
              onClick={() => {
                setCurFilter(c);
                setScopeKey(null);
                setSelMonthIdx(null);
              }}
            >
              {c === "ALL" ? "All" : c}
            </button>
          ))}
        </div>
      </div>

      <div className="period-pills" style={{ marginTop: 8 }}>
        {PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            className={range === p ? "active" : ""}
            onClick={() => {
              const next = range === p && p !== "ALL" ? "ALL" : p;
              if (next === "CUSTOM" && !cfrom) {
                setCfrom(nw.months[win[0]].m);
                setCto(nw.months[win[1]].m);
              }
              setRange(next);
              setSelMonthIdx(null);
            }}
          >
            {p}
          </button>
        ))}
      </div>

      {range === "CUSTOM" && (
        <div className="inline-form" style={{ marginTop: 8 }}>
          <input type="month" value={cfrom || nw.months[win[0]].m} onChange={(e) => setCfrom(e.target.value)} />
          <span>to</span>
          <input type="month" value={cto || nw.months[win[1]].m} onChange={(e) => setCto(e.target.value)} />
        </div>
      )}
    </div>
  );

  if (filteredAccts.length === 0) {
    return (
      <div className="page-pad">
        {filterBar}
        <div className="card empty-card">
          <h3>No {curFilter === "ALL" ? "" : `${curFilter} `}Accounts</h3>
          <p className="muted-sm">
            No {curFilter === "ALL" ? "" : `${curFilter} `}accounts found in this portfolio. Switch currency or portfolio above.
          </p>
        </div>
      </div>
    );
  }

  const [wf, wl] = win;
  const activeIdx = selMonthIdx !== null && selMonthIdx >= wf && selMonthIdx <= wl ? selMonthIdx : wl;
  const prevIdx = activeIdx > span[0] ? activeIdx - 1 : -1;
  const periodBaseIdx = range === "ALL" ? -1 : wf;

  const indices: number[] = [];
  for (let k = wf; k <= wl; k++) indices.push(k);
  const lineVals = indices.map((k) => totalAt(k, inScope));
  const up = lineVals.length < 2 || lineVals[lineVals.length - 1] >= lineVals[0];
  const lineDelta = lineVals.length >= 2 ? formatDelta(lineVals[lineVals.length - 1], lineVals[0]) : null;
  const selPos = indices.indexOf(activeIdx);

  const scopeLabel = !scopeKey
    ? "Net Worth"
    : scopeKey.startsWith("g:")
      ? scopeKey.slice(2)
      : (nw.accounts.find((a) => `a:${a.id}` === scopeKey)?.label ?? "Account");

  const lineOption: EChartsCoreOption = {
    grid: { left: 8, right: 20, top: 16, bottom: 4, containLabel: true },
    tooltip: {
      trigger: "axis",
      confine: true,
      backgroundColor: cssVar("--surface") || "#181c22",
      borderColor: cssVar("--rule") || "#2d333d",
      textStyle: { color: cssVar("--ink") || "#eef2f6", fontSize: 12 },
      formatter: (ps: Array<{ dataIndex: number }>) => {
        const k = ps[0]?.dataIndex ?? 0;
        const mIdx = indices[k];
        if (mIdx === undefined) return "";
        const val = lineVals[k];
        const chg = k > 0 ? formatDelta(val, lineVals[k - 1]).text : "";
        return `<b>${fmtMonth(nw.months[mIdx].m)}</b><br/>${scopeLabel}: ${usd(val)}${chg ? `<br/>MoM: ${chg}` : ""}`;
      },
    },
    xAxis: {
      type: "category",
      data: indices.map((k) => fmtShortMonth(nw.months[k].m)),
      boundaryGap: indices.length === 1,
      axisLabel: { color: cssVar("--muted") || "#8b949e", fontSize: 11 },
    },
    yAxis: {
      type: "value",
      axisLabel: { color: cssVar("--muted") || "#8b949e", fontSize: 11, formatter: (v: number) => shortMoney(v) },
      splitLine: { lineStyle: { color: cssVar("--grid") || "rgba(128,128,128,0.15)" } },
    },
    series: [
      {
        type: "line",
        symbol: "circle",
        data: lineVals.map((v, k) => ({ value: v, symbolSize: k === selPos ? 10 : 5 })),
        lineStyle: { color: up ? "#20c997" : "#ff6b6b", width: 2.5 },
        itemStyle: { color: up ? "#20c997" : "#ff6b6b" },
        areaStyle: { color: up ? "rgba(32,201,151,0.14)" : "rgba(255,107,107,0.14)" },
      },
    ],
  };

  const pieItems =
    level === "group"
      ? groups.map((g, i) => ({
          key: `g:${g}`,
          label: g,
          total: totalAt(activeIdx, (a) => a.group === g),
          color: PALETTE[i % PALETTE.length],
        }))
      : filteredAccts
          .map((a, i) => ({
            key: `a:${a.id}`,
            label: a.label,
            total: a.values[activeIdx] || 0,
            color: PALETTE[i % PALETTE.length],
          }))
          .filter((x) => x.total > 0)
          .sort((a, b) => b.total - a.total);

  const pieOption: EChartsCoreOption = {
    tooltip: {
      trigger: "item",
      confine: true,
      backgroundColor: cssVar("--surface") || "#181c22",
      borderColor: cssVar("--rule") || "#2d333d",
      textStyle: { color: cssVar("--ink") || "#eef2f6", fontSize: 12 },
      formatter: (p: { name: string; value: number; percent: number }) =>
        `<b>${p.name}</b><br/>${usd(p.value)} (${p.percent.toFixed(1)}%)`,
    },
    series: [
      {
        type: "pie",
        radius: ["32%", "70%"],
        center: ["50%", "50%"],
        label: { show: false },
        itemStyle: { borderColor: cssVar("--surface") || "#181c22", borderWidth: 2 },
        data: pieItems.map((s) => ({
          name: s.label,
          value: s.total,
          itemStyle: { color: s.color, opacity: scopeKey && s.key !== scopeKey ? 0.35 : 1 },
        })),
      },
    ],
  };

  const totalNow = totalAt(activeIdx);

  return (
    <div className="page-pad">
      {/* Portfolio + Currency + Period controls */}
      {filterBar}

      {/* KPI Tiles */}
      <div className="kpi-grid">
        {(
          [
            ["Net Worth", totalNow, prevIdx >= 0 ? totalAt(prevIdx) : null] as [string, number, number | null],
            ...groups.slice(0, 3).map(
              (g): [string, number, number | null] => [
                g,
                totalAt(activeIdx, (a) => a.group === g),
                prevIdx >= 0 ? totalAt(prevIdx, (a) => a.group === g) : null,
              ],
            ),
          ]
        ).map(([label, val, prev]) => {
            const delta = prev !== null ? formatDelta(val, prev) : null;
            return (
              <div key={label} className="kpi-tile">
                <span className="eyebrow">{label}</span>
                <span className="kpi-val">{usd(val, 0)}</span>
                <span className={`muted-sm ${delta?.dir === "up" ? "amt-inc" : delta?.dir === "down" ? "amt-exp" : ""}`}>
                  {delta ? `${delta.text} vs ${fmtShortMonth(nw.months[prevIdx].m)}` : fmtMonth(nw.months[activeIdx].m)}
                </span>
              </div>
            );
          })}
      </div>

      {/* Line Chart */}
      <section className="card section-card">
        <div className="section-head">
          <div>
            <h3>
              {scopeLabel} · {fmtMonth(nw.months[activeIdx].m)}
            </h3>
            {lineDelta && (
              <p className={`muted-sm ${lineDelta.dir === "up" ? "amt-inc" : lineDelta.dir === "down" ? "amt-exp" : ""}`}>
                <strong>
                  {lineDelta.dir === "up" ? "▲ " : lineDelta.dir === "down" ? "▼ " : ""}
                  {lineDelta.text}
                </strong>{" "}
                ({fmtShortMonth(nw.months[wf].m)} → {fmtShortMonth(nw.months[wl].m)})
              </p>
            )}
          </div>
          {scopeKey && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setScopeKey(null)}>
              Clear filter ×
            </button>
          )}
        </div>
        <EChart
          option={lineOption}
          height={230}
          columnCount={indices.length}
          onColumnClick={(k) => {
            const mIdx = indices[k];
            if (mIdx !== undefined) setSelMonthIdx((cur) => (cur === mIdx ? null : mIdx));
          }}
        />
      </section>

      {/* Breakdown (Pie / List) */}
      <section className="card section-card">
        <div className="section-head">
          <div>
            <h3>Allocation · {fmtMonth(nw.months[activeIdx].m)}</h3>
            <p className="muted-sm">Tap any slice or row to chart it alone.</p>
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
                className={level === "group" ? "active" : ""}
                onClick={() => { setLevel("group"); setScopeKey(null); }}
              >
                Group
              </button>
              <button
                type="button"
                className={level === "account" ? "active" : ""}
                onClick={() => { setLevel("account"); setScopeKey(null); }}
              >
                Acct
              </button>
            </div>
          </div>
        </div>

        {view === "pie" ? (
          <div className="pie-layout">
            <div className="pie-col">
              <EChart
                option={pieOption}
                height={200}
                onSliceClick={(idx) => {
                  const s = pieItems[idx];
                  if (s) setScopeKey((cur) => (cur === s.key ? null : s.key));
                }}
              />
              <ul className="legend-list">
                {pieItems.map((s) => (
                  <li key={s.key}>
                    <button
                      type="button"
                      className={scopeKey === s.key ? "active" : ""}
                      onClick={() => setScopeKey((cur) => (cur === s.key ? null : s.key))}
                    >
                      <i className="swatch" style={{ background: s.color }} />
                      <span className="leg-name">{s.label}</span>
                      <span className="leg-amt mono">{shortMoney(s.total)}</span>
                      <span className="leg-pct">{pct(s.total, totalNow).toFixed(0)}%</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="detail-col tbl-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th className="num">Value</th>
                    {periodBaseIdx >= 0 && <th className="num">Change</th>}
                  </tr>
                </thead>
                <tbody>
                  {filteredAccts
                    .filter(inScope)
                    .filter((a) => (a.values[activeIdx] || 0) !== 0 || (periodBaseIdx >= 0 && (a.values[periodBaseIdx] || 0) !== 0))
                    .sort((a, b) => (b.values[activeIdx] || 0) - (a.values[activeIdx] || 0))
                    .map((a) => {
                      const val = a.values[activeIdx] || 0;
                      const asof = a.asof[activeIdx];
                      const carried = a.source !== "ledger" && asof && asof.slice(0, 7) !== nw.months[activeIdx].m;
                      const delta = periodBaseIdx >= 0 ? formatDelta(val, a.values[periodBaseIdx] || 0) : null;
                      return (
                        <tr
                          key={a.id}
                          className={`clickable ${scopeKey === `a:${a.id}` ? "selected-row" : ""}`}
                          onClick={() => setScopeKey((cur) => (cur === `a:${a.id}` ? null : `a:${a.id}`))}
                        >
                          <td>
                            {a.label}
                            {carried && <span className="badge">as of {fmtDay(asof)}</span>}
                          </td>
                          <td className="num mono">{usd(val)}</td>
                          {delta && (
                            <td className={`num mono ${delta.dir === "up" ? "amt-inc" : delta.dir === "down" ? "amt-exp" : ""}`}>
                              {delta.text}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="tbl-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{level === "group" ? "Group / Account" : "Account"}</th>
                  <th className="num">Value</th>
                  <th className="num">Share</th>
                  {periodBaseIdx >= 0 && <th className="num">Change</th>}
                </tr>
              </thead>
              <tbody>
                {level === "group"
                  ? groups.map((g) => {
                      const gv = totalAt(activeIdx, (a) => a.group === g);
                      const gDelta =
                        periodBaseIdx >= 0 ? formatDelta(gv, totalAt(periodBaseIdx, (a) => a.group === g)) : null;
                      const members = filteredAccts
                        .filter((a) => a.group === g && ((a.values[activeIdx] || 0) !== 0 || (periodBaseIdx >= 0 && (a.values[periodBaseIdx] || 0) !== 0)))
                        .sort((a, b) => (b.values[activeIdx] || 0) - (a.values[activeIdx] || 0));
                      return (
                        <>
                          <tr
                            key={`g:${g}`}
                            className={`clickable total-row ${scopeKey === `g:${g}` ? "selected-row" : ""}`}
                            onClick={() => setScopeKey((cur) => (cur === `g:${g}` ? null : `g:${g}`))}
                          >
                            <td><strong>{g}</strong></td>
                            <td className="num mono"><strong>{usd(gv)}</strong></td>
                            <td className="num mono">{pct(gv, totalNow).toFixed(1)}%</td>
                            {gDelta && (
                              <td className={`num mono ${gDelta.dir === "up" ? "amt-inc" : gDelta.dir === "down" ? "amt-exp" : ""}`}>
                                {gDelta.text}
                              </td>
                            )}
                          </tr>
                          {members.map((a) => {
                            const val = a.values[activeIdx] || 0;
                            const d = periodBaseIdx >= 0 ? formatDelta(val, a.values[periodBaseIdx] || 0) : null;
                            return (
                              <tr
                                key={a.id}
                                className={`clickable sub-row ${scopeKey === `a:${a.id}` ? "selected-row" : ""}`}
                                onClick={() => setScopeKey((cur) => (cur === `a:${a.id}` ? null : `a:${a.id}`))}
                              >
                                <td style={{ paddingLeft: 22 }}>{a.label}</td>
                                <td className="num mono">{usd(val)}</td>
                                <td className="num mono">{pct(val, totalNow).toFixed(1)}%</td>
                                {d && (
                                  <td className={`num mono ${d.dir === "up" ? "amt-inc" : d.dir === "down" ? "amt-exp" : ""}`}>
                                    {d.text}
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </>
                      );
                    })
                  : filteredAccts
                      .filter((a) => (a.values[activeIdx] || 0) !== 0)
                      .sort((a, b) => (b.values[activeIdx] || 0) - (a.values[activeIdx] || 0))
                      .map((a) => {
                        const val = a.values[activeIdx] || 0;
                        const d = periodBaseIdx >= 0 ? formatDelta(val, a.values[periodBaseIdx] || 0) : null;
                        return (
                          <tr
                            key={a.id}
                            className={`clickable ${scopeKey === `a:${a.id}` ? "selected-row" : ""}`}
                            onClick={() => setScopeKey((cur) => (cur === `a:${a.id}` ? null : `a:${a.id}`))}
                          >
                            <td>{a.label}</td>
                            <td className="num mono">{usd(val)}</td>
                            <td className="num mono">{pct(val, totalNow).toFixed(1)}%</td>
                            {d && (
                              <td className={`num mono ${d.dir === "up" ? "amt-inc" : d.dir === "down" ? "amt-exp" : ""}`}>
                                {d.text}
                              </td>
                            )}
                          </tr>
                        );
                      })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Monthly History Table */}
      <section className="card section-card">
        <h3>Month-by-Month History</h3>
        <div className="tbl-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Month</th>
                <th className="num">Total</th>
                {groups.map((g) => (
                  <th key={g} className="num">{g}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...indices].reverse().map((mIdx) => (
                <tr
                  key={nw.months[mIdx].m}
                  className={`clickable ${mIdx === activeIdx ? "selected-row" : ""}`}
                  onClick={() => setSelMonthIdx((cur) => (cur === mIdx ? null : mIdx))}
                >
                  <td>{fmtMonth(nw.months[mIdx].m)}</td>
                  <td className="num mono"><strong>{usd(totalAt(mIdx), 0)}</strong></td>
                  {groups.map((g) => (
                    <td key={g} className="num mono">{usd(totalAt(mIdx, (a) => a.group === g), 0)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
