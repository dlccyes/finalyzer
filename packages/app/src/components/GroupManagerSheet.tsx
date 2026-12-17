import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronRight, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import {
  newId,
  resolveCustomGroups,
  resolveDefaultGroupName,
  type CategoryKind,
  type CustomGroup,
  type FinDb,
  type Transaction,
} from "@finalyzer/core";
import { saveSettings, updateTransactionsBatch, upsertPortfolio } from "../data/db";
import { AccountPickerSheet } from "./AccountPickerSheet";
import { CategoryPickerSheet } from "./CategoryPickerSheet";
import { OwnerManagerSheet } from "./OwnerManagerSheet";
import { TransactionSheet } from "./TransactionSheet";
import { usd } from "../utils/format";
import { useBackHandler } from "../utils/backStack";

interface GroupManagerSheetProps {
  db: FinDb;
  onClose: () => void;
  onToast?: (msg: string) => void;
}

function toggleInList(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

export function GroupManagerSheet({ db, onClose, onToast }: GroupManagerSheetProps) {
  const customGroups = useMemo(() => resolveCustomGroups(db), [db]);
  const currentDefaultName = useMemo(
    () => resolveDefaultGroupName(db.settings.groupRules),
    [db.settings.groupRules],
  );

  const [editing, setEditing] = useState<CustomGroup | "new" | null>(null);
  const [name, setName] = useState("");
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [portfolioIds, setPortfolioIds] = useState<string[]>([]);
  const [txIds, setTxIds] = useState<string[]>([]);
  const [removedTxGroupIds, setRemovedTxGroupIds] = useState<string[]>([]);
  const [defaultGroupName, setDefaultGroupName] = useState(currentDefaultName);

  // Sub-pickers matching TransactionSheet UI (multi-select)
  const [picker, setPicker] = useState<"accounts" | "categories" | "portfolios" | "managePortfolios" | "txs" | null>(null);
  const [catPickerKind, setCatPickerKind] = useState<CategoryKind>("expense");
  const [txQuery, setTxQuery] = useState("");
  const [txTab, setTxTab] = useState<"all" | "selected">("all");
  const [editingOverrideTx, setEditingOverrideTx] = useState<Transaction | null>(null);

  // Inline portfolio creator inside Portfolios picker
  const [newPfName, setNewPfName] = useState("");

  useBackHandler(onClose);
  useBackHandler(() => setEditing(null), Boolean(editing));
  useBackHandler(() => setPicker(null), Boolean(picker));
  useBackHandler(() => setEditingOverrideTx(null), Boolean(editingOverrideTx));

  const accById = useMemo(
    () => new Map(db.accounts.filter((a) => !a.deletedAt).map((a) => [a.id, a])),
    [db.accounts],
  );
  const catById = useMemo(
    () => new Map(db.categories.filter((c) => !c.deletedAt).map((c) => [c.id, c])),
    [db.categories],
  );
  const livePortfolios = useMemo(
    () => db.portfolios.filter((p) => !p.deletedAt).sort((a, b) => a.order - b.order),
    [db.portfolios],
  );
  const pfById = useMemo(
    () => new Map(livePortfolios.map((p) => [p.id, p])),
    [livePortfolios],
  );
  const liveTxs = useMemo(
    () =>
      db.transactions
        .filter((t) => !t.deletedAt)
        .sort((a, b) =>
          a.date !== b.date
            ? a.date > b.date
              ? -1
              : 1
            : b.timestamp - a.timestamp || b.id.localeCompare(a.id),
        ),
    [db.transactions],
  );
  const txById = useMemo(() => new Map(liveTxs.map((t) => [t.id, t])), [liveTxs]);

  const txOverridesForGroup = (groupId: string | null, listTxIds: string[]) => {
    const seen = new Set<string>();
    const out: Array<{ id: string; source: "rule" | "tx"; tx?: Transaction }> = [];
    for (const tid of listTxIds) {
      if (seen.has(tid)) continue;
      seen.add(tid);
      out.push({ id: tid, source: "rule", tx: txById.get(tid) });
    }
    if (groupId) {
      for (const tx of liveTxs) {
        if (tx.groupId === groupId && !seen.has(tx.id) && !removedTxGroupIds.includes(tx.id)) {
          seen.add(tx.id);
          out.push({ id: tx.id, source: "tx", tx });
        }
      }
    }
    return out;
  };

  const editingId = editing && editing !== "new" ? editing.id : null;
  const activeOverrides = useMemo(
    () => txOverridesForGroup(editingId, txIds),
    [editingId, txIds, liveTxs, removedTxGroupIds, txById],
  );
  const activeOverrideIdSet = useMemo(
    () => new Set(activeOverrides.map((o) => o.id)),
    [activeOverrides],
  );

  const toggleTxOverride = (txId: string) => {
    const tx = txById.get(txId);
    const isFromTxField = Boolean(editingId && tx?.groupId === editingId);
    if (activeOverrideIdSet.has(txId)) {
      setTxIds((cur) => cur.filter((x) => x !== txId));
      if (isFromTxField) {
        setRemovedTxGroupIds((cur) => (cur.includes(txId) ? cur : [...cur, txId]));
      }
    } else {
      setRemovedTxGroupIds((cur) => cur.filter((x) => x !== txId));
      if (!isFromTxField) {
        setTxIds((cur) => (cur.includes(txId) ? cur : [...cur, txId]));
      }
    }
  };

  const filteredPickerTxs = useMemo(() => {
    if (picker !== "txs") return [];
    const base =
      txTab === "selected"
        ? liveTxs.filter((t) => activeOverrideIdSet.has(t.id))
        : liveTxs;
    const q = txQuery.trim().toLowerCase();
    if (!q) return base.slice(0, 120);
    const out: Transaction[] = [];
    for (const t of base) {
      const accName = accById.get(t.accountId)?.name ?? "";
      const cat = t.categoryId ? catById.get(t.categoryId) : undefined;
      const parent = cat?.parentId ? catById.get(cat.parentId) : undefined;
      const hay = [
        t.date,
        t.note,
        t.memo,
        String(t.amountMain),
        String(t.amount),
        accName,
        parent?.name,
        cat?.name,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (hay.includes(q)) {
        out.push(t);
        if (out.length >= 120) break;
      }
    }
    return out;
  }, [picker, txTab, liveTxs, activeOverrideIdSet, txQuery, accById, catById]);

  const openEditor = (grp: CustomGroup | "new") => {
    setRemovedTxGroupIds([]);
    setPicker(null);
    setNewPfName("");
    setTxQuery("");
    setTxTab("all");
    if (grp === "new") {
      setEditing("new");
      setName("");
      setAccountIds([]);
      setCategoryIds([]);
      setPortfolioIds([]);
      setTxIds([]);
    } else {
      setEditing(grp);
      setName(grp.name);
      setAccountIds([...grp.accountIds]);
      setCategoryIds([...grp.categoryIds]);
      setPortfolioIds([...grp.portfolioIds]);
      setTxIds([...grp.txIds]);
    }
  };

  const persistGroups = async (nextGroups: CustomGroup[], nextDefaultName = defaultGroupName) => {
    const cleanGroups: CustomGroup[] = nextGroups.map((g) => ({
      id: g.id,
      name: g.name,
      accountIds: g.accountIds,
      categoryIds: g.categoryIds,
      portfolioIds: g.portfolioIds,
      txIds: g.txIds,
      ...(g.terms && g.terms.length > 0 ? { terms: g.terms } : {}),
    }));
    await saveSettings(
      {
        groupRules: {
          defaultGroupName: nextDefaultName.trim() || "Personal",
          customGroups: cleanGroups,
        },
      },
      { markDirty: true, touchSettings: true },
    );
  };

  const moveGroup = async (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= customGroups.length) return;
    const next = [...customGroups];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    await persistGroups(next);
  };

  const saveGroup = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const id = editing === "new" || !editing ? newId("grp") : editing.id;
    const nextGroup: CustomGroup = {
      id,
      name: trimmed,
      accountIds,
      categoryIds,
      portfolioIds,
      txIds,
    };
    const nextGroups =
      editing === "new" || !editing
        ? [...customGroups, nextGroup]
        : customGroups.map((g) => (g.id === id ? nextGroup : g));

    if (removedTxGroupIds.length > 0) {
      await updateTransactionsBatch(removedTxGroupIds, (tx) => {
        if (tx.groupId === id) {
          tx.groupId = null;
          return true;
        }
        return false;
      });
    }
    // If any tx added to this group's txIds had a different tx.groupId override, clear it so the rule takes effect
    const conflictingTxIds = txIds.filter((tid) => {
      const tx = txById.get(tid);
      return tx?.groupId && tx.groupId !== id;
    });
    if (conflictingTxIds.length > 0) {
      await updateTransactionsBatch(conflictingTxIds, (tx) => {
        tx.groupId = null;
        return true;
      });
    }
    await persistGroups(nextGroups);
    setEditing(null);
    onToast?.(editing === "new" ? `Added group "${trimmed}"` : `Updated group "${trimmed}"`);
  };

  const deleteGroup = async (grp: CustomGroup) => {
    if (
      !confirm(
        `Delete group "${grp.name}"? Its accounts and transactions will fall through to later groups or ${currentDefaultName}.`,
      )
    ) {
      return;
    }
    const assignedTxIds = db.transactions
      .filter((t) => !t.deletedAt && t.groupId === grp.id)
      .map((t) => t.id);
    if (assignedTxIds.length > 0) {
      await updateTransactionsBatch(assignedTxIds, (tx) => {
        tx.groupId = null;
        return true;
      });
    }
    const nextGroups = customGroups.filter((g) => g.id !== grp.id);
    await persistGroups(nextGroups);
    setEditing(null);
    onToast?.(`Deleted group "${grp.name}"`);
  };

  const handleAddPortfolio = async () => {
    const trimmed = newPfName.trim();
    if (!trimmed) return;
    const saved = await upsertPortfolio({
      name: trimmed,
      ownership: 100,
      order: livePortfolios.length,
    });
    setPortfolioIds((cur) => (cur.includes(saved.id) ? cur : [...cur, saved.id]));
    setNewPfName("");
    onToast?.(`Created owner "${trimmed}"`);
  };

  const accountsSummary = useMemo(() => {
    if (accountIds.length === 0) return "";
    const names = accountIds.map((id) => accById.get(id)?.name).filter(Boolean) as string[];
    if (names.length <= 2) return names.join(", ");
    return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
  }, [accountIds, accById]);

  const categoriesSummary = useMemo(() => {
    if (categoryIds.length === 0) return "";
    const names = categoryIds
      .map((id) => {
        const c = catById.get(id);
        if (!c) return null;
        const p = c.parentId ? catById.get(c.parentId) : undefined;
        return p ? `${p.name} › ${c.name}` : c.name;
      })
      .filter(Boolean) as string[];
    if (names.length <= 2) return names.join(", ");
    return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
  }, [categoryIds, catById]);

  const portfoliosSummary = useMemo(() => {
    if (portfolioIds.length === 0) return "";
    const names = portfolioIds.map((id) => pfById.get(id)?.name).filter(Boolean) as string[];
    return names.join(", ");
  }, [portfolioIds, pfById]);

  const catLabelOf = (tx: Transaction): string => {
    if (tx.type === "transfer") return "Transfer";
    const c = tx.categoryId ? catById.get(tx.categoryId) : undefined;
    const p = c?.parentId ? catById.get(c.parentId) : undefined;
    return c ? (p ? `${p.name} › ${c.name}` : c.name) : tx.type;
  };

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet tall wide">
        <div className="sheet-handle-wrap">
          <span className="sheet-handle" />
        </div>
        <div className="modal-header">
          <div>
            <h3>{editing ? (editing === "new" ? "New Group" : `Edit ${editing.name}`) : "Transaction Groups"}</h3>
            <p className="muted-sm">
              {editing
                ? "Matches Stats rows if ANY selected owner, account, category, or tx override hits (OR)."
                : "Stats cashflow rules: per-tx override, then groups #1..N (if / else if), then fallback else."}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => (editing ? setEditing(null) : onClose())}
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>

        <div className="modal-body stack-form">
          {!editing ? (
            <>
              <div className="grp-algo-note">
                <strong>Matching order:</strong> (0) explicit per-transaction Group override wins first; otherwise
                entries are tested top-to-bottom: <strong>#1 (if)</strong>, <strong>#2 (else if)</strong>, …, and
                anything unmatched falls into the <strong>fallback (else)</strong> group below.
              </div>

              {customGroups.length === 0 ? (
                <p className="muted-sm" style={{ padding: "8px 4px", textAlign: "center" }}>
                  No ordered groups yet. All entries fall into <strong>{currentDefaultName}</strong>.
                </p>
              ) : (
                <div className="settings-nav-list">
                  {customGroups.map((g, idx) => {
                    const txCount = txOverridesForGroup(g.id, g.txIds).length;
                    const parts = [
                      g.portfolioIds.length ? `${g.portfolioIds.length} owner${g.portfolioIds.length === 1 ? "" : "s"}` : "",
                      g.accountIds.length ? `${g.accountIds.length} account${g.accountIds.length === 1 ? "" : "s"}` : "",
                      g.categoryIds.length ? `${g.categoryIds.length} categor${g.categoryIds.length === 1 ? "y" : "ies"}` : "",
                      txCount ? `${txCount} tx override${txCount === 1 ? "" : "s"}` : "",
                    ].filter(Boolean);
                    return (
                      <div key={g.id} className="grp-order-row">
                        <div className="grp-order-btns">
                          <button
                            type="button"
                            className="icon-btn grp-move-btn"
                            disabled={idx === 0}
                            title="Move up (higher priority)"
                            onClick={() => void moveGroup(idx, -1)}
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn grp-move-btn"
                            disabled={idx === customGroups.length - 1}
                            title="Move down (lower priority)"
                            onClick={() => void moveGroup(idx, 1)}
                          >
                            <ArrowDown size={13} />
                          </button>
                        </div>
                        <button
                          type="button"
                          className="settings-nav-row"
                          style={{ flex: 1, minWidth: 0 }}
                          onClick={() => openEditor(g)}
                        >
                          <span className="grp-cond-badge">
                            {idx === 0 ? "#1 if" : `#${idx + 1} else if`}
                          </span>
                          <span className="settings-nav-text">
                            <strong>{g.name}</strong>
                            <span className="muted-sm">
                              {parts.length > 0 ? parts.join(" · ") : "No owners, accounts, or categories selected"}
                            </span>
                          </span>
                          <ChevronRight size={17} className="muted-icon" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <button type="button" className="btn btn-primary" onClick={() => openEditor("new")}>
                <Plus size={15} /> Add Group
              </button>

              <div className="grp-fallback-card">
                <div className="grp-fallback-head">
                  <span className="grp-cond-badge">else</span>
                  <strong>Fallback Default Group</strong>
                </div>
                <p className="muted-sm">
                  Everything that does not match groups #1..{customGroups.length || "N"} lands here.
                </p>
                <div className="inline-form">
                  <input
                    type="text"
                    value={defaultGroupName}
                    onChange={(e) => setDefaultGroupName(e.target.value)}
                    placeholder="Personal"
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!defaultGroupName.trim()}
                    onClick={async () => {
                      await persistGroups(customGroups, defaultGroupName);
                      onToast?.(`Default group renamed to "${defaultGroupName.trim()}"`);
                    }}
                  >
                    Save
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="mm-entry-body" style={{ padding: 0 }}>
              {/* Name */}
              <div className="mm-form-row">
                <span className="mm-form-label">Name</span>
                <div className="mm-form-field">
                  <input
                    type="text"
                    className="mm-plain-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Dad, Personal Investing"
                    autoFocus={editing === "new"}
                  />
                </div>
              </div>

              {/* Accounts (multi-select AccountPickerSheet) */}
              <div
                className={`mm-form-row clickable ${picker === "accounts" ? "focused" : ""}`}
                onClick={() => setPicker("accounts")}
              >
                <span className="mm-form-label">Accounts</span>
                <div className="mm-form-field mm-acc-line">
                  <span className={accountsSummary ? "mm-field-text" : "mm-field-placeholder"}>
                    {accountsSummary || "Select accounts"}
                  </span>
                  {accountIds.length > 0 && <span className="badge">{accountIds.length}</span>}
                </div>
              </div>

              {/* Categories (multi-select CategoryPickerSheet with Expense/Income switcher) */}
              <div
                className={`mm-form-row clickable ${picker === "categories" ? "focused" : ""}`}
                onClick={() => setPicker("categories")}
              >
                <span className="mm-form-label">Categories</span>
                <div className="mm-form-field mm-acc-line">
                  <span className={categoriesSummary ? "mm-field-text" : "mm-field-placeholder"}>
                    {categoriesSummary || "Select categories"}
                  </span>
                  {categoryIds.length > 0 && <span className="badge">{categoryIds.length}</span>}
                </div>
              </div>

              {/* Owners (multi-select Owner picker) */}
              <div
                className={`mm-form-row clickable ${picker === "portfolios" ? "focused" : ""}`}
                onClick={() => setPicker("portfolios")}
              >
                <span className="mm-form-label">Owners</span>
                <div className="mm-form-field mm-acc-line">
                  <span className={portfoliosSummary ? "mm-field-text" : "mm-field-placeholder"}>
                    {portfoliosSummary || "Select owners"}
                  </span>
                  {portfolioIds.length > 0 && <span className="badge">{portfolioIds.length}</span>}
                </div>
              </div>

              {/* Transaction Overrides (searchable multi-select picker + editable list) */}
              <div
                className={`mm-form-row clickable ${picker === "txs" ? "focused" : ""}`}
                onClick={() => {
                  setTxQuery("");
                  setTxTab("all");
                  setPicker("txs");
                }}
              >
                <span className="mm-form-label">Overrides</span>
                <div className="mm-form-field mm-acc-line">
                  <span className={activeOverrides.length > 0 ? "mm-field-text" : "mm-field-placeholder"}>
                    {activeOverrides.length > 0
                      ? `${activeOverrides.length} transaction${activeOverrides.length === 1 ? "" : "s"} (tap to add/edit)`
                      : "Select transactions"}
                  </span>
                  {activeOverrides.length > 0 && <span className="badge">{activeOverrides.length}</span>}
                </div>
              </div>

              {activeOverrides.length > 0 && (
                <div className="grp-override-list" style={{ marginTop: 10 }}>
                  {activeOverrides.map((ov) => (
                    <div key={ov.id} className="grp-override-row">
                      <button
                        type="button"
                        className="btn-link"
                        style={{ flex: 1, minWidth: 0, textAlign: "left", justifyContent: "flex-start" }}
                        disabled={!ov.tx}
                        onClick={() => {
                          if (ov.tx) setEditingOverrideTx(ov.tx);
                        }}
                      >
                        <span className="muted-sm" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {ov.tx ? (
                            <>
                              <span className="mono">{ov.tx.date}</span> · {ov.tx.note || catLabelOf(ov.tx)} ·{" "}
                              <span className="mono">{usd(ov.tx.amountMain)}</span>
                            </>
                          ) : (
                            <span className="mono">{ov.id}</span>
                          )}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Remove override"
                        onClick={() => toggleTxOverride(ov.id)}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="btn-row" style={{ marginTop: 16 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!name.trim()}
                  onClick={() => void saveGroup()}
                >
                  Save Group
                </button>
                <button type="button" className="btn" onClick={() => setEditing(null)}>
                  Cancel
                </button>
                {editing !== "new" && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    style={{ marginLeft: "auto" }}
                    onClick={() => void deleteGroup(editing)}
                  >
                    <Trash2 size={14} /> Delete
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Multi-select Accounts Picker (exact TransactionSheet split-pane UI) */}
      {picker === "accounts" && (
        <AccountPickerSheet
          db={db}
          title="Select Accounts"
          selectedIds={accountIds}
          onToggle={(id) => setAccountIds((cur) => toggleInList(cur, id))}
          onClose={() => setPicker(null)}
        />
      )}

      {/* Multi-select Categories Picker (exact TransactionSheet split-pane UI + Expense/Income toggle) */}
      {picker === "categories" && (
        <CategoryPickerSheet
          db={db}
          kind={catPickerKind}
          selectedIds={categoryIds}
          onToggle={(id) => setCategoryIds((cur) => toggleInList(cur, id))}
          onSwitchKind={() => setCatPickerKind((k) => (k === "expense" ? "income" : "expense"))}
          onClose={() => setPicker(null)}
        />
      )}

      {/* Multi-select Owners Picker */}
      {picker === "portfolios" && (
        <div
          className="modal-backdrop picker-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPicker(null);
          }}
        >
          <div className="modal-sheet split-picker-sheet" role="dialog" aria-modal="true" aria-label="Select Owners">
            <div className="split-picker-bar">
              <strong>Owners</strong>
              <div className="modal-header-actions">
                <button
                  type="button"
                  className="icon-btn"
                  title="Manage owners"
                  onClick={() => setPicker("managePortfolios")}
                >
                  <Pencil size={17} />
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setPicker(null)}>
                  Done ({portfolioIds.length})
                </button>
              </div>
            </div>
            <div className="modal-body picker-body stack-form">
              <div className="picker-list">
                {livePortfolios.map((pf, idx) => {
                  const isSel = portfolioIds.includes(pf.id);
                  return (
                    <button
                      key={pf.id}
                      type="button"
                      className={`picker-row ${isSel ? "selected" : ""}`}
                      onClick={() => setPortfolioIds((cur) => toggleInList(cur, pf.id))}
                    >
                      <span className="picker-row-main">
                        <span className="picker-row-label">{pf.name}</span>
                        {idx === 0 && <span className="picker-row-sub">Fallback default owner</span>}
                      </span>
                      {isSel && <Check size={16} className="picker-check" />}
                    </button>
                  );
                })}
              </div>
              <div className="inline-form" style={{ paddingTop: 6, borderTop: "1px solid var(--rule)" }}>
                <input
                  type="text"
                  value={newPfName}
                  onChange={(e) => setNewPfName(e.target.value)}
                  placeholder="New owner name (e.g. Joint)"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleAddPortfolio();
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!newPfName.trim()}
                  onClick={() => void handleAddPortfolio()}
                >
                  <Plus size={13} /> Add
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {picker === "managePortfolios" && (
        <OwnerManagerSheet db={db} onClose={() => setPicker("portfolios")} />
      )}

      {/* Searchable Multi-select Transaction Overrides Picker */}
      {picker === "txs" && (
        <div
          className="modal-backdrop picker-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPicker(null);
          }}
        >
          <div className="modal-sheet tall wide split-picker-sheet" role="dialog" aria-modal="true" aria-label="Select Transactions">
            <div className="split-picker-bar">
              <strong>Transaction Overrides</strong>
              <div className="modal-header-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setTxTab((t) => (t === "all" ? "selected" : "all"))}
                >
                  {txTab === "all" ? `Selected (${activeOverrides.length})` : "All"}
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setPicker(null)}>
                  Done ({activeOverrides.length})
                </button>
              </div>
            </div>
            <div className="picker-search-wrap" style={{ paddingBottom: 8 }}>
              <div className="search-box">
                <Search size={14} />
                <input
                  type="search"
                  placeholder="Search note, date, amount, account…"
                  value={txQuery}
                  onChange={(e) => setTxQuery(e.target.value)}
                  autoFocus
                />
              </div>
            </div>
            <div className="modal-body picker-body">
              <div className="picker-list">
                {filteredPickerTxs.length === 0 ? (
                  <p className="muted-sm" style={{ textAlign: "center", padding: 16 }}>
                    {txTab === "selected" ? "No overrides selected yet." : "No matching transactions."}
                  </p>
                ) : (
                  filteredPickerTxs.map((tx) => {
                    const isSel = activeOverrideIdSet.has(tx.id);
                    const accName = accById.get(tx.accountId)?.name ?? "";
                    return (
                      <button
                        key={tx.id}
                        type="button"
                        className={`picker-row ${isSel ? "selected" : ""}`}
                        onClick={() => toggleTxOverride(tx.id)}
                      >
                        <span className="picker-row-main">
                          <span className="picker-row-label">{tx.note || catLabelOf(tx)}</span>
                          <span className="picker-row-sub">
                            {tx.date} · {catLabelOf(tx)}{accName ? ` · ${accName}` : ""}
                          </span>
                        </span>
                        <span className={`picker-row-right mono ${tx.type === "income" ? "amt-inc" : tx.type === "expense" ? "amt-exp" : "muted-sm"}`}>
                          {usd(tx.amountMain)}
                        </span>
                        {isSel && <Check size={16} className="picker-check" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {editingOverrideTx && (
        <TransactionSheet
          db={db}
          initial={editingOverrideTx}
          onClose={() => setEditingOverrideTx(null)}
        />
      )}
    </div>
  );
}
