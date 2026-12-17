import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronRight, Plus, Trash2, X } from "lucide-react";
import {
  newId,
  resolveCustomGroups,
  resolveDefaultGroupName,
  type CustomGroup,
  type FinDb,
} from "@finalyzer/core";
import { saveSettings, updateTransactionsBatch, upsertPortfolio } from "../data/db";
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

  // Inline portfolio creator inside group editor
  const [newPfName, setNewPfName] = useState("");
  const [newPfOwn, setNewPfOwn] = useState("100");

  useBackHandler(onClose);
  useBackHandler(() => setEditing(null), Boolean(editing));

  const liveAssetGroups = useMemo(
    () => db.assetGroups.filter((g) => !g.deletedAt).sort((a, b) => a.order - b.order),
    [db.assetGroups],
  );
  const liveAccounts = useMemo(
    () =>
      db.accounts
        .filter((a) => !a.deletedAt && a.status !== "deleted")
        .sort((a, b) => a.order - b.order),
    [db.accounts],
  );
  const liveCategories = useMemo(
    () => db.categories.filter((c) => !c.deletedAt).sort((a, b) => a.order - b.order),
    [db.categories],
  );
  const livePortfolios = useMemo(
    () => db.portfolios.filter((p) => !p.deletedAt).sort((a, b) => a.order - b.order),
    [db.portfolios],
  );
  const txById = useMemo(
    () => new Map(db.transactions.filter((t) => !t.deletedAt).map((t) => [t.id, t])),
    [db.transactions],
  );

  const groupedAccounts = useMemo(() => {
    const selectedSet = new Set(accountIds);
    const byGrp = new Map<string, typeof liveAccounts>();
    for (const a of liveAccounts) {
      if (a.status === "hidden" && !selectedSet.has(a.id)) continue;
      const arr = byGrp.get(a.groupId) ?? [];
      arr.push(a);
      byGrp.set(a.groupId, arr);
    }
    return liveAssetGroups
      .map((g) => ({ group: g, accounts: byGrp.get(g.id) ?? [] }))
      .filter((x) => x.accounts.length > 0);
  }, [liveAssetGroups, liveAccounts, accountIds]);

  const categorySections = useMemo(() => {
    const build = (kind: "expense" | "income") => {
      const ofKind = liveCategories.filter((c) => c.type === kind);
      const parents = ofKind.filter((c) => !c.parentId);
      const subsByParent = new Map<string, typeof ofKind>();
      for (const c of ofKind) {
        if (!c.parentId) continue;
        const arr = subsByParent.get(c.parentId) ?? [];
        arr.push(c);
        subsByParent.set(c.parentId, arr);
      }
      return parents.map((p) => ({ parent: p, subs: subsByParent.get(p.id) ?? [] }));
    };
    return [
      { label: "Expense Categories", items: build("expense") },
      { label: "Income Categories", items: build("income") },
    ];
  }, [liveCategories]);

  const txOverridesForGroup = (groupId: string, listTxIds: string[]) => {
    const seen = new Set<string>();
    const out: Array<{ id: string; source: "rule" | "tx"; date?: string; note?: string; amount?: number }> = [];
    for (const tid of listTxIds) {
      if (seen.has(tid)) continue;
      seen.add(tid);
      const tx = txById.get(tid);
      out.push({ id: tid, source: "rule", date: tx?.date, note: tx?.note, amount: tx?.amountMain });
    }
    for (const tx of txById.values()) {
      if (tx.groupId === groupId && !seen.has(tx.id) && !removedTxGroupIds.includes(tx.id)) {
        seen.add(tx.id);
        out.push({ id: tx.id, source: "tx", date: tx.date, note: tx.note, amount: tx.amountMain });
      }
    }
    return out;
  };

  const openEditor = (grp: CustomGroup | "new") => {
    setRemovedTxGroupIds([]);
    setNewPfName("");
    setNewPfOwn("100");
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
    // Strip optional legacy `terms` only when explicitly saved as clean customGroups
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
    const own = Math.max(1, Math.min(100, Number(newPfOwn) || 100));
    const saved = await upsertPortfolio({
      name: trimmed,
      ownership: own,
      order: livePortfolios.length,
    });
    setPortfolioIds((cur) => (cur.includes(saved.id) ? cur : [...cur, saved.id]));
    setNewPfName("");
    setNewPfOwn("100");
    onToast?.(`Created portfolio "${trimmed}"`);
  };

  const editingId = editing && editing !== "new" ? editing.id : null;
  const activeOverrides = editingId
    ? txOverridesForGroup(editingId, txIds)
    : txIds.map((id) => {
        const tx = txById.get(id);
        return { id, source: "rule" as const, date: tx?.date, note: tx?.note, amount: tx?.amountMain };
      });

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
                ? "Select accounts, categories, and snapshot portfolios matching this group."
                : "Ordered first-match rules: per-tx override, then groups #1..N, then fallback else."}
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
                      g.accountIds.length ? `${g.accountIds.length} account${g.accountIds.length === 1 ? "" : "s"}` : "",
                      g.categoryIds.length ? `${g.categoryIds.length} categor${g.categoryIds.length === 1 ? "y" : "ies"}` : "",
                      g.portfolioIds.length ? `${g.portfolioIds.length} portfolio${g.portfolioIds.length === 1 ? "" : "s"}` : "",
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
                              {parts.length > 0 ? parts.join(" · ") : "No accounts, categories, or portfolios selected"}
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
            <>
              <div className="field-row">
                <label>Group Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Dad, Personal Investing, Business"
                  autoFocus
                />
              </div>

              <div className="field-row">
                <label>Accounts ({accountIds.length} selected)</label>
                <div className="grp-picker-box">
                  {groupedAccounts.map(({ group, accounts }) => (
                    <div key={group.id} className="grp-picker-section">
                      <div className="grp-picker-heading">{group.name}</div>
                      <div className="grp-chip-wrap">
                        {accounts.map((a) => {
                          const on = accountIds.includes(a.id);
                          return (
                            <button
                              key={a.id}
                              type="button"
                              className={`grp-chip ${on ? "active" : ""}`}
                              onClick={() => setAccountIds((cur) => toggleInList(cur, a.id))}
                            >
                              {on && <Check size={12} />}
                              <span>{a.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="field-row">
                <label>Categories ({categoryIds.length} selected; parent includes subcategories)</label>
                <div className="grp-picker-box">
                  {categorySections.map((sec) => (
                    <div key={sec.label} className="grp-picker-section">
                      <div className="grp-picker-heading">{sec.label}</div>
                      <div className="grp-chip-wrap">
                        {sec.items.map(({ parent, subs }) => {
                          const pOn = categoryIds.includes(parent.id);
                          return (
                            <div key={parent.id} className="grp-cat-cluster">
                              <button
                                type="button"
                                className={`grp-chip ${pOn ? "active" : ""}`}
                                onClick={() => setCategoryIds((cur) => toggleInList(cur, parent.id))}
                              >
                                {pOn && <Check size={12} />}
                                <span>{parent.name}</span>
                              </button>
                              {subs.map((sub) => {
                                const sOn = categoryIds.includes(sub.id);
                                return (
                                  <button
                                    key={sub.id}
                                    type="button"
                                    className={`grp-chip sub ${sOn || pOn ? "active" : ""}`}
                                    disabled={pOn}
                                    onClick={() => setCategoryIds((cur) => toggleInList(cur, sub.id))}
                                  >
                                    {(sOn || pOn) && <Check size={11} />}
                                    <span>{parent.name} › {sub.name}</span>
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="field-row">
                <label>Snapshot Portfolios ({portfolioIds.length} selected)</label>
                <div className="grp-chip-wrap">
                  {livePortfolios.map((pf) => {
                    const on = portfolioIds.includes(pf.id);
                    return (
                      <button
                        key={pf.id}
                        type="button"
                        className={`grp-chip ${on ? "active" : ""}`}
                        onClick={() => setPortfolioIds((cur) => toggleInList(cur, pf.id))}
                      >
                        {on && <Check size={12} />}
                        <span>{pf.name} ({pf.ownership}%)</span>
                      </button>
                    );
                  })}
                </div>
                <div className="inline-form" style={{ marginTop: 6 }}>
                  <input
                    type="text"
                    value={newPfName}
                    onChange={(e) => setNewPfName(e.target.value)}
                    placeholder="New portfolio name (e.g. joint)"
                  />
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={newPfOwn}
                    onChange={(e) => setNewPfOwn(e.target.value)}
                    style={{ maxWidth: 68 }}
                    title="Ownership %"
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!newPfName.trim()}
                    onClick={() => void handleAddPortfolio()}
                  >
                    <Plus size={13} /> Add
                  </button>
                </div>
              </div>

              <div className="field-row">
                <label>Per-Transaction Overrides ({activeOverrides.length})</label>
                {activeOverrides.length === 0 ? (
                  <p className="muted-sm">
                    None. You can assign any individual transaction to a group from its transaction editor.
                  </p>
                ) : (
                  <div className="grp-override-list">
                    {activeOverrides.map((ov) => (
                      <div key={ov.id} className="grp-override-row">
                        <span className="muted-sm" style={{ flex: 1, minWidth: 0 }}>
                          {ov.date ? (
                            <>
                              <span className="mono">{ov.date}</span> · {ov.note || "(no note)"}
                              {ov.amount !== undefined && (
                                <> · <span className="mono">${ov.amount.toFixed(2)}</span></>
                              )}
                            </>
                          ) : (
                            <span className="mono">{ov.id}</span>
                          )}
                        </span>
                        <button
                          type="button"
                          className="icon-btn"
                          title="Remove override"
                          onClick={() => {
                            if (ov.source === "rule") {
                              setTxIds((cur) => cur.filter((x) => x !== ov.id));
                            } else {
                              setRemovedTxGroupIds((cur) => [...cur, ov.id]);
                            }
                          }}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="btn-row" style={{ marginTop: 6 }}>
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
            </>
          )}
        </div>
      </div>
    </div>
  );
}
