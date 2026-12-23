import { useMemo, useState } from "react";
import { Plus, Trash2, Edit2, CalendarCheck, X, Layers, Users, ChevronDown, ChevronRight, GripVertical, ArrowUpDown, Check, SlidersHorizontal } from "lucide-react";
import {
  computeAccountRunningBalances,
  computeBalances,
  equityAccountIds,
  groupValuations,
  isEquityGroup,
  resolveAccountOwner,
  resolveCreditCardCatalog,
  resolveEquityKind,
  resolveOwners,
  todayIso,
  type Account,
  type EquityKind,
  type FinDb,
  type Transaction,
} from "@finalyzer/core";
import {
  deleteAccount,
  deleteCurrency,
  reorderAccounts,
  reorderAssetGroups,
  upsertAccount,
  upsertCurrency,
  upsertAssetGroup,
  upsertTransaction,
  upsertValuationsBatch,
} from "../data/db";
import { usd } from "../utils/format";
import { PickerField, PickerSheet, PillSelector } from "../components/PickerSheet";
import { AccountPickerSheet, ASSET_GROUP_TYPES, groupTypeIcon } from "../components/AccountPickerSheet";
import { AccountGroupManagerSheet } from "../components/AccountGroupManagerSheet";
import { OwnerManagerSheet } from "../components/OwnerManagerSheet";
import { EquityDetailSheet } from "../components/EquityDetailSheet";
import { CategoryManagerPanel } from "../components/CategoryManagerSheet";
import { TransactionSheet } from "../components/TransactionSheet";
import { useBackHandler } from "../utils/backStack";
import { useDragReorder } from "../utils/useDragReorder";

interface AccountsScreenProps {
  db: FinDb;
}

type SubTab = "accounts" | "equity" | "categories";

const EQUITY_KIND_OPTIONS: Array<{ value: EquityKind; label: string }> = [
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
  const [accEquityKind, setAccEquityKind] = useState<EquityKind>("brokerage");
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

  // Equity accounts tab
  const [equityOwnerFilter, setEquityOwnerFilter] = useState<string>("all");

  // Quick Month-End Snapshot Batch modal
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchDate, setBatchDate] = useState(() => todayIso());
  const [batchValues, setBatchValues] = useState<Record<string, { qty: string; debt: string }>>({});

  const equityIds = useMemo(() => equityAccountIds(db), [db]);

  useBackHandler(() => setReorderAccountsMode(false), reorderAccountsMode);
  useBackHandler(() => setInspectAccountId(null), Boolean(inspectAccountId) && !equityIds.has(inspectAccountId!));
  useBackHandler(() => setEditingAccount(null), Boolean(editingAccount));
  useBackHandler(() => setAdjustTarget(null), Boolean(adjustTarget));
  useBackHandler(() => setManageOwnersOpen(false), manageOwnersOpen);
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
    () => resolveCreditCardCatalog(db.creditCards),
    [db.creditCards],
  );
  const liveOwners = useMemo(() => resolveOwners(db), [db]);
  const primaryOwner = liveOwners[0];
  const valsByAccount = useMemo(() => groupValuations(db.valuations), [db.valuations]);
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
      if (!item.isDebitRolled) entry.totalMain += item.totalMain;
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
        if (item.totalMain >= 0) assets += item.totalMain;
        else liabilities += Math.abs(item.totalMain);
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
      setAccEquityKind("brokerage");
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
      setAccEquityKind(resolveEquityKind(acc));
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
      equityKind: isEquityGroup(liveGroups.find((g) => g.id === accGroupId)) ? accEquityKind : undefined,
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

  const equityItems = useMemo(
    () =>
      balances.items.filter(
        (i) =>
          i.equity &&
          (equityOwnerFilter === "all" || resolveAccountOwner(i.account, liveOwners).id === equityOwnerFilter),
      ),
    [balances, equityOwnerFilter, liveOwners],
  );
  const equityTotals = useMemo(() => {
    let brokerage = 0;
    let retirement = 0;
    for (const i of equityItems) {
      if (resolveEquityKind(i.account) === "retirement") retirement += i.totalMain;
      else brokerage += i.totalMain;
    }
    return { brokerage, retirement, total: brokerage + retirement };
  }, [equityItems]);
  // Month-end updates cover every open equity account, whatever the current filter
  const batchItems = useMemo(
    () => balances.items.filter((i) => i.equity && i.account.status === "active"),
    [balances],
  );

  const openNewEquityAccount = async () => {
    const group =
      liveGroups.find((g) => isEquityGroup(g)) ??
      (await upsertAssetGroup({ name: "Equity", type: "equity", order: liveGroups.length }));
    openAccountEditor("new", group.id);
    if (equityOwnerFilter !== "all") setAccOwnerId(equityOwnerFilter);
  };

  const openBatchModal = () => {
    const init: Record<string, { qty: string; debt: string }> = {};
    for (const i of batchItems) {
      const vals = valsByAccount.get(i.account.id) ?? [];
      const debt = vals[vals.length - 1]?.debt || 0;
      // Start from today's estimate, which already includes money moved since the last snapshot
      const total = Math.round((i.equity!.total + debt) * 100) / 100;
      init[i.account.id] = { qty: i.equity!.asOf ? String(total) : "", debt: String(debt) };
    }
    setBatchValues(init);
    setBatchDate(todayIso());
    setBatchOpen(true);
  };

  const saveBatchSnapshots = async () => {
    const entries: Array<{ assetId: string; date: string; quantity: number; debt: number }> = [];
    for (const { account: a } of batchItems) {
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

  const commitGroupAccountReorder = (groupId: string, orderedVisibleIds: string[]) => {
    const visibleSet = new Set(orderedVisibleIds);
    const allInGroup = liveAccounts.filter((a) => a.groupId === groupId);
    let idx = 0;
    const merged = allInGroup.map((a) => (visibleSet.has(a.id) ? orderedVisibleIds[idx++] : a.id));
    void reorderAccounts(merged);
  };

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

  return (
    <div className="page-pad accounts-pad">
      <div className="seg-tabs full-width">
        <button
          type="button"
          className={subTab === "accounts" ? "active" : ""}
          onClick={() => {
            setSubTab("accounts");
          }}
        >
          Accounts
        </button>
        <button
          type="button"
          className={subTab === "equity" ? "active" : ""}
          onClick={() => {
            setSubTab("equity");
            setReorderAccountsMode(false);
          }}
        >
          Equity
        </button>
        <button
          type="button"
          className={subTab === "categories" ? "active" : ""}
          onClick={() => {
            setSubTab("categories");
            setReorderAccountsMode(false);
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
                            {item.equity && (
                              <div className="muted-sm tabular">
                                Cash {usd(item.balanceMain, 0)} · Equity {usd(item.totalMain - item.balanceMain, 0)}
                              </div>
                            )}
                          </div>
                          {(() => {
                            const useLinked = item.isDebitRolled && item.linkedBalance !== undefined && item.linkedBalanceMain !== undefined;
                            const dispBal = useLinked ? item.linkedBalance! : (item.equity?.total ?? item.balance);
                            const dispBalMain = useLinked ? item.linkedBalanceMain! : item.totalMain;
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

      {subTab === "equity" && (
        <>
          <div className="summary-strip">
            <div className="strip-cell">
              <span className="eyebrow">Brokerage</span>
              <span className="val">{usd(equityTotals.brokerage, 0)}</span>
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Retirement</span>
              <span className="val">{usd(equityTotals.retirement, 0)}</span>
            </div>
            <div className="strip-cell">
              <span className="eyebrow">Total</span>
              <span className="val amt-inc">{usd(equityTotals.total, 0)}</span>
            </div>
          </div>

          <div className="action-bar wrap">
            {liveOwners.length > 1 && (
              <PillSelector
                value={equityOwnerFilter}
                onChange={setEquityOwnerFilter}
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
              <button type="button" className="btn btn-sm" onClick={openBatchModal} disabled={batchItems.length === 0}>
                <CalendarCheck size={15} /> Month-End
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => void openNewEquityAccount()}>
                <Plus size={15} /> Add Account
              </button>
            </div>
          </div>

          {equityItems.length === 0 ? (
            <div className="card empty-card">
              <p>No equity accounts yet.</p>
              <p className="muted-sm">
                Add a brokerage, 401k, IRA, stock plan or crypto account. Each one holds cash plus equity at market value.
              </p>
            </div>
          ) : (
            <div className="card">
              <div className="acc-list">
                {equityItems.map((item) => {
                  const pos = item.equity!;
                  const rate = item.currency?.rateToMain || 1;
                  const owner = resolveAccountOwner(item.account, liveOwners);
                  return (
                    <button
                      key={item.account.id}
                      type="button"
                      className="snap-list-row"
                      onClick={() => setInspectAccountId(item.account.id)}
                    >
                      <div className="acc-info">
                        <div className="acc-name">
                          {item.account.name}
                          {owner.id !== primaryOwner.id && <span className="badge">{owner.name}</span>}
                          <span className="badge">{resolveEquityKind(item.account)}</span>
                          {item.account.status !== "active" && <span className="badge">{item.account.status}</span>}
                        </div>
                        <div className="muted-sm tabular">
                          Cash {usd(pos.cash * rate, 0)} · Equity {usd(pos.equity * rate, 0)}
                        </div>
                        <div className="muted-sm">{pos.asOf ? `As of ${pos.asOf}` : "No snapshot yet, shares at cost"}
                          {pos.missingBasis > 0 && " · cost basis missing"}</div>
                      </div>
                      <div className="snap-list-right">
                        <div className="acc-bal tabular">{usd(item.totalMain, 0)}</div>
                        {pos.unrealized !== null && (
                          <div
                            className={`muted-sm tabular ${pos.unrealized >= 0 ? "amt-inc" : "amt-exp"}`}
                            title="Unrealized gain"
                          >
                            {pos.unrealized >= 0 ? "+" : "−"}
                            {usd(Math.abs(pos.unrealized) * rate, 0)}
                          </div>
                        )}
                      </div>
                      <ChevronRight size={16} className="muted-text" style={{ flexShrink: 0 }} />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <p className="muted-sm" style={{ padding: "0 4px" }}>
            Cash comes from transactions. Equity comes from the latest snapshot plus later buys, sells and stock transfers.
            The colored number is the unrealized gain over cost basis.
          </p>
        </>
      )}

      {inspectedItem?.equity && (
        <EquityDetailSheet
          db={db}
          account={inspectedItem.account}
          ownerName={resolveAccountOwner(inspectedItem.account, liveOwners).name}
          onEditAccount={() => openAccountEditor(inspectedItem.account)}
          onAdjustCash={(cash) => {
            setAdjustTarget({ account: inspectedItem.account, currentBal: cash });
            setTargetBalStr(String(cash));
          }}
          onAddTx={() => setEditingTx("new")}
          onEditTx={setEditingTx}
          onClose={() => setInspectAccountId(null)}
        />
      )}

      {subTab === "categories" && <CategoryManagerPanel db={db} />}

      {/* Account Group / Type Manager Sheet */}
      {manageGroupsOpen && (
        <AccountGroupManagerSheet db={db} onClose={() => setManageGroupsOpen(false)} />
      )}

      {/* Account Transactions Drill-Down Sheet */}
      {inspectedItem && !inspectedItem.equity && (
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

              {isEquityGroup(selectedAccGroup) && (
                <div className="field-row">
                  <label>Kind</label>
                  <PillSelector value={accEquityKind} onChange={setAccEquityKind} options={EQUITY_KIND_OPTIONS} />
                </div>
              )}

              <div className="field-row">
                <label>{isEquityGroup(selectedAccGroup) ? "Opening Cash Balance" : "Opening Balance"}</label>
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

              {!isEquityGroup(selectedAccGroup) && (
                <PickerField
                  label="Linked Bank Account (for debit/credit cards)"
                  valueLabel={selectedLinkedAccount?.name ?? ""}
                  placeholder="None"
                  onClick={() => setAccPicker("linked")}
                />
              )}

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
              <p className="muted-sm">Total value (cash + equity), then margin debt. Clear a value to skip that account.</p>
              <div className="batch-list">
                {batchItems.map(({ account: a }) => {
                  const row = batchValues[a.id] ?? { qty: "", debt: "0" };
                  return (
                    <div key={a.id} className="batch-row">
                      <div className="batch-label">
                        <strong>{a.name}</strong>
                        <span className="muted-sm">{resolveAccountOwner(a, liveOwners).name}</span>
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Total value"
                        aria-label={`${a.name} total value`}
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
                        placeholder="Margin debt"
                        aria-label={`${a.name} margin debt`}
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
