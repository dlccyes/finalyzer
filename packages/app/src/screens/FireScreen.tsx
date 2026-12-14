import { useEffect, useMemo, useRef, useState } from "react";
import type { EChartsCoreOption } from "echarts";
import { RotateCcw, Plus, Trash2 } from "lucide-react";
import {
  ageOn,
  currentInfoFromDb,
  projectFire,
  US_PRE_TAX_401K_LIMIT,
  US_STATE_CODES,
  validateFireInputs,
  type FinDb,
  type FireInputs,
  type FirePhase,
} from "@finalyzer/core";
import { saveSettings } from "../data/db";
import { EChart, cssVar } from "../components/EChart";
import { PickerField, PickerSheet, PillSelector } from "../components/PickerSheet";
import { shortMoney, usd } from "../utils/format";

interface FireScreenProps {
  db: FinDb;
}

const TW_DEFAULTS = {
  currentAge: 28,
  endAge: 60,
  currentNetWorth: 700_000,
  annualReturn: 8,
  inflationRate: 3,
  retirementSpending: 1_000_000,
  withdrawalRate: 4,
  country: "TW" as const,
  state: "",
  preTax401k: 0,
  employerMatch: 0,
  filingStatus: "single" as const,
  yearlyIncome: [
    { startAge: 28, endAge: 35, amount: 2_500_000 },
    { startAge: 36, endAge: 50, amount: 3_500_000 },
  ],
  yearlySpending: [{ startAge: 28, endAge: 60, amount: 1_000_000 }],
  stopAtFire: false,
};

export function FireScreen({ db }: FireScreenProps) {
  const liveInfo = useMemo(() => currentInfoFromDb(db, "USD"), [db]);
  const prof = db.settings.simulatorProfile;

  const buildInitial = (): FireInputs => {
    const curAge = ageOn(prof.birthday);
    const nwVal = Math.round(liveInfo.netWorth?.value ?? 0);
    const spendVal = Math.round(liveInfo.spending?.value ?? 60_000);
    return {
      currentAge: curAge,
      endAge: Math.max(curAge + 1, prof.endAge),
      currentNetWorth: nwVal,
      annualReturn: prof.annualReturn,
      inflationRate: prof.inflationRate,
      retirementSpending: spendVal,
      withdrawalRate: prof.withdrawalRate,
      preTax401k: prof.preTax401k,
      employerMatch: prof.employerMatch,
      country: prof.country,
      state: prof.state,
      filingStatus: prof.filingStatus,
      yearlyIncome: [{ startAge: curAge, endAge: Math.max(curAge + 1, prof.endAge), amount: prof.grossIncome }],
      yearlySpending: [{ startAge: curAge, endAge: Math.max(curAge + 1, prof.endAge), amount: spendVal }],
      stopAtFire: false,
    };
  };

  const [inputs, setInputs] = useState<FireInputs>(buildInitial);
  const userEditedRef = useRef({ nw: false, spend: false });
  const [statePickerOpen, setStatePickerOpen] = useState(false);
  const symbol = inputs.country === "TW" ? "NT$" : "$";

  // Keep Current Net Worth & default spending synced whenever live DB changes (e.g. git pull or new tx/snapshot)
  useEffect(() => {
    if (inputs.country !== "US") return;
    const liveNw = liveInfo.netWorth ? Math.round(liveInfo.netWorth.value) : null;
    const liveSpend = liveInfo.spending ? Math.round(liveInfo.spending.value) : null;
    setInputs((prev) => {
      let next = prev;
      if (liveNw !== null && !userEditedRef.current.nw && prev.currentNetWorth !== liveNw) {
        next = { ...next, currentNetWorth: liveNw };
      }
      if (liveSpend !== null && !userEditedRef.current.spend && prev.retirementSpending !== liveSpend) {
        next = {
          ...next,
          retirementSpending: liveSpend,
          yearlySpending:
            next.yearlySpending.length === 1
              ? [{ ...next.yearlySpending[0], amount: liveSpend }]
              : next.yearlySpending,
        };
      }
      return next;
    });
  }, [liveInfo.netWorth?.value, liveInfo.spending?.value, inputs.country]);

  const { projection, error } = useMemo(() => {
    try {
      validateFireInputs(inputs);
      return { projection: projectFire(inputs), error: null as string | null };
    } catch (e) {
      return { projection: null, error: e instanceof Error ? e.message : "Invalid inputs" };
    }
  }, [inputs]);

  const setNum = (field: keyof FireInputs, raw: string) => {
    if (field === "currentNetWorth") userEditedRef.current.nw = true;
    if (field === "retirementSpending") userEditedRef.current.spend = true;
    setInputs((prev) => ({ ...prev, [field]: raw === "" ? NaN : Number(raw) }));
  };

  const updatePhase = (kind: "yearlyIncome" | "yearlySpending", idx: number, key: keyof FirePhase, val: number) => {
    setInputs((prev) => {
      const copy = prev[kind].map((p, i) => (i === idx ? { ...p, [key]: val } : p));
      return { ...prev, [kind]: copy };
    });
  };

  const saveAsProfile = async () => {
    await saveSettings(
      {
        simulatorProfile: {
          ...prof,
          endAge: inputs.endAge,
          grossIncome: inputs.yearlyIncome[0]?.amount ?? prof.grossIncome,
          annualReturn: inputs.annualReturn,
          inflationRate: inputs.inflationRate,
          withdrawalRate: inputs.withdrawalRate,
          country: inputs.country,
          state: inputs.state,
          preTax401k: inputs.preTax401k,
          employerMatch: inputs.employerMatch,
          filingStatus: inputs.filingStatus,
        },
      },
      { markDirty: true, touchSettings: true },
    );
  };

  const chartOption: EChartsCoreOption | null = useMemo(() => {
    if (!projection) return null;
    const muted = cssVar("--muted") || "#8b949e";
    const ink = cssVar("--ink") || "#eef2f6";
    const surface = cssVar("--surface") || "#181c22";
    const rule = cssVar("--rule") || "#2d333d";
    const grid = cssVar("--grid") || "rgba(128,128,128,0.15)";
    return {
      grid: { left: 8, right: 20, top: 34, bottom: 20, containLabel: true },
      legend: { top: 0, textStyle: { color: muted, fontSize: 11 } },
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: surface,
        borderColor: rule,
        textStyle: { color: ink, fontSize: 12 },
        formatter: (ps: Array<{ axisValue: string; seriesName: string; value: number; marker: string }>) => {
          if (!ps.length) return "";
          const age = Number(ps[0].axisValue);
          return (
            `<b>Age ${age}${age === projection.fireAge ? " · FIRE" : ""}</b>` +
            ps.map((p) => `<div>${p.marker} ${p.seriesName}: ${usd(p.value, 0, symbol)}</div>`).join("")
          );
        },
      },
      xAxis: {
        type: "category",
        data: projection.years,
        boundaryGap: false,
        axisLabel: { color: muted, fontSize: 11 },
      },
      yAxis: {
        type: "value",
        axisLabel: { color: muted, fontSize: 11, formatter: (v: number) => shortMoney(v, symbol) },
        splitLine: { lineStyle: { color: grid } },
      },
      series: [
        {
          name: "Nominal",
          type: "line",
          showSymbol: false,
          lineStyle: { width: 2, color: "#5c7cfa" },
          data: projection.nominalNetWorth.map((v) => Math.round(v)),
        },
        {
          name: "Real (today's money)",
          type: "line",
          showSymbol: false,
          lineStyle: { width: 2.5, color: "#20c997" },
          data: projection.realNetWorth.map((v) => Math.round(v)),
          markLine: {
            silent: true,
            symbol: "none",
            data: [
              { yAxis: 0, lineStyle: { color: muted, type: "dashed" }, label: { show: false } },
              ...(projection.fireAge !== null
                ? [
                    {
                      xAxis: String(projection.fireAge),
                      lineStyle: { color: "#ff6b6b", width: 2 },
                      label: { formatter: `FIRE (${projection.fireAge})`, color: "#ff6b6b" },
                    },
                  ]
                : []),
            ],
          },
        },
      ],
    };
  }, [projection, symbol]);

  return (
    <div className="page-pad">
      <section className="card section-card">
        <div className="section-head">
          <div>
            <h3>FIRE / Net Worth Simulator</h3>
            <p className="muted-sm">
              Synced to USD Net Worth
              {liveInfo.netWorth ? ` (${usd(liveInfo.netWorth.value, 0)} as of ${liveInfo.netWorth.asOf})` : ""} &amp; trailing 365d spending
              {liveInfo.spending ? ` (${usd(liveInfo.spending.value, 0)})` : ""}.
            </p>
          </div>
          <div className="row-actions">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                userEditedRef.current = { nw: false, spend: false };
                setInputs(buildInitial());
              }}
            >
              <RotateCcw size={14} /> Reset
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void saveAsProfile()}>
              Save defaults
            </button>
          </div>
        </div>

        <div className="sim-grid">
          <div className="field-row">
            <label>Country</label>
            <PillSelector
              value={inputs.country}
              onChange={(c) => setInputs(c === "TW" ? { ...TW_DEFAULTS } : buildInitial())}
              options={[
                { value: "US", label: "US (USD)" },
                { value: "TW", label: "Taiwan (TWD)" },
              ]}
            />
          </div>
          {inputs.country === "US" && (
            <PickerField
              label="State"
              valueLabel={inputs.state || "Select state"}
              onClick={() => setStatePickerOpen(true)}
            />
          )}
          <div className="field-row">
            <label>Filing Status</label>
            <PillSelector
              value={inputs.filingStatus}
              onChange={(f) => setInputs((p) => ({ ...p, filingStatus: f }))}
              options={[
                { value: "single", label: "Single" },
                { value: "married", label: "Married" },
              ]}
            />
          </div>
          <div className="field-row">
            <label>Current Age</label>
            <input type="number" value={Number.isNaN(inputs.currentAge) ? "" : inputs.currentAge} onChange={(e) => setNum("currentAge", e.target.value)} />
          </div>
          <div className="field-row">
            <label>End Age</label>
            <input type="number" value={Number.isNaN(inputs.endAge) ? "" : inputs.endAge} onChange={(e) => setNum("endAge", e.target.value)} />
          </div>
          <div className="field-row">
            <label>Current Net Worth ({symbol})</label>
            <input type="number" step="1000" value={Number.isNaN(inputs.currentNetWorth) ? "" : inputs.currentNetWorth} onChange={(e) => setNum("currentNetWorth", e.target.value)} />
          </div>
          <div className="field-row">
            <label>Annual Return (%)</label>
            <input type="number" step="0.5" value={Number.isNaN(inputs.annualReturn) ? "" : inputs.annualReturn} onChange={(e) => setNum("annualReturn", e.target.value)} />
          </div>
          <div className="field-row">
            <label>Inflation (%)</label>
            <input type="number" step="0.5" value={Number.isNaN(inputs.inflationRate) ? "" : inputs.inflationRate} onChange={(e) => setNum("inflationRate", e.target.value)} />
          </div>
          <div className="field-row">
            <label>Retirement Spend/yr ({symbol})</label>
            <input type="number" step="1000" value={Number.isNaN(inputs.retirementSpending) ? "" : inputs.retirementSpending} onChange={(e) => setNum("retirementSpending", e.target.value)} />
          </div>
          <div className="field-row">
            <label>Withdrawal Rate (%)</label>
            <input type="number" step="0.25" value={Number.isNaN(inputs.withdrawalRate) ? "" : inputs.withdrawalRate} onChange={(e) => setNum("withdrawalRate", e.target.value)} />
          </div>
          {inputs.country === "US" && (
            <>
              <div className="field-row">
                <label>Pre-tax 401(k) (max {US_PRE_TAX_401K_LIMIT.toLocaleString()})</label>
                <input type="number" step="500" value={Number.isNaN(inputs.preTax401k) ? "" : inputs.preTax401k} onChange={(e) => setNum("preTax401k", e.target.value)} />
              </div>
              <div className="field-row">
                <label>Employer Match (%)</label>
                <input type="number" step="5" value={Number.isNaN(inputs.employerMatch) ? "" : inputs.employerMatch} onChange={(e) => setNum("employerMatch", e.target.value)} />
              </div>
            </>
          )}
        </div>

        <label className="inline-check" style={{ marginTop: 10 }}>
          <input
            type="checkbox"
            checked={inputs.stopAtFire}
            onChange={(e) => setInputs((p) => ({ ...p, stopAtFire: e.target.checked }))}
          />
          Stop working at FIRE age (income drops to 0, spending switches to retirement spending)
        </label>

        {/* Income & Spending Phases */}
        {(["yearlyIncome", "yearlySpending"] as const).map((kind) => (
          <div key={kind} style={{ marginTop: 14 }}>
            <div className="group-head">
              <strong>{kind === "yearlyIncome" ? "Gross Income Phases" : "Annual Spending Phases"}</strong>
              <button
                type="button"
                className="btn-link"
                onClick={() =>
                  setInputs((prev) => ({
                    ...prev,
                    [kind]: [...prev[kind], { startAge: prev.currentAge, endAge: prev.endAge, amount: 0 }],
                  }))
                }
              >
                <Plus size={13} /> Add phase
              </button>
            </div>
            <div className="phase-rows">
              {inputs[kind].map((p, idx) => (
                <div key={idx} className="phase-row">
                  <input
                    type="number"
                    aria-label="Start age"
                    value={p.startAge}
                    onChange={(e) => updatePhase(kind, idx, "startAge", Number(e.target.value) || 0)}
                  />
                  <span>–</span>
                  <input
                    type="number"
                    aria-label="End age"
                    value={p.endAge}
                    onChange={(e) => updatePhase(kind, idx, "endAge", Number(e.target.value) || 0)}
                  />
                  <input
                    type="number"
                    step="1000"
                    aria-label="Annual amount"
                    value={p.amount}
                    onChange={(e) => updatePhase(kind, idx, "amount", Number(e.target.value) || 0)}
                  />
                  <button
                    type="button"
                    className="icon-btn danger"
                    onClick={() =>
                      setInputs((prev) => ({
                        ...prev,
                        [kind]: prev[kind].filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>

      {error && <div className="alert-error">{error}</div>}

      {projection && chartOption && (
        <>
          {projection.error && <div className="alert-error">{projection.error}</div>}

          <div className="kpi-grid">
            <div className="kpi-tile">
              <span className="eyebrow">FIRE Age</span>
              <span className="kpi-val">{projection.fireAge ?? "—"}</span>
              <span className="muted-sm">
                {projection.fireAge !== null ? `${projection.fireAge - inputs.currentAge} yrs from now` : "Not reached"}
              </span>
            </div>
            <div className="kpi-tile">
              <span className="eyebrow">FIRE Target</span>
              <span className="kpi-val">{usd(projection.requiredSavings, 0, symbol)}</span>
              <span className="muted-sm">{inputs.withdrawalRate}% SWR</span>
            </div>
            <div className="kpi-tile">
              <span className="eyebrow">NW at {projection.years[projection.years.length - 1]}</span>
              <span className="kpi-val">{usd(projection.realNetWorth[projection.realNetWorth.length - 1], 0, symbol)}</span>
              <span className="muted-sm">today&apos;s money</span>
            </div>
            <div className="kpi-tile">
              <span className="eyebrow">Real Return</span>
              <span className="kpi-val">{(projection.realReturnRate * 100).toFixed(1)}%</span>
              <span className="muted-sm">{inputs.annualReturn}% nom / {inputs.inflationRate}% infl</span>
            </div>
          </div>

          <section className="card section-card">
            <h3>Projected Net Worth</h3>
            <EChart option={chartOption} height={240} />
          </section>

          <section className="card section-card">
            <h3>Year-by-Year (Today&apos;s Money)</h3>
            <div className="tbl-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Age</th>
                    <th className="num">Pre-tax</th>
                    <th className="num">After-tax</th>
                    <th className="num">Tax %</th>
                    <th className="num">Spend</th>
                    <th className="num">Savings</th>
                    <th className="num">Return</th>
                    <th className="num">Real NW</th>
                  </tr>
                </thead>
                <tbody>
                  {projection.years.map((age, i) => (
                    <tr key={age} className={age === projection.fireAge ? "selected-row" : ""}>
                      <td>
                        <strong>{age}</strong>
                        {age === projection.fireAge && <span className="badge">FIRE</span>}
                      </td>
                      <td className="num mono">{usd(projection.yearlyPreTaxIncome[i], 0, symbol)}</td>
                      <td className="num mono">{usd(projection.yearlyAfterTaxIncome[i], 0, symbol)}</td>
                      <td className="num mono">{projection.yearlyTaxRates[i].toFixed(1)}%</td>
                      <td className="num mono">{usd(projection.yearlySpending[i], 0, symbol)}</td>
                      <td className={`num mono ${projection.yearlySavings[i] >= 0 ? "amt-inc" : "amt-exp"}`}>
                        {usd(projection.yearlySavings[i], 0, symbol)}
                      </td>
                      <td className="num mono">{usd(projection.yearlyRealInterest[i], 0, symbol)}</td>
                      <td className="num mono"><strong>{usd(projection.realNetWorth[i], 0, symbol)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {statePickerOpen && (
        <PickerSheet
          title="US State"
          value={inputs.state}
          searchable
          layout="grid"
          options={US_STATE_CODES.map((code) => ({ value: code, label: code }))}
          onSelect={(state) => setInputs((p) => ({ ...p, state }))}
          onClose={() => setStatePickerOpen(false)}
        />
      )}
    </div>
  );
}
