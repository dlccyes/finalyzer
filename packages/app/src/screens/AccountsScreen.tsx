import { useMemo, useState } from "react";
import { Plus, Trash2, Edit2, CalendarCheck, X, Layers, Users, ChevronDown, ChevronRight, GripVertical, ArrowUpDown, Check, SlidersHorizontal } from "lucide-react";
import {
  computeAccountRunningBalances,
  computeBalances,
  resolveAccountOwner,
  resolveOwners,
  todayIso,
  type Account,
  type FinDb,
  type TrackedAsset,
  type TrackedAssetKind,
  type Transaction,
} from "@finalyzer/core";
import {
  deleteAccount,
  deleteCurrency,
  deleteTrackedAsset,
  reorderAccounts,
  reorderAssetGroups,
  reorderTrackedAssets,
  upsertAccount,
  upsertCurrency,
  upsertTrackedAsset,
  upsertTransaction,
  upsertValuationsBatch,
} from "../data/db";
import { usd } from "../utils/format";
import { PickerField, PickerSheet, PillSelector } from "../components/PickerSheet";
import { AccountPickerSheet, ASSET_GROUP_TYPES, groupTypeIcon } from "../components/AccountPickerSheet";
import { AccountGroupManagerSheet } from "../components/AccountGroupManagerSheet";
import { OwnerManagerSheet } from "../components/OwnerManagerSheet";
import { BrokerageDetailSheet } from "../components/BrokerageDetailSheet";
import { CategoryManagerPanel } from "../components/CategoryManagerSheet";
import { TransactionSheet } from "../components/TransactionSheet";
import { useBackHandler } from "../utils/backStack";
import { useDragReorder } from "../utils/useDragReorder";

interface AccountsScreenProps {
  db: FinDb;
}

type SubTab = "accounts" | "snapshots" | "categories";

const ASSET_KIND_OPTIONS: Array<{ value: TrackedAssetKind; label: string }> = [
  { value: "brokerage", label: "Brokerage" },
  { value: "retirement", label: "Retirement" },
  { value: "stock", label: "Stock" },
  { value: "crypto", label: "Crypto" },
  { value: "other", label: "Other" },
];

export function AccountsScreen({ db }: AccountsScreenProps) {
  const [subTab, setSubTab] = useState<SubTab>("accounts");
  const [showHidden, setShowHidden] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [reorderAccountsMode, setReorderAccountsMode] = useState(false);
  const [reorderSnapshotsMode, setReorderSnapshotsMode] = useState(false);
  const dnd = useDragReorder();

  const toggleGroupCollapse = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  // Managers & Drill-downs
  const [manageGroupsOpen, setManageGroupsOpen] = useState(false);
  const [manageOwnersOpen, setManageOwnersOpen] = useState(false);
  const [accOwnerFilter, setAccOwnerFilter] = useState<string>("all");
  const [inspectAccountId, setInspectAccountId] = useState<string | null>(null);
  const [inspectTxLimit, setInspectTxLimit] = useState(120);
  const [editingTx, setEditingTx] = useState<Transaction | "new" | null>(null);

  // Account editing modal
  const [editingAccount, setEditingAccount] = useState<Account | "new" | null>(null);
  const [accName, setAccName] = useState("");
  const [accGroupId, setAccGroupId] = useState("");
  const [accCurId, setAccCurId] = useState("");
  const [accOwnerId, setAccOwnerId] = useState("");
  const [accStatus, setAccStatus] = useState<"active" | "hidden" | "deleted">("active");
  const [accLinkedId, setAccLinkedId] = useState("");
  const [accCreditCardId, setAccCreditCardId] = useState("");
  const [accStartDate, setAccStartDate] = useState("");
  const [accOpening, setAccOpening] = useState("0");
  const [accMemo, setAccMemo] = useState("");
  const [accPicker, setAccPicker] = useState<"group" | "currency" | "linked" | "creditCard" | null>(null);

  // Quick Balance Adjustment modal
  const [adjustTarget, setAdjustTarget] = useState<{ account: Account; currentBal: number } | null>(null);
  const [targetBalStr, setTargetBalStr] = useState("");

  // Currency quick-add
  const [newCurIso, setNewCurIso] = useState("");
  const [newCurRate, setNewCurRate] = useState("1");

  // Brokerage Snapshots (Portfolio + Accounts)
  const [pfFilter, setPfFilter] = useState<string>("all");
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [editingAsset, setEditingAsset] = useState<TrackedAsset | "new" | null>(null);
  const [taName, setTaName] = useState("");
  const [taPfId, setTaPfId] = useState("");
  const [taKind, setTaKind] = useState<TrackedAssetKind>("brokerage");
  const [taMmAccountId, setTaMmAccountId] = useState("");
  const [taMmPickerOpen, setTaMmPickerOpen] = useState(false);

  // Quick Month-End Snapshot Batch modal
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchDate, setBatchDate] = useState(() => todayIso());
  const [batchValues, setBatchValues] = useState<Record<string, { qty: string; debt: string }>>({});

  useBackHandler(() => setReorderAccountsMode(false), reorderAccountsMode);
  useBackHandler(() => setReorderSnapshotsMode(false), reorderSnapshotsMode);
  useBackHandler(() => setInspectAccountId(null), Boolean(inspectAccountId));
  useBackHandler(() => setEditingAccount(null), Boolean(editingAccount));
  useBackHandler(() => setAdjustTarget(null), Boolean(adjustTarget));
  useBackHandler(() => setManageOwnersOpen(false), manageOwnersOpen);
  useBackHandler(() => setEditingAsset(null), Boolean(editingAsset));
  useBackHandler(() => setBatchOpen(false), batchOpen);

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
  const liveCreditCards = useMemo(
    () => (db.creditCards ?? []).filter((c) => !c.deletedAt).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name)),
    [db.creditCards],
  );
  const liveOwners = useMemo(() => resolveOwners(db), [db]);
  const primaryOwner = liveOwners[0];
  const liveAssets = useMemo(
    () =>
      db.trackedAssets
        .filter((a) => !a.deletedAt && !a.isCash && a.kind !== "cash")
        .sort((a, b) => a.order - b.order),
    [db.trackedAssets],
  );
  const liveVals = useMemo(() => db.valuations.filter((v) => !v.deletedAt), [db.valuations]);
  const catById = useMemo(() => new Map(db.categories.map((c) => [c.id, c])), [db.categories]);

  const groupedBalances = useMemo(() => {
    const map = new Map<
      string,
      { groupId: string; groupName: string; groupType: (typeof liveGroups)[number]["type"] | undefined; items: typeof balances.items; totalMain: number }
    >();
    // Show all active groups even if empty so newly created account types are immediately visible
    for (const g of liveGroups) {
      map.set(g.id, { groupId: g.id, groupName: g.name, groupType: g.type, items: [], totalMain: 0 });
    }
    for (const item of balances.items) {
      if (accOwnerFilter !== "all" && resolveAccountOwner(item.account, liveOwners).id !== accOwnerFilter) {
        continue;
      }
      const gId = item.group?.id ?? "other";
      let entry = map.get(gId);
      if (!entry) {
        entry = {
          groupId: gId,
          groupName: item.group?.name ?? "Other",
          groupType: item.group?.type,
          items: [],
          totalMain: 0,
        };
        map.set(gId, entry);
      }
      entry.items.push(item);
      if (!item.isDebitRolled) entry.totalMain += item.balanceMain;
    }
    return [...map.values()].filter((g) => accOwnerFilter === "all" || g.items.length > 0);
  }, [balances, liveGroups, accOwnerFilter, liveOwners]);

  const accountTotals = useMemo(() => {
    if (accOwnerFilter === "all") {
      return {
        assets: balances.totalAssetsMain,
        liabilities: balances.totalLiabilitiesMain,
        net: balances.netMain,
      };
    }
    let assets = 0;
    let liabilities = 0;
    for (const grp of groupedBalances) {
      for (const item of grp.items) {
        if (item.isDebitRolled) continue;
        if (item.balanceMain >= 0) assets += item.balanceMain;
        else liabilities += Math.abs(item.balanceMain);
      }
    }
    return { assets, liabilities, net: assets - liabilities };
  }, [accOwnerFilter, balances, groupedBalances]);

  const openAccountEditor = (acc: Account | "new", prefillGroupId?: string) => {
    if (acc === "new") {
      setEditingAccount("new");
      setAccName("");
      setAccGroupId(prefillGroupId ?? liveGroups[0]?.id ?? "");
      setAccCurId(liveCurrencies[0]?.id ?? "");
      setAccOwnerId(accOwnerFilter !== "all" ? accOwnerFilter : primaryOwner.id);
      setAccStatus("active");
      setAccLinkedId("");
      setAccCreditCardId("");
      setAccStartDate("");
      setAccOpening("0");
      setAccMemo("");
    } else {
      setEditingAccount(acc);
      setAccName(acc.name);
      setAccGroupId(acc.groupId);
      setAccCurId(acc.currencyId);
      setAccOwnerId(resolveAccountOwner(acc, liveOwners).id);
      setAccStatus(acc.status);
      setAccLinkedId(acc.linkedAccountId ?? "");
      setAccCreditCardId(acc.creditCardId ?? "");
      setAccStartDate(acc.startDate ?? "");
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
      ownerId: accOwnerId || primaryOwner.id,
      status: accStatus,
      linkedAccountId: accLinkedId || null,
      creditCardId: accCreditCardId || null,
      startDate: accStartDate.trim() || null,
      openingBalance: Number(accOpening) || 0,
      memo: accMemo.trim(),
      order: editingAccount === "new" ? db.accounts.length : (editingAccount?.order ?? 0),
    });
    if (
      editingAccount &&
      editingAccount !== "new" &&
      inspectAccountId === editingAccount.id &&
      (accStatus === "deleted" || (accStatus === "hidden" && !showHidden))
    ) {
      setInspectAccountId(null);
    }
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
      setTaPfId(pfFilter !== "all" ? pfFilter : primaryOwner.id);
      setTaKind("brokerage");
      setTaMmAccountId("");
    } else {
      setEditingAsset(asset);
      setTaName(asset.name);
      setTaPfId(asset.portfolioId);
      setTaKind(asset.kind === "cash" ? "brokerage" : asset.kind);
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
      isCash: false,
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
    if (entries.length > 0) await upsertValuationsBatch(entries);
    setBatchOpen(false);
  };

  const filteredAssets = useMemo(() => {
    if (pfFilter === "all") return liveAssets;
    return liveAssets.filter((a) => a.portfolioId === pfFilter);
  }, [liveAssets, pfFilter]);

  const commitSnapshotReorder = (orderedFilteredIds: string[]) => {
    if (pfFilter === "all") {
      void reorderTrackedAssets(orderedFilteredIds);
      return;
    }
    const filteredSet = new Set(orderedFilteredIds);
    let idx = 0;
    const merged = liveAssets.map((a) => (filteredSet.has(a.id) ? orderedFilteredIds[idx++] : a.id));
    void reorderTrackedAssets(merged);
  };

  const commitGroupAccountReorder = (groupId: string, orderedVisibleIds: string[]) => {
    const visibleSet = new Set(orderedVisibleIds);
    const allInGroup = liveAccounts.filter((a) => a.groupId === groupId);
    let idx = 0;
    const merged = allInGroup.map((a) => (visibleSet.has(a.id) ? orderedVisibleIds[idx++] : a.id));
    void reorderAccounts(merged);
  };

  const snapshotTotals = useMemo(() => {
    let brokerage = 0;
    let retirement = 0;
    for (const a of filteredAssets) {
      const latest = liveVals
        .filter((v) => v.assetId === a.id)
        .sort((x, y) => (x.date > y.date ? -1 : 1))[0];
      const net = latest ? latest.quantity - (latest.debt || 0) : 0;
      if (a.kind === "retirement") retirement += net;
      else brokerage += net;
    }
    return { brokerage, retirement, total: brokerage + retirement };
  }, [filteredAssets, liveVals]);

  const selectedAsset = liveAssets.find((a) => a.id === selectedAssetId) ?? null;
  const selectedAssetVals = useMemo(() => {
    if (!selectedAsset) return [];
    return liveVals
      .filter((v) => v.assetId === selectedAsset.id)
      .sort((a, b) => (a.date > b.date ? -1 : 1));
  }, [selectedAsset, liveVals]);

  const inspectedItem = inspectAccountId
    ? balances.items.find((i) => i.account.id === inspectAccountId) ?? null
    : null;
  const inspectedRows = useMemo(() => {
    if (!inspectAccountId) return [];
    return computeAccountRunningBalances(db, inspectAccountId);
  }, [db, inspectAccountId]);
  const visibleInspectedRows = useMemo(
    () => inspectedRows.slice(0, inspectTxLimit),
    [inspectedRows, inspectTxLimit],
  );

  const selectedAccGroup = liveGroups.find((g) => g.id === accGroupId);
  const selectedAccCurrency = liveCurrencies.find((c) => c.id === accCurId);
  const selectedLinkedAccount = liveAccounts.find((a) => a.id === accLinkedId);
  const selectedCreditCard = liveCreditCards.find((c) => c.id === accCreditCardId);
  const selectedTaMmAccount = liveAccounts.find((a) => a.id === taMmAccountId);

  return (
    <div className="page-pad accounts-pad">
      <div className="seg-tabs full-width">
        <button
          type="button"
          className={subTab === "accounts" ? "active" : ""}
          onClick={() => {
            setSubTab("accounts");
            setReorderSnapshotsMode(false);
          }}
        >
          Accounts
        </button>
        <button
          type="button"
          className={subTab === "snapshots" ? "active" : ""}
          onClick={() => {
            setSubTab("snapshots");
            setReorderAccountsMode(false);
          }}
        >
          Snapshots
        </button>
        <button
          type="button"
          className={subTab === "categories" ? "active" : ""}
          onClick={() => {
            setSubTab("categories");
            setReorderAccountsMode(false);
            setReorderSnapshotsMode(false);
          }}
        >
          Categories
        </button>
      </div>

      {subTab === "accounts" && (
        <>
          <div className="summary-strip">
            <div className="strip-cell">
              <span className="eyebrow">Assets</span>
              <span className="val amt-inc">{usd(accountTotals.assets, 0)}</span>
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Liabilities</span>
              <span className="val amt-exp">{usd(accountTotals.liabilities, 0)}</span>
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Total</span>
              <span className="val">{usd(accountTotals.net, 0)}</span>
            </div>
          </div>

          <div className="action-bar wrap">
            {liveOwners.length > 1 && (
              <PillSelector
                value={accOwnerFilter}
                onChange={setAccOwnerFilter}
                options={[
                  { value: "all", label: "All" },
                  ...liveOwners.map((o) => ({ value: o.id, label: o.name })),
                ]}
              />
            )}
            <label className="inline-check">
              <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} />
              Show hidden
            </label>
            <div className="row-actions">
              <button
                type="button"
                className={`btn btn-sm ${reorderAccountsMode ? "btn-primary" : ""}`}
                onClick={() => setReorderAccountsMode((v) => !v)}
              >
                {reorderAccountsMode ? <><Check size={14} /> Done</> : <><ArrowUpDown size={14} /> Reorder</>}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setManageOwnersOpen(true)}>
                <Users size={14} /> Owners
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setManageGroupsOpen(true)}>
                <Layers size={14} /> Manage
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => openAccountEditor("new")}>
                <Plus size={15} /> Add Account
              </button>
            </div>
          </div>

          {dnd.getOrdered("acc-groups", groupedBalances, (g) => g.groupId).map((grp) => {
            const accListKey = `acc-group-items:${grp.groupId}`;
            const orderedItems = dnd.getOrdered(accListKey, grp.items, (it) => it.account.id);
            const liveGroupIds = groupedBalances.filter((g) => g.groupId !== "other").map((g) => g.groupId);
            const isCollapsed = collapsedGroups.has(grp.groupId);
            return (
              <div
                key={grp.groupId}
                ref={dnd.itemRef("acc-groups", grp.groupId)}
                className={`card group-card ${isCollapsed ? "is-collapsed" : ""} ${dnd.isDragging("acc-groups", grp.groupId) ? "is-dragging" : ""}`}
                style={dnd.itemStyle("acc-groups", grp.groupId)}
              >
                <div
                  className={`group-head clickable ${isCollapsed ? "collapsed" : ""}`}
                  role="button"
                  tabIndex={0}
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleGroupCollapse(grp.groupId)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      toggleGroupCollapse(grp.groupId);
                    }
                  }}
                >
                  <div className="group-head-left">
                    {reorderAccountsMode && grp.groupId !== "other" && liveGroupIds.length > 1 && (
                      <button
                        type="button"
                        className="drag-handle"
                        aria-label={`Drag to reorder ${grp.groupName}`}
                        onClick={(e) => e.stopPropagation()}
                        onPointerDown={(e) =>
                          dnd.startDrag(
                            "acc-groups",
                            grp.groupId,
                            liveGroupIds,
                            (ids) => void reorderAssetGroups(ids),
                            e,
                          )
                        }
                      >
                        <GripVertical size={15} />
                      </button>
                    )}
                    <span className="group-chevron" aria-hidden="true">
                      {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    </span>
                    <span className="group-icon">{groupTypeIcon(grp.groupType)}</span>
                    <strong>{grp.groupName}</strong>
                  </div>
                  <div className="row-actions">
                    {!(grp.items.length > 0 && grp.items.every((it) => it.isDebitRolled)) && (
                      <span className="mono">{usd(grp.totalMain)}</span>
                    )}
                    {!reorderAccountsMode && (
                      <button
                        type="button"
                        className="icon-btn"
                        title={`Add account to ${grp.groupName}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          openAccountEditor("new", grp.groupId);
                        }}
                      >
                        <Plus size={15} />
                      </button>
                    )}
                  </div>
                </div>
                {!isCollapsed &&
                  (orderedItems.length === 0 ? (
                    <p className="muted-sm" style={{ padding: "2px 2px" }}>
                      No accounts in this group yet.
                    </p>
                  ) : (
                    <div className="acc-list">
                      {orderedItems.map((item) => (
                        <div
                          key={item.account.id}
                          ref={dnd.itemRef(accListKey, item.account.id)}
                          className={`acc-row ${reorderAccountsMode ? "" : "clickable"} ${dnd.isDragging(accListKey, item.account.id) ? "is-dragging" : ""}`}
                          style={dnd.itemStyle(accListKey, item.account.id)}
                          onClick={() => {
                            if (!reorderAccountsMode) {
                              setInspectTxLimit(120);
                              setInspectAccountId(item.account.id);
                            }
                          }}
                        >
                          {reorderAccountsMode && grp.items.length > 1 && (
                            <button
                              type="button"
                              className="drag-handle"
                              aria-label={`Drag to reorder ${item.account.name}`}
                              onClick={(e) => e.stopPropagation()}
                              onPointerDown={(e) =>
                                dnd.startDrag(
                                  accListKey,
                                  item.account.id,
                                  grp.items.map((x) => x.account.id),
                                  (ids) => commitGroupAccountReorder(grp.groupId, ids),
                                  e,
                                )
                              }
                            >
                              <GripVertical size={15} />
                            </button>
                          )}
                          <div className="acc-info">
                            <div className="acc-name">
                              {item.account.name}
                              {resolveAccountOwner(item.account, liveOwners).id !== primaryOwner.id && (
                                <span className="badge">{resolveAccountOwner(item.account, liveOwners).name}</span>
                              )}
                              {item.account.status !== "active" && (
                                <span className="badge">{item.account.status}</span>
                              )}
                            </div>
                            {item.isDebitRolled && (
                              <div className="muted-sm">
                                Debit → {item.linkedAccountName ?? "?"}
                              </div>
                            )}
                          </div>
                          {(() => {
                            const useLinked = item.isDebitRolled && item.linkedBalance !== undefined && item.linkedBalanceMain !== undefined;
                            const dispBal = useLinked ? item.linkedBalance! : item.balance;
                            const dispBalMain = useLinked ? item.linkedBalanceMain! : item.balanceMain;
                            const dispCur = useLinked ? (item.linkedCurrency ?? item.currency) : item.currency;
                            return (
                              <div className="acc-right">
                                <div className={`acc-bal ${dispBalMain < 0 ? "amt-exp" : ""}`}>
                                  {usd(dispBalMain)}
                                </div>
                                {dispCur && dispCur.iso !== db.settings.mainCurrencyIso && (
                                  <div className="muted-sm">
                                    {dispBal.toLocaleString("en-US")} {dispCur.iso}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      ))}
                    </div>
                  ))}
              </div>
            );
          })}

          <div className="card">
            <h4 className="section-mini-title">Currencies &amp; Exchange Rates (to {db.settings.mainCurrencyIso})</h4>
            <div className="cur-list">
              {liveCurrencies.map((c) => (
                <div key={c.id} className="cur-row">
                  <strong>{c.iso}</strong>
                  <span className="muted-sm">{c.name}</span>
                  <div className="row-actions">
                    <input
                      type="number"
                      step="0.0001"
                      disabled={c.isMain}
                      defaultValue={c.rateToMain}
                      style={{ maxWidth: 96 }}
                      onBlur={(e) => {
                        const r = Number(e.target.value);
                        if (Number.isFinite(r) && r > 0 && r !== c.rateToMain) {
                          void upsertCurrency({ ...c, rateToMain: r });
                        }
                      }}
                    />
                    {!c.isMain && (
                      <button
                        type="button"
                        className="icon-btn danger"
                        onClick={() => {
                          if (confirm(`Delete currency ${c.iso}?`)) void deleteCurrency(c.id);
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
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
          <div className="summary-strip">
            <div className="strip-cell">
              <span className="eyebrow">Brokerage</span>
              <span className="val">{usd(snapshotTotals.brokerage, 0)}</span>
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Retirement</span>
              <span className="val">{usd(snapshotTotals.retirement, 0)}</span>
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Total</span>
              <span className="val amt-inc">{usd(snapshotTotals.total, 0)}</span>
            </div>
          </div>

          <div className="action-bar wrap">
            <PillSelector
              value={pfFilter}
              onChange={setPfFilter}
              options={[
                { value: "all", label: "All" },
                ...liveOwners.map((o) => ({ value: o.id, label: o.name })),
              ]}
            />
            <div className="row-actions">
              {filteredAssets.length > 1 && (
                <button
                  type="button"
                  className={`btn btn-sm ${reorderSnapshotsMode ? "btn-primary" : ""}`}
                  onClick={() => setReorderSnapshotsMode((v) => !v)}
                >
                  {reorderSnapshotsMode ? <><Check size={14} /> Done</> : <><ArrowUpDown size={14} /> Reorder</>}
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => setManageOwnersOpen(true)}>
                <Users size={14} /> Owners
              </button>
              <button type="button" className="btn btn-sm" onClick={openBatchModal} disabled={liveAssets.length === 0}>
                <CalendarCheck size={15} /> Month-End
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => openAssetEditor("new")}>
                <Plus size={15} /> Add Brokerage
              </button>
            </div>
          </div>

          {filteredAssets.length === 0 ? (
            <div className="card empty-card">
              <p>No brokerage snapshot accounts yet.</p>
              <p className="muted-sm">
                Add your brokerage, retirement, stock, or crypto accounts here (cash &amp; savings accounts are tracked live from Ledger transactions).
              </p>
            </div>
          ) : (
            <div className="card">
              <div className="acc-list">
                {dnd.getOrdered(`snapshots:${pfFilter}`, filteredAssets, (a) => a.id).map((asset) => {
                  const snapListKey = `snapshots:${pfFilter}`;
                  const pf = liveOwners.find((p) => p.id === asset.portfolioId);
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
                      ref={dnd.itemRef(snapListKey, asset.id)}
                      role={reorderSnapshotsMode ? undefined : "button"}
                      tabIndex={reorderSnapshotsMode ? undefined : 0}
                      className={`snap-list-row ${dnd.isDragging(snapListKey, asset.id) ? "is-dragging" : ""}`}
                      style={dnd.itemStyle(snapListKey, asset.id)}
                      onClick={() => {
                        if (!reorderSnapshotsMode) setSelectedAssetId(asset.id);
                      }}
                      onKeyDown={(e) => {
                        if (!reorderSnapshotsMode && (e.key === "Enter" || e.key === " ")) {
                          e.preventDefault();
                          setSelectedAssetId(asset.id);
                        }
                      }}
                    >
                      {reorderSnapshotsMode && filteredAssets.length > 1 && (
                        <button
                          type="button"
                          className="drag-handle"
                          aria-label={`Drag to reorder ${asset.name}`}
                          onClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) =>
                            dnd.startDrag(
                              snapListKey,
                              asset.id,
                              filteredAssets.map((x) => x.id),
                              commitSnapshotReorder,
                              e,
                            )
                          }
                        >
                          <GripVertical size={16} />
                        </button>
                      )}
                      <div className="acc-info">
                        <div className="acc-name">
                          {asset.name}
                          {pf && <span className="badge">{pf.name}</span>}
                          <span className="badge">{asset.kind}</span>
                        </div>
                        <div className="muted-sm">
                          {latest ? `As of ${latest.date} · ${vals.length} snapshots` : "No snapshots yet"}
                          {linkedMm ? ` · replaces ${linkedMm}` : ""}
                        </div>
                      </div>
                      <div className="snap-list-right">
                        <div className="acc-bal tabular">{usd(netVal, 0)}</div>
                        {diff !== null && (
                          <div className={`muted-sm tabular ${diff >= 0 ? "amt-inc" : "amt-exp"}`}>
                            {diff >= 0 ? "+" : "−"}
                            {usd(Math.abs(diff), 0)}
                          </div>
                        )}
                      </div>
                      <ChevronRight size={16} className="muted-text" style={{ flexShrink: 0 }} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <p className="muted-sm" style={{ padding: "0 4px" }}>
            Net Worth combines your live ledger cash &amp; bank accounts (excluding brokerage cash) with these brokerage snapshots (cash + holdings).
          </p>
        </>
      )}

      {selectedAsset && (
        <BrokerageDetailSheet
          asset={selectedAsset}
          portfolio={liveOwners.find((p) => p.id === selectedAsset.portfolioId)}
          linkedAccountName={
            selectedAsset.mmAccountId
              ? liveAccounts.find((a) => a.id === selectedAsset.mmAccountId)?.name ?? null
              : null
          }
          valuations={selectedAssetVals}
          onEditAccount={() => openAssetEditor(selectedAsset)}
          onClose={() => setSelectedAssetId(null)}
        />
      )}

      {subTab === "categories" && <CategoryManagerPanel db={db} />}

      {/* Account Group / Type Manager Sheet */}
      {manageGroupsOpen && (
        <AccountGroupManagerSheet db={db} onClose={() => setManageGroupsOpen(false)} />
      )}

      {/* Account Transactions Drill-Down Sheet */}
      {inspectedItem && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInspectAccountId(null);
          }}
        >
          <div className="modal-sheet tall wide acc-detail-sheet">
            <div className="sheet-handle-wrap"><span className="sheet-handle" /></div>
            <div className="modal-header">
              <div>
                <h3>{inspectedItem.account.name}</h3>
                {(() => {
                  const useLinked =
                    inspectedItem.isDebitRolled &&
                    inspectedItem.linkedBalance !== undefined &&
                    inspectedItem.linkedBalanceMain !== undefined;
                  const dispBal = useLinked ? inspectedItem.linkedBalance! : inspectedItem.balance;
                  const dispBalMain = useLinked ? inspectedItem.linkedBalanceMain! : inspectedItem.balanceMain;
                  const dispCur = useLinked
                    ? (inspectedItem.linkedCurrency ?? inspectedItem.currency)
                    : inspectedItem.currency;
                  return (
                    <p className="muted-sm">
                      {useLinked ? `Debit → ${inspectedItem.linkedAccountName ?? "?"}` : inspectedItem.group?.name} · Balance: <strong>{usd(dispBalMain)}</strong>
                      {dispCur && dispCur.iso !== db.settings.mainCurrencyIso && (
                        <> ({dispBal.toLocaleString("en-US")} {dispCur.iso})</>
                      )}
                    </p>
                  );
                })()}
              </div>
              <button type="button" className="icon-btn" onClick={() => setInspectAccountId(null)} aria-label="Close">
                <X size={20} />
              </button>
            </div>
            <div className="acc-detail-actions">
              {(() => {
                const adjustAcc =
                  inspectedItem.isDebitRolled && inspectedItem.account.linkedAccountId
                    ? liveAccounts.find((a) => a.id === inspectedItem.account.linkedAccountId) ?? null
                    : inspectedItem.account;
                const adjustBal =
                  inspectedItem.isDebitRolled && inspectedItem.linkedBalance !== undefined
                    ? inspectedItem.linkedBalance
                    : inspectedItem.balance;
                if (!adjustAcc) return null;
                return (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setAdjustTarget({ account: adjustAcc, currentBal: adjustBal });
                      setTargetBalStr(String(adjustBal));
                    }}
                  >
                    <SlidersHorizontal size={14} /> Adjust
                  </button>
                );
              })()}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => openAccountEditor(inspectedItem.account)}
              >
                <Edit2 size={14} /> Edit
              </button>
            </div>
            <div className="modal-body">
              {inspectedRows.length === 0 ? (
                <p className="muted-sm" style={{ textAlign: "center", padding: 20 }}>
                  No transactions on this account yet.
                </p>
              ) : (
                <div className="tx-list">
                  {visibleInspectedRows.map((row) => {
                    const { tx } = row;
                    const c = tx.categoryId ? catById.get(tx.categoryId) : undefined;
                    const p = c?.parentId ? catById.get(c.parentId) : undefined;
                    const catText =
                      tx.type === "transfer"
                        ? "Transfer"
                        : c
                          ? p
                            ? `${p.name} › ${c.name}`
                            : c.name
                          : tx.type;
                    const isForeign =
                      Boolean(inspectedItem.currency) &&
                      inspectedItem.currency!.iso !== db.settings.mainCurrencyIso;
                    const amtClass =
                      row.delta < 0 ? "amt-exp" : row.delta > 0 ? "amt-inc" : "";
                    const sign = row.delta < 0 ? "−" : row.delta > 0 ? "+" : "";
                    return (
                      <button
                        key={tx.id}
                        type="button"
                        className="tx-row"
                        onClick={() => setEditingTx(tx)}
                      >
                        <div className="tx-left">
                          <div className="tx-cat">
                            {tx.date} · {catText}
                            {row.viaDebitAccountName && <> · {row.viaDebitAccountName}</>}
                          </div>
                          <div className="tx-note">{tx.note || "(no note)"}</div>
                        </div>
                        <div className="tx-right">
                          <div className={`tx-amt ${amtClass}`}>
                            {sign}
                            {usd(Math.abs(row.deltaMain))}
                          </div>
                          {!inspectedItem.isDebitRolled && (
                            <>
                              <div className="tx-bal">Bal {usd(row.balanceAfterMain)}</div>
                              {isForeign && (
                                <div className="tx-bal-native">
                                  {row.balanceAfter.toLocaleString("en-US")} {inspectedItem.currency!.iso}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </button>
                    );
                  })}
                  {inspectedRows.length > visibleInspectedRows.length && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ margin: "10px auto", display: "block" }}
                      onClick={() => setInspectTxLimit((n) => n + 120)}
                    >
                      Show more ({inspectedRows.length - visibleInspectedRows.length} remaining)
                    </button>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              className="fab acc-detail-fab"
              onClick={() => setEditingTx("new")}
              aria-label="Add transaction"
            >
              <Plus size={22} />
            </button>
          </div>
        </div>
      )}

      {editingTx && (
        <TransactionSheet
          db={db}
          initial={editingTx === "new" ? null : editingTx}
          defaultAccountId={inspectAccountId ?? undefined}
          onClose={() => setEditingTx(null)}
        />
      )}

      {/* Account Editor Modal (ZERO <select> elements!) */}
      {editingAccount && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingAccount(null);
          }}
        >
          <div className="modal-sheet">
            <div className="sheet-handle-wrap"><span className="sheet-handle" /></div>
            <div className="modal-header">
              <h3>{editingAccount === "new" ? "Add Account" : "Edit Account"}</h3>
              <div className="modal-header-actions">
                {editingAccount !== "new" && (
                  <button
                    type="button"
                    className="icon-btn danger"
                    onClick={async () => {
                      if (!confirm(`Delete account "${editingAccount.name}"?`)) return;
                      await deleteAccount(editingAccount.id);
                      if (inspectAccountId === editingAccount.id) setInspectAccountId(null);
                      setEditingAccount(null);
                    }}
                  >
                    <Trash2 size={18} />
                  </button>
                )}
                <button type="button" className="icon-btn" onClick={() => setEditingAccount(null)}>
                  <X size={20} />
                </button>
              </div>
            </div>
            <div className="modal-body">
              <div className="field-row">
                <label>Account Name</label>
                <input
                  type="text"
                  placeholder="e.g. Chase Sapphire, Amex Savings"
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                />
              </div>

              <PickerField
                label="Account Type (Group)"
                valueLabel={selectedAccGroup?.name ?? ""}
                subLabel={
                  selectedAccGroup
                    ? ASSET_GROUP_TYPES.find((t) => t.value === selectedAccGroup.type)?.label
                    : undefined
                }
                icon={groupTypeIcon(selectedAccGroup?.type)}
                onClick={() => setAccPicker("group")}
              />

              <PickerField
                label="Currency"
                valueLabel={selectedAccCurrency ? `${selectedAccCurrency.iso} — ${selectedAccCurrency.name}` : ""}
                onClick={() => setAccPicker("currency")}
              />

              <div className="field-row">
                <label>Owner</label>
                <PillSelector
                  value={accOwnerId || primaryOwner.id}
                  onChange={setAccOwnerId}
                  options={liveOwners.map((o) => ({ value: o.id, label: o.name }))}
                />
              </div>

              <div className="field-row">
                <label>Opening Balance</label>
                <input
                  type="number"
                  step="0.01"
                  value={accOpening}
                  onChange={(e) => setAccOpening(e.target.value)}
                />
              </div>

              <div className="field-row">
                <label>Status</label>
                <PillSelector
                  value={accStatus}
                  onChange={setAccStatus}
                  options={[
                    { value: "active", label: "Active" },
                    { value: "hidden", label: "Hidden" },
                    { value: "deleted", label: "Deleted" },
                  ]}
                />
              </div>

              {selectedAccGroup?.type === "credit" && (
                <>
                  <PickerField
                    label="Underlying Credit Card (for credit tracking)"
                    valueLabel={selectedCreditCard ? `${selectedCreditCard.name} ($${selectedCreditCard.annualFee}/yr)` : ""}
                    placeholder="None"
                    onClick={() => setAccPicker("creditCard")}
                  />
                  <div className="field-row">
                    <label>Card Start Date (for member-year credits)</label>
                    <input
                      type="date"
                      value={accStartDate}
                      onChange={(e) => setAccStartDate(e.target.value)}
                    />
                  </div>
                </>
              )}

              <PickerField
                label="Linked Bank Account (for debit/credit cards)"
                valueLabel={selectedLinkedAccount?.name ?? ""}
                placeholder="None"
                onClick={() => setAccPicker("linked")}
              />

              <div className="field-row">
                <label>Memo</label>
                <input type="text" value={accMemo} onChange={(e) => setAccMemo(e.target.value)} />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setEditingAccount(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={saveAccount}>
                Save
              </button>
            </div>
          </div>

          {accPicker === "group" && (
            <PickerSheet
              title="Account Type (Group)"
              value={accGroupId}
              options={liveGroups.map((g) => ({
                value: g.id,
                label: g.name,
                subtitle: ASSET_GROUP_TYPES.find((t) => t.value === g.type)?.desc,
                icon: groupTypeIcon(g.type),
              }))}
              headerAction={{
                label: "Manage Types",
                onClick: () => {
                  setAccPicker(null);
                  setManageGroupsOpen(true);
                },
              }}
              onSelect={setAccGroupId}
              onClose={() => setAccPicker(null)}
            />
          )}

          {accPicker === "currency" && (
            <PickerSheet
              title="Currency"
              value={accCurId}
              options={liveCurrencies.map((c) => ({
                value: c.id,
                label: `${c.iso} (${c.symbol})`,
                subtitle: c.name,
                rightText: c.isMain ? "Main" : `×${c.rateToMain}`,
              }))}
              onSelect={setAccCurId}
              onClose={() => setAccPicker(null)}
            />
          )}

          {accPicker === "linked" && (
            <AccountPickerSheet
              db={db}
              title="Linked Bank Account"
              value={accLinkedId}
              excludeId={editingAccount === "new" ? undefined : editingAccount.id}
              allowClear={{ label: "None (unlinked)" }}
              onSelect={setAccLinkedId}
              onClose={() => setAccPicker(null)}
            />
          )}

          {accPicker === "creditCard" && (
            <PickerSheet
              title="Underlying Credit Card"
              value={accCreditCardId}
              allowClear={{ label: "None (unlinked)" }}
              options={liveCreditCards.map((c) => ({
                value: c.id,
                label: c.name,
                subtitle: [c.issuer, `${(c.credits ?? []).filter((b) => b.active !== false).length} credit${(c.credits ?? []).filter((b) => b.active !== false).length === 1 ? "" : "s"}`].filter(Boolean).join(" · "),
                rightText: `$${c.annualFee}/yr`,
              }))}
              onSelect={setAccCreditCardId}
              onClose={() => setAccPicker(null)}
            />
          )}
        </div>
      )}

      {/* Balance Adjustment Modal */}
      {adjustTarget && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAdjustTarget(null);
          }}
        >
          <div className="modal-sheet small">
            <div className="sheet-handle-wrap"><span className="sheet-handle" /></div>
            <div className="modal-header">
              <h3>Adjust Balance · {adjustTarget.account.name}</h3>
              <button type="button" className="icon-btn" onClick={() => setAdjustTarget(null)}>
                <X size={20} />
              </button>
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
              <button type="button" className="btn btn-ghost" onClick={() => setAdjustTarget(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={applyBalanceAdjust}>
                Record Difference
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manage Owners Modal (aligned with Manage Accounts UI) */}
      {manageOwnersOpen && (
        <OwnerManagerSheet db={db} onClose={() => setManageOwnersOpen(false)} />
      )}

      {/* Brokerage Account Editor Modal */}
      {editingAsset && (
        <div
          className="modal-backdrop picker-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingAsset(null);
          }}
        >
          <div className="modal-sheet">
            <div className="sheet-handle-wrap"><span className="sheet-handle" /></div>
            <div className="modal-header">
              <h3>{editingAsset === "new" ? "Add Brokerage Account" : "Edit Brokerage Account"}</h3>
              <div className="modal-header-actions">
                {editingAsset !== "new" && (
                  <button
                    type="button"
                    className="icon-btn danger"
                    aria-label="Delete brokerage account"
                    onClick={async () => {
                      if (!confirm(`Delete brokerage account "${editingAsset.name}"?`)) return;
                      await deleteTrackedAsset(editingAsset.id);
                      if (selectedAssetId === editingAsset.id) setSelectedAssetId(null);
                      setEditingAsset(null);
                    }}
                  >
                    <Trash2 size={18} />
                  </button>
                )}
                <button type="button" className="icon-btn" onClick={() => setEditingAsset(null)}>
                  <X size={20} />
                </button>
              </div>
            </div>
            <div className="modal-body">
              <div className="field-row">
                <label>Account Name</label>
                <input
                  type="text"
                  placeholder="e.g. Robinhood Individual"
                  value={taName}
                  onChange={(e) => setTaName(e.target.value)}
                />
              </div>

              <div className="field-row">
                <label>Owner</label>
                <PillSelector
                  value={taPfId}
                  onChange={setTaPfId}
                  options={liveOwners.map((p) => ({
                    value: p.id,
                    label: p.name,
                  }))}
                />
              </div>

              <div className="field-row">
                <label>Account Kind</label>
                <PillSelector value={taKind} onChange={setTaKind} options={ASSET_KIND_OPTIONS} />
              </div>

              <PickerField
                label="Linked Ledger Brokerage Account (optional)"
                valueLabel={selectedTaMmAccount?.name ?? ""}
                placeholder="None"
                onClick={() => setTaMmPickerOpen(true)}
              />
              <span className="muted-sm">
                Snapshots record total value (cash + stocks). When linked, transfers into this ledger account count as deposits and snapshot change minus transfers counts as investment gain.
              </span>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setEditingAsset(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={saveTrackedAsset}>
                Save
              </button>
            </div>
          </div>

          {taMmPickerOpen && (
            <AccountPickerSheet
              db={db}
              title="Link Ledger Brokerage Account"
              value={taMmAccountId}
              allowClear={{ label: "None (not linked)" }}
              onSelect={setTaMmAccountId}
              onClose={() => setTaMmPickerOpen(false)}
            />
          )}
        </div>
      )}

      {/* Batch Month-End Update Modal */}
      {batchOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setBatchOpen(false);
          }}
        >
          <div className="modal-sheet tall">
            <div className="sheet-handle-wrap"><span className="sheet-handle" /></div>
            <div className="modal-header">
              <h3>Month-End Snapshot Update</h3>
              <button type="button" className="icon-btn" onClick={() => setBatchOpen(false)}>
                <X size={20} />
              </button>
            </div>
            <div className="modal-body">
              <div className="field-row">
                <label>Snapshot Date</label>
                <input type="date" value={batchDate} onChange={(e) => setBatchDate(e.target.value)} />
              </div>
              <div className="batch-list">
                {liveAssets.map((a) => {
                  const pf = liveOwners.find((p) => p.id === a.portfolioId);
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
              <button type="button" className="btn btn-ghost" onClick={() => setBatchOpen(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={saveBatchSnapshots}>
                Save All Snapshots
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
