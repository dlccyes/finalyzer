import { useMemo, useState } from "react";
import { Plus, Trash2, Edit2, CalendarCheck, X } from "lucide-react";
import {
  computeBalances,
  todayIso,
  type Account,
  type AssetGroupType,
  type CategoryKind,
  type FinDb,
  type TrackedAsset,
  type TrackedAssetKind,
  type Valuation,
} from "@finalyzer/core";
import {
  deleteCategory,
  deleteTrackedAsset,
  deleteValuation,
  upsertAccount,
  upsertAssetGroup,
  upsertCategory,
  upsertCurrency,
  upsertTrackedAsset,
  upsertTransaction,
  upsertValuation,
  upsertValuationsBatch,
} from "../data/db";
import { usd } from "../utils/format";

interface AccountsScreenProps {
  db: FinDb;
}

type SubTab = "accounts" | "snapshots" | "categories";

export function AccountsScreen({ db }: AccountsScreenProps) {
  const [subTab, setSubTab] = useState<SubTab>("accounts");
  const [showHidden, setShowHidden] = useState(false);

  // Account editing modal
  const [editingAccount, setEditingAccount] = useState<Account | "new" | null>(null);
  const [accName, setAccName] = useState("");
  const [accGroupId, setAccGroupId] = useState("");
  const [accCurId, setAccCurId] = useState("");
  const [accStatus, setAccStatus] = useState<"active" | "hidden" | "deleted">("active");
  const [accLinkedId, setAccLinkedId] = useState("");
  const [accOpening, setAccOpening] = useState("0");
  const [accMemo, setAccMemo] = useState("");

  // Quick Balance Adjustment modal
  const [adjustTarget, setAdjustTarget] = useState<{ account: Account; currentBal: number } | null>(null);
  const [targetBalStr, setTargetBalStr] = useState("");

  // Group/Currency quick-add
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupType, setNewGroupType] = useState<AssetGroupType>("bank");
  const [newCurIso, setNewCurIso] = useState("");
  const [newCurRate, setNewCurRate] = useState("1");

  // TrackMyStats state
  const [pfFilter, setPfFilter] = useState<string>("all");
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [editingAsset, setEditingAsset] = useState<TrackedAsset | "new" | null>(null);
  const [taName, setTaName] = useState("");
  const [taPfId, setTaPfId] = useState("");
  const [taKind, setTaKind] = useState<TrackedAssetKind>("brokerage");
  const [taIsCash, setTaIsCash] = useState(false);
  const [taMmAccountId, setTaMmAccountId] = useState("");

  // Valuation form
  const [valDate, setValDate] = useState(() => todayIso());
  const [valQty, setValQty] = useState("");
  const [valDebt, setValDebt] = useState("0");
  const [valNote, setValNote] = useState("");
  const [editingValId, setEditingValId] = useState<string | null>(null);

  // Quick Month-End Snapshot Batch modal
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchDate, setBatchDate] = useState(() => todayIso());
  const [batchValues, setBatchValues] = useState<Record<string, { qty: string; debt: string }>>({});

  // Categories state
  const [catKind, setCatKind] = useState<CategoryKind>("expense");
  const [newCatName, setNewCatName] = useState("");
  const [newCatParentId, setNewCatParentId] = useState("");

  const balances = useMemo(() => computeBalances(db, showHidden), [db, showHidden]);
  const liveGroups = useMemo(
    () => db.assetGroups.filter((g) => !g.deletedAt).sort((a, b) => a.order - b.order),
    [db.assetGroups],
  );
  const liveCurrencies = useMemo(
    () => db.currencies.filter((c) => !c.deletedAt).sort((a, b) => a.order - b.order),
    [db.currencies],
  );
  const liveAccounts = useMemo(
    () => db.accounts.filter((a) => !a.deletedAt && a.status !== "deleted").sort((a, b) => a.order - b.order),
    [db.accounts],
  );
  const livePortfolios = useMemo(
    () => db.portfolios.filter((p) => !p.deletedAt).sort((a, b) => a.order - b.order),
    [db.portfolios],
  );
  const liveAssets = useMemo(
    () => db.trackedAssets.filter((a) => !a.deletedAt).sort((a, b) => a.order - b.order),
    [db.trackedAssets],
  );
  const liveVals = useMemo(() => db.valuations.filter((v) => !v.deletedAt), [db.valuations]);

  const groupedBalances = useMemo(() => {
    const map = new Map<string, { groupName: string; items: typeof balances.items; totalMain: number }>();
    for (const item of balances.items) {
      const gId = item.group?.id ?? "other";
      const gName = item.group?.name ?? "Other";
      let entry = map.get(gId);
      if (!entry) {
        entry = { groupName: gName, items: [], totalMain: 0 };
        map.set(gId, entry);
      }
      entry.items.push(item);
      if (!item.isDebitRolled) entry.totalMain += item.balanceMain;
    }
    return [...map.values()];
  }, [balances]);

  const openAccountEditor = (acc: Account | "new") => {
    if (acc === "new") {
      setEditingAccount("new");
      setAccName("");
      setAccGroupId(liveGroups[0]?.id ?? "");
      setAccCurId(liveCurrencies[0]?.id ?? "");
      setAccStatus("active");
      setAccLinkedId("");
      setAccOpening("0");
      setAccMemo("");
    } else {
      setEditingAccount(acc);
      setAccName(acc.name);
      setAccGroupId(acc.groupId);
      setAccCurId(acc.currencyId);
      setAccStatus(acc.status);
      setAccLinkedId(acc.linkedAccountId ?? "");
      setAccOpening(String(acc.openingBalance || 0));
      setAccMemo(acc.memo ?? "");
    }
  };

  const saveAccount = async () => {
    if (!accName.trim() || !accGroupId || !accCurId) return;
    await upsertAccount({
      id: editingAccount === "new" ? undefined : editingAccount?.id,
      name: accName.trim(),
      groupId: accGroupId,
      currencyId: accCurId,
      status: accStatus,
      linkedAccountId: accLinkedId || null,
      openingBalance: Number(accOpening) || 0,
      memo: accMemo.trim(),
      order: editingAccount === "new" ? db.accounts.length : (editingAccount?.order ?? 0),
    });
    setEditingAccount(null);
  };

  const applyBalanceAdjust = async () => {
    if (!adjustTarget) return;
    const desired = Number(targetBalStr);
    if (!Number.isFinite(desired)) return;
    const diff = Math.round((desired - adjustTarget.currentBal) * 100) / 100;
    if (diff === 0) {
      setAdjustTarget(null);
      return;
    }
    const cur = liveCurrencies.find((c) => c.id === adjustTarget.account.currencyId);
    const rate = cur?.rateToMain ?? 1;
    await upsertTransaction({
      date: todayIso(),
      timestamp: Date.now(),
      type: diff > 0 ? "adjust_in" : "adjust_out",
      amount: Math.abs(diff),
      amountMain: Math.round(Math.abs(diff) * rate * 100) / 100,
      currencyIso: cur?.iso ?? "USD",
      accountId: adjustTarget.account.id,
      toAccountId: null,
      categoryId: null,
      note: "Difference",
      memo: `Adjusted to ${desired}`,
    });
    setAdjustTarget(null);
  };

  const openAssetEditor = (asset: TrackedAsset | "new") => {
    if (asset === "new") {
      setEditingAsset("new");
      setTaName("");
      setTaPfId(livePortfolios[0]?.id ?? "pf_me");
      setTaKind("brokerage");
      setTaIsCash(false);
      setTaMmAccountId("");
    } else {
      setEditingAsset(asset);
      setTaName(asset.name);
      setTaPfId(asset.portfolioId);
      setTaKind(asset.kind);
      setTaIsCash(asset.isCash);
      setTaMmAccountId(asset.mmAccountId ?? "");
    }
  };

  const saveTrackedAsset = async () => {
    if (!taName.trim() || !taPfId) return;
    await upsertTrackedAsset({
      id: editingAsset === "new" ? undefined : editingAsset?.id,
      portfolioId: taPfId,
      name: taName.trim(),
      kind: taKind,
      isCash: taIsCash || taKind === "cash",
      mmAccountId: taMmAccountId || null,
      order: editingAsset === "new" ? liveAssets.length : (editingAsset?.order ?? 0),
    });
    setEditingAsset(null);
  };

  const openBatchModal = () => {
    const init: Record<string, { qty: string; debt: string }> = {};
    for (const a of liveAssets) {
      const latest = liveVals
        .filter((v) => v.assetId === a.id)
        .sort((x, y) => (x.date > y.date ? -1 : 1))[0];
      init[a.id] = {
        qty: latest ? String(latest.quantity) : "",
        debt: latest ? String(latest.debt || 0) : "0",
      };
    }
    setBatchValues(init);
    setBatchDate(todayIso());
    setBatchOpen(true);
  };

  const saveBatchSnapshots = async () => {
    const entries: Array<{ assetId: string; date: string; quantity: number; debt: number }> = [];
    for (const a of liveAssets) {
      const row = batchValues[a.id];
      if (!row || row.qty.trim() === "") continue;
      const qty = Number(row.qty);
      const debt = Number(row.debt) || 0;
      if (!Number.isFinite(qty)) continue;
      entries.push({ assetId: a.id, date: batchDate, quantity: qty, debt });
    }
    if (entries.length > 0) {
      await upsertValuationsBatch(entries);
    }
    setBatchOpen(false);
  };

  const filteredAssets = useMemo(() => {
    if (pfFilter === "all") return liveAssets;
    return liveAssets.filter((a) => a.portfolioId === pfFilter);
  }, [liveAssets, pfFilter]);

  const selectedAsset = liveAssets.find((a) => a.id === selectedAssetId) ?? null;
  const selectedAssetVals = useMemo(() => {
    if (!selectedAsset) return [];
    return liveVals
      .filter((v) => v.assetId === selectedAsset.id)
      .sort((a, b) => (a.date > b.date ? -1 : 1));
  }, [selectedAsset, liveVals]);

  const saveValuation = async () => {
    if (!selectedAsset || !valDate || valQty.trim() === "") return;
    const qty = Number(valQty);
    const debt = Number(valDebt) || 0;
    if (!Number.isFinite(qty)) return;
    await upsertValuation({
      id: editingValId ?? undefined,
      assetId: selectedAsset.id,
      date: valDate,
      quantity: qty,
      debt,
      note: valNote.trim() || undefined,
    });
    setEditingValId(null);
    setValQty("");
    setValDebt("0");
    setValNote("");
  };

  const liveCats = useMemo(
    () => db.categories.filter((c) => !c.deletedAt && c.type === catKind).sort((a, b) => a.order - b.order),
    [db.categories, catKind],
  );
  const parentCats = useMemo(() => liveCats.filter((c) => !c.parentId), [liveCats]);

  return (
    <div className="page-pad">
      <div className="seg-tabs full-width">
        <button type="button" className={subTab === "accounts" ? "active" : ""} onClick={() => setSubTab("accounts")}>
          Accounts
        </button>
        <button type="button" className={subTab === "snapshots" ? "active" : ""} onClick={() => setSubTab("snapshots")}>
          Snapshots (TMS)
        </button>
        <button type="button" className={subTab === "categories" ? "active" : ""} onClick={() => setSubTab("categories")}>
          Categories
        </button>
      </div>

      {subTab === "accounts" && (
        <>
          <div className="summary-strip">
            <div className="strip-cell">
              <span className="eyebrow">Assets</span>
              <span className="val amt-inc">{usd(balances.totalAssetsMain, 0)}</span>
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Liabilities</span>
              <span className="val amt-exp">{usd(balances.totalLiabilitiesMain, 0)}</span>
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Total</span>
              <span className="val">{usd(balances.netMain, 0)}</span>
            </div>
          </div>

          <div className="action-bar">
            <label className="inline-check">
              <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} />
              Show hidden
            </label>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => openAccountEditor("new")}>
              <Plus size={15} /> Add Account
            </button>
          </div>

          {groupedBalances.map((grp) => (
            <div key={grp.groupName} className="card group-card">
              <div className="group-head">
                <strong>{grp.groupName}</strong>
                <span>{usd(grp.totalMain)}</span>
              </div>
              <div className="acc-list">
                {grp.items.map((item) => (
                  <div key={item.account.id} className="acc-row">
                    <div className="acc-info">
                      <div className="acc-name">
                        {item.account.name}
                        {item.account.status !== "active" && (
                          <span className="badge">{item.account.status}</span>
                        )}
                      </div>
                      <div className="muted-sm">
                        {item.isDebitRolled
                          ? `Debit → ${item.linkedAccountName ?? "?"}`
                          : item.lastTxDate
                            ? `Last tx ${item.lastTxDate}`
                            : "No transactions yet"}
                      </div>
                    </div>
                    <div className="acc-right">
                      <div className={`acc-bal ${item.balanceMain < 0 ? "amt-exp" : ""}`}>
                        {usd(item.balanceMain)}
                      </div>
                      {item.currency && item.currency.iso !== db.settings.mainCurrencyIso && (
                        <div className="muted-sm">
                          {item.balance.toLocaleString("en-US")} {item.currency.iso}
                        </div>
                      )}
                      <div className="row-actions">
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => {
                            setAdjustTarget({ account: item.account, currentBal: item.balance });
                            setTargetBalStr(String(item.balance));
                          }}
                        >
                          Adjust
                        </button>
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => openAccountEditor(item.account)}
                        >
                          Edit
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}

          <div className="card">
            <h4 className="section-mini-title">Add Asset Group</h4>
            <div className="inline-form">
              <input
                type="text"
                placeholder="Group name (e.g. Brokerage)"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
              />
              <select value={newGroupType} onChange={(e) => setNewGroupType(e.target.value as AssetGroupType)}>
                <option value="cash">Cash</option>
                <option value="bank">Bank</option>
                <option value="credit">Credit Card</option>
                <option value="debit">Debit Card</option>
                <option value="investment">Investment</option>
                <option value="loan">Loan</option>
                <option value="other">Other</option>
              </select>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  if (!newGroupName.trim()) return;
                  await upsertAssetGroup({
                    name: newGroupName.trim(),
                    type: newGroupType,
                    order: liveGroups.length,
                  });
                  setNewGroupName("");
                }}
              >
                Add
              </button>
            </div>
          </div>

          <div className="card">
            <h4 className="section-mini-title">Currencies & Exchange Rates (to {db.settings.mainCurrencyIso})</h4>
            <div className="cur-list">
              {liveCurrencies.map((c) => (
                <div key={c.id} className="cur-row">
                  <strong>{c.iso}</strong>
                  <span className="muted-sm">{c.name}</span>
                  <input
                    type="number"
                    step="0.0001"
                    disabled={c.isMain}
                    defaultValue={c.rateToMain}
                    onBlur={(e) => {
                      const r = Number(e.target.value);
                      if (Number.isFinite(r) && r > 0 && r !== c.rateToMain) {
                        void upsertCurrency({ ...c, rateToMain: r });
                      }
                    }}
                  />
                </div>
              ))}
            </div>
            <div className="inline-form" style={{ marginTop: 10 }}>
              <input
                type="text"
                placeholder="ISO (e.g. GBP)"
                value={newCurIso}
                onChange={(e) => setNewCurIso(e.target.value.toUpperCase())}
                style={{ maxWidth: 110 }}
              />
              <input
                type="number"
                step="0.0001"
                placeholder="Rate to USD"
                value={newCurRate}
                onChange={(e) => setNewCurRate(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const iso = newCurIso.trim().toUpperCase();
                  const rate = Number(newCurRate);
                  if (!iso || !Number.isFinite(rate) || rate <= 0) return;
                  await upsertCurrency({
                    iso,
                    name: iso,
                    symbol: iso,
                    rateToMain: rate,
                    isMain: false,
                    order: liveCurrencies.length,
                  });
                  setNewCurIso("");
                }}
              >
                Add
              </button>
            </div>
          </div>
        </>
      )}

      {subTab === "snapshots" && (
        <>
          <div className="action-bar wrap">
            <select
              className="compact-select"
              value={pfFilter}
              onChange={(e) => setPfFilter(e.target.value)}
            >
              <option value="all">All portfolios</option>
              {livePortfolios.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.ownership}%)
                </option>
              ))}
            </select>
            <div className="row-actions">
              <button type="button" className="btn btn-sm" onClick={openBatchModal} disabled={liveAssets.length === 0}>
                <CalendarCheck size={15} /> Month-End Update
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => openAssetEditor("new")}>
                <Plus size={15} /> Add Asset
              </button>
            </div>
          </div>

          {filteredAssets.length === 0 ? (
            <div className="card empty-card">
              <p>No TrackMyStats accounts yet.</p>
              <p className="muted-sm">
                Add tracked brokerage/retirement/cash accounts here or import your <code>trackmystack-backup-*.json</code> in Settings.
              </p>
            </div>
          ) : (
            <div className="card">
              <div className="acc-list">
                {filteredAssets.map((asset) => {
                  const pf = livePortfolios.find((p) => p.id === asset.portfolioId);
                  const vals = liveVals
                    .filter((v) => v.assetId === asset.id)
                    .sort((a, b) => (a.date > b.date ? -1 : 1));
                  const latest = vals[0];
                  const prev = vals[1];
                  const netVal = latest ? latest.quantity - (latest.debt || 0) : 0;
                  const prevVal = prev ? prev.quantity - (prev.debt || 0) : null;
                  const diff = prevVal !== null ? netVal - prevVal : null;
                  const linkedMm = asset.mmAccountId
                    ? liveAccounts.find((a) => a.id === asset.mmAccountId)?.name
                    : null;

                  return (
                    <div
                      key={asset.id}
                      className={`acc-row clickable ${selectedAssetId === asset.id ? "selected-row" : ""}`}
                      onClick={() => setSelectedAssetId(selectedAssetId === asset.id ? null : asset.id)}
                    >
                      <div className="acc-info">
                        <div className="acc-name">
                          {asset.name}
                          <span className="badge">{pf?.name ?? "me"}</span>
                          <span className="badge">{asset.kind}</span>
                        </div>
                        <div className="muted-sm">
                          {latest ? `As of ${latest.date} · ${vals.length} snapshots` : "No snapshots"}
                          {linkedMm ? ` · replaces ${linkedMm}` : ""}
                          {asset.isCash ? " · NW only (cash)" : ""}
                        </div>
                      </div>
                      <div className="acc-right">
                        <div className="acc-bal">{usd(netVal)}</div>
                        {diff !== null && (
                          <div className={`muted-sm ${diff >= 0 ? "amt-inc" : "amt-exp"}`}>
                            {diff >= 0 ? "+" : "−"}
                            {usd(Math.abs(diff), 0)}
                          </div>
                        )}
                        <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                          <button type="button" className="btn-link" onClick={() => openAssetEditor(asset)}>
                            <Edit2 size={13} /> Edit
                          </button>
                          <button
                            type="button"
                            className="btn-link danger"
                            onClick={async () => {
                              if (!confirm(`Delete tracked asset "${asset.name}"?`)) return;
                              await deleteTrackedAsset(asset.id);
                              if (selectedAssetId === asset.id) setSelectedAssetId(null);
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {selectedAsset && (
            <div className="card">
              <div className="group-head">
                <strong>Valuations · {selectedAsset.name}</strong>
                <button type="button" className="icon-btn" onClick={() => setSelectedAssetId(null)}>
                  <X size={16} />
                </button>
              </div>
              <div className="val-form">
                <input type="date" value={valDate} onChange={(e) => setValDate(e.target.value)} />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Holdings ($)"
                  value={valQty}
                  onChange={(e) => setValQty(e.target.value)}
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Margin debt"
                  value={valDebt}
                  onChange={(e) => setValDebt(e.target.value)}
                />
                <button type="button" className="btn btn-sm btn-primary" onClick={saveValuation}>
                  {editingValId ? "Update" : "Add Snapshot"}
                </button>
              </div>
              <div className="tbl-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th className="num">Holdings</th>
                      <th className="num">Debt</th>
                      <th className="num">Net</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {selectedAssetVals.map((v: Valuation) => (
                      <tr key={v.id}>
                        <td>{v.date}</td>
                        <td className="num">{usd(v.quantity)}</td>
                        <td className="num">{v.debt ? usd(v.debt) : "—"}</td>
                        <td className="num">
                          <strong>{usd(v.quantity - (v.debt || 0))}</strong>
                        </td>
                        <td className="num">
                          <button
                            type="button"
                            className="btn-link"
                            onClick={() => {
                              setEditingValId(v.id);
                              setValDate(v.date);
                              setValQty(String(v.quantity));
                              setValDebt(String(v.debt || 0));
                              setValNote(v.note ?? "");
                            }}
                          >
                            Edit
                          </button>{" "}
                          <button
                            type="button"
                            className="btn-link danger"
                            onClick={() => {
                              if (confirm(`Delete snapshot on ${v.date}?`)) void deleteValuation(v.id);
                            }}
                          >
                            Del
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {subTab === "categories" && (
        <div className="card">
          <div className="seg-tabs" style={{ marginBottom: 12 }}>
            <button type="button" className={catKind === "expense" ? "active" : ""} onClick={() => setCatKind("expense")}>
              Expense Categories
            </button>
            <button type="button" className={catKind === "income" ? "active" : ""} onClick={() => setCatKind("income")}>
              Income Categories
            </button>
          </div>

          <div className="inline-form" style={{ marginBottom: 14 }}>
            <input
              type="text"
              placeholder="New category or subcategory name"
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
            />
            <select value={newCatParentId} onChange={(e) => setNewCatParentId(e.target.value)}>
              <option value="">Top-level</option>
              {parentCats.map((p) => (
                <option key={p.id} value={p.id}>
                  Under: {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={async () => {
                if (!newCatName.trim()) return;
                await upsertCategory({
                  type: catKind,
                  parentId: newCatParentId || null,
                  name: newCatName.trim(),
                  order: liveCats.length,
                });
                setNewCatName("");
              }}
            >
              Add
            </button>
          </div>

          <div className="cat-tree">
            {parentCats.map((p) => {
              const subs = liveCats.filter((c) => c.parentId === p.id);
              return (
                <div key={p.id} className="cat-node">
                  <div className="cat-node-row">
                    <strong>{p.name}</strong>
                    <button
                      type="button"
                      className="btn-link danger"
                      onClick={() => {
                        if (confirm(`Delete "${p.name}" and its subcategories?`)) void deleteCategory(p.id);
                      }}
                    >
                      Delete
                    </button>
                  </div>
                  {subs.length > 0 && (
                    <div className="cat-subs">
                      {subs.map((s) => (
                        <div key={s.id} className="cat-sub-chip">
                          <span>{s.name}</span>
                          <button
                            type="button"
                            onClick={() => {
                              if (confirm(`Delete subcategory "${s.name}"?`)) void deleteCategory(s.id);
                            }}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Account Editor Modal */}
      {editingAccount && (
        <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setEditingAccount(null); }}>
          <div className="modal-sheet">
            <div className="modal-header">
              <h3>{editingAccount === "new" ? "Add Account" : "Edit Account"}</h3>
              <button type="button" className="icon-btn" onClick={() => setEditingAccount(null)}>
                <X size={20} />
              </button>
            </div>
            <div className="modal-body">
              <div className="field-row">
                <label>Account Name</label>
                <input type="text" value={accName} onChange={(e) => setAccName(e.target.value)} />
              </div>
              <div className="field-grid-2">
                <div className="field-row">
                  <label>Group</label>
                  <select value={accGroupId} onChange={(e) => setAccGroupId(e.target.value)}>
                    {liveGroups.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </div>
                <div className="field-row">
                  <label>Currency</label>
                  <select value={accCurId} onChange={(e) => setAccCurId(e.target.value)}>
                    {liveCurrencies.map((c) => (
                      <option key={c.id} value={c.id}>{c.iso}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="field-grid-2">
                <div className="field-row">
                  <label>Opening Balance</label>
                  <input type="number" step="0.01" value={accOpening} onChange={(e) => setAccOpening(e.target.value)} />
                </div>
                <div className="field-row">
                  <label>Status</label>
                  <select value={accStatus} onChange={(e) => setAccStatus(e.target.value as "active" | "hidden" | "deleted")}>
                    <option value="active">Active</option>
                    <option value="hidden">Hidden</option>
                    <option value="deleted">Deleted</option>
                  </select>
                </div>
              </div>
              <div className="field-row">
                <label>Linked Bank Account (for debit/credit cards)</label>
                <select value={accLinkedId} onChange={(e) => setAccLinkedId(e.target.value)}>
                  <option value="">None</option>
                  {liveAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </div>
              <div className="field-row">
                <label>Memo</label>
                <input type="text" value={accMemo} onChange={(e) => setAccMemo(e.target.value)} />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setEditingAccount(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={saveAccount}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Balance Adjustment Modal */}
      {adjustTarget && (
        <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setAdjustTarget(null); }}>
          <div className="modal-sheet small">
            <div className="modal-header">
              <h3>Adjust Balance · {adjustTarget.account.name}</h3>
              <button type="button" className="icon-btn" onClick={() => setAdjustTarget(null)}><X size={20} /></button>
            </div>
            <div className="modal-body">
              <p className="muted-sm">Current balance: {adjustTarget.currentBal.toFixed(2)}</p>
              <div className="field-row">
                <label>New Actual Balance</label>
                <input
                  type="number"
                  step="0.01"
                  value={targetBalStr}
                  onChange={(e) => setTargetBalStr(e.target.value)}
                  autoFocus
                />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setAdjustTarget(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={applyBalanceAdjust}>Record Difference</button>
            </div>
          </div>
        </div>
      )}

      {/* Tracked Asset Editor Modal */}
      {editingAsset && (
        <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setEditingAsset(null); }}>
          <div className="modal-sheet">
            <div className="modal-header">
              <h3>{editingAsset === "new" ? "Add Tracked Asset" : "Edit Tracked Asset"}</h3>
              <button type="button" className="icon-btn" onClick={() => setEditingAsset(null)}><X size={20} /></button>
            </div>
            <div className="modal-body">
              <div className="field-row">
                <label>Asset Name</label>
                <input type="text" placeholder="e.g. Robinhood Individual" value={taName} onChange={(e) => setTaName(e.target.value)} />
              </div>
              <div className="field-grid-2">
                <div className="field-row">
                  <label>Portfolio</label>
                  <select value={taPfId} onChange={(e) => setTaPfId(e.target.value)}>
                    {livePortfolios.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} ({p.ownership}%)</option>
                    ))}
                  </select>
                </div>
                <div className="field-row">
                  <label>Kind</label>
                  <select value={taKind} onChange={(e) => setTaKind(e.target.value as TrackedAssetKind)}>
                    <option value="brokerage">Brokerage</option>
                    <option value="retirement">Retirement (401k/IRA/HSA)</option>
                    <option value="stock">Employer Stock</option>
                    <option value="crypto">Crypto</option>
                    <option value="cash">Cash / HYSA</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>
              <div className="field-row">
                <label>Replaces Money Manager Brokerage Account (optional)</label>
                <select value={taMmAccountId} onChange={(e) => setTaMmAccountId(e.target.value)}>
                  <option value="">None</option>
                  {liveAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
                <span className="muted-sm">
                  When linked, transfers into this account count as investment deposits and snapshot change minus transfers counts as investment gain.
                </span>
              </div>
              <label className="inline-check">
                <input type="checkbox" checked={taIsCash || taKind === "cash"} onChange={(e) => setTaIsCash(e.target.checked)} />
                Cash account (include in Net Worth only; Money Manager already tracks its income/spending)
              </label>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setEditingAsset(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={saveTrackedAsset}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Month-End Update Modal */}
      {batchOpen && (
        <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setBatchOpen(false); }}>
          <div className="modal-sheet tall">
            <div className="modal-header">
              <h3>Month-End Snapshot Update</h3>
              <button type="button" className="icon-btn" onClick={() => setBatchOpen(false)}><X size={20} /></button>
            </div>
            <div className="modal-body">
              <div className="field-row">
                <label>Snapshot Date</label>
                <input type="date" value={batchDate} onChange={(e) => setBatchDate(e.target.value)} />
              </div>
              <div className="batch-list">
                {liveAssets.map((a) => {
                  const pf = livePortfolios.find((p) => p.id === a.portfolioId);
                  const row = batchValues[a.id] ?? { qty: "", debt: "0" };
                  return (
                    <div key={a.id} className="batch-row">
                      <div className="batch-label">
                        <strong>{a.name}</strong>
                        <span className="muted-sm">{pf?.name}</span>
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Holdings"
                        value={row.qty}
                        onChange={(e) =>
                          setBatchValues((prev) => ({
                            ...prev,
                            [a.id]: { ...row, qty: e.target.value },
                          }))
                        }
                      />
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Debt"
                        value={row.debt}
                        onChange={(e) =>
                          setBatchValues((prev) => ({
                            ...prev,
                            [a.id]: { ...row, debt: e.target.value },
                          }))
                        }
                      />
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setBatchOpen(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={saveBatchSnapshots}>Save All Snapshots</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
