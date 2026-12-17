import { useMemo, useState } from "react";
import { Check, ChevronRight, Plus, Trash2, X } from "lucide-react";
import {
  newId,
  resolveCustomGroups,
  type CustomGroup,
  type FinDb,
} from "@finalyzer/core";
import { saveSettings, updateTransactionsBatch } from "../data/db";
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

  const [editing, setEditing] = useState<CustomGroup | "new" | null>(null);
  const [name, setName] = useState("");
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [portfolioIds, setPortfolioIds] = useState<string[]>([]);
  const [txIds, setTxIds] = useState<string[]>([]);
  const [removedTxGroupIds, setRemovedTxGroupIds] = useState<string[]>([]);
  const [investingTerm, setInvestingTerm] = useState(
    db.settings.groupRules.investingCategoryTerm || "investing",
  );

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

  const persistGroups = async (nextGroups: CustomGroup[], invTerm = investingTerm) => {
    await saveSettings(
      {
        groupRules: {
          customGroups: nextGroups,
          investingCategoryTerm: invTerm.trim() || "investing",
        },
      },
      { markDirty: true, touchSettings: true },
    );
  };

  const saveGroup = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const id =
      editing === "new" || !editing
        ? newId("grp")
        : editing.id;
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
    if (!confirm(`Delete group "${grp.name}"? Its accounts and transactions will fall back to Personal.`)) {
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
                ? "Select accounts, categories, and portfolios belonging to this group."
                : "Separate another person's, business, or shared finances from Personal."}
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
              {customGroups.length === 0 ? (
                <p className="muted-sm" style={{ padding: "12px 4px", textAlign: "center" }}>
                  No custom groups yet. Everything unmatched defaults to Personal (or Investing).
                </p>
              ) : (
                <div className="settings-nav-list">
                  {customGroups.map((g) => {
                    const txCount = txOverridesForGroup(g.id, g.txIds).length;
                    const parts = [
                      g.accountIds.length ? `${g.accountIds.length} account${g.accountIds.length === 1 ? "" : "s"}` : "",
                      g.categoryIds.length ? `${g.categoryIds.length} categor${g.categoryIds.length === 1 ? "y" : "ies"}` : "",
                      g.portfolioIds.length ? `${g.portfolioIds.length} portfolio${g.portfolioIds.length === 1 ? "" : "s"}` : "",
                      txCount ? `${txCount} tx override${txCount === 1 ? "" : "s"}` : "",
                    ].filter(Boolean);
                    return (
                      <button
                        key={g.id}
                        type="button"
                        className="settings-nav-row"
                        onClick={() => openEditor(g)}
                      >
                        <span className="settings-nav-text">
                          <strong>{g.name}</strong>
                          <span className="muted-sm">
                            {parts.length > 0 ? parts.join(" · ") : "No accounts, categories, or portfolios selected"}
                          </span>
                        </span>
                        <ChevronRight size={17} className="muted-icon" />
                      </button>
                    );
                  })}
                </div>
              )}

              <button type="button" className="btn btn-primary" onClick={() => openEditor("new")}>
                <Plus size={15} /> Add Group
              </button>

              <div className="field-row" style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--rule)" }}>
                <label>Investing category keyword (separates Personal Investing from Personal)</label>
                <div className="inline-form">
                  <input
                    type="text"
                    value={investingTerm}
                    onChange={(e) => setInvestingTerm(e.target.value)}
                    placeholder="investing"
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      await persistGroups(customGroups, investingTerm);
                      onToast?.("Saved investing keyword");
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
                  placeholder="e.g. Dad, Business, Shared"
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

              {livePortfolios.length > 0 && (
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
                          <span>{pf.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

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
