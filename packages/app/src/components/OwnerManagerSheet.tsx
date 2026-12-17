import { useEffect, useMemo, useState } from "react";
import { ArrowUpDown, Check, ChevronRight, Edit2, GripVertical, Plus, Trash2, User, X } from "lucide-react";
import { resolveAccountOwner, resolveAssetOwner, resolveOwners, type FinDb, type Owner } from "@finalyzer/core";
import { assignOwnerItems, deletePortfolio, reorderPortfolios, upsertPortfolio } from "../data/db";
import { AccountPickerSheet } from "./AccountPickerSheet";
import { useBackHandler } from "../utils/backStack";
import { useDragReorder } from "../utils/useDragReorder";

interface OwnerManagerSheetProps {
  db: FinDb;
  onClose: () => void;
}

export function OwnerManagerSheet({ db, onClose }: OwnerManagerSheetProps) {
  const owners = useMemo(() => resolveOwners(db), [db]);
  const fallbackOwner = owners[0];
  const conditionedOwners = useMemo(() => owners.slice(1), [owners]);

  const [editingOwner, setEditingOwner] = useState<Owner | "new" | null>(null);
  const [ownerName, setOwnerName] = useState("");
  const [selectedAccIds, setSelectedAccIds] = useState<string[]>([]);
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [fallbackName, setFallbackName] = useState(fallbackOwner.name);
  const [picker, setPicker] = useState<"accounts" | "snapshots" | null>(null);
  const [reorderMode, setReorderMode] = useState(false);
  const dnd = useDragReorder();

  useEffect(() => {
    setFallbackName(fallbackOwner.name);
  }, [fallbackOwner.id, fallbackOwner.name]);

  useBackHandler(onClose);
  useBackHandler(() => setReorderMode(false), reorderMode);
  useBackHandler(() => setEditingOwner(null), Boolean(editingOwner) && !picker);
  useBackHandler(() => setPicker(null), Boolean(picker));

  const liveAccounts = useMemo(
    () => db.accounts.filter((a) => !a.deletedAt && a.status !== "deleted").sort((a, b) => a.order - b.order),
    [db.accounts],
  );
  const liveAssets = useMemo(
    () =>
      db.trackedAssets
        .filter((a) => !a.deletedAt && !a.isCash && a.kind !== "cash")
        .sort((a, b) => a.order - b.order),
    [db.trackedAssets],
  );

  const accById = useMemo(() => new Map(liveAccounts.map((a) => [a.id, a])), [liveAccounts]);
  const assetById = useMemo(() => new Map(liveAssets.map((a) => [a.id, a])), [liveAssets]);

  const countsByOwner = useMemo(() => {
    const accCounts = new Map<string, number>();
    const assetCounts = new Map<string, number>();
    for (const a of liveAccounts) {
      const o = resolveAccountOwner(a, owners);
      accCounts.set(o.id, (accCounts.get(o.id) ?? 0) + 1);
    }
    for (const ta of liveAssets) {
      const o = resolveAssetOwner(ta, owners);
      assetCounts.set(o.id, (assetCounts.get(o.id) ?? 0) + 1);
    }
    return { accCounts, assetCounts };
  }, [liveAccounts, liveAssets, owners]);

  const openEditor = (o: Owner | "new") => {
    setReorderMode(false);
    setPicker(null);
    if (o === "new") {
      setEditingOwner("new");
      setOwnerName("");
      setSelectedAccIds([]);
      setSelectedAssetIds([]);
    } else {
      setEditingOwner(o);
      setOwnerName(o.name);
      setSelectedAccIds(
        liveAccounts.filter((a) => resolveAccountOwner(a, owners).id === o.id).map((a) => a.id),
      );
      setSelectedAssetIds(
        liveAssets.filter((ta) => resolveAssetOwner(ta, owners).id === o.id).map((ta) => ta.id),
      );
    }
  };

  const toggleAsset = (id: string) => {
    setSelectedAssetIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const saveOwner = async () => {
    const trimmed = ownerName.trim();
    if (!trimmed) return;
    const saved = await upsertPortfolio({
      id: editingOwner === "new" ? undefined : editingOwner?.id,
      name: trimmed,
      ownership: 100,
      order: editingOwner === "new" ? owners.length : (editingOwner?.order ?? owners.length),
    });
    await assignOwnerItems(saved.id, selectedAccIds, selectedAssetIds);
    setEditingOwner(null);
    setOwnerName("");
    setSelectedAccIds([]);
    setSelectedAssetIds([]);
  };

  const saveFallbackName = async () => {
    const trimmed = fallbackName.trim();
    if (!trimmed || trimmed === fallbackOwner.name) return;
    await upsertPortfolio({
      id: fallbackOwner.id,
      name: trimmed,
      ownership: 100,
      order: fallbackOwner.order,
    });
  };

  const handleDelete = async (o: Owner) => {
    const accCount = countsByOwner.accCounts.get(o.id) ?? 0;
    const assetCount = countsByOwner.assetCounts.get(o.id) ?? 0;
    const total = accCount + assetCount;
    const msg =
      total > 0
        ? `Delete owner "${o.name}"? Its ${accCount} account${accCount === 1 ? "" : "s"} and ${assetCount} snapshot${assetCount === 1 ? "" : "s"} will return to "${fallbackOwner.name}".`
        : `Delete owner "${o.name}"?`;
    if (!confirm(msg)) return;
    await deletePortfolio(o.id);
    if (editingOwner && editingOwner !== "new" && editingOwner.id === o.id) {
      setEditingOwner(null);
    }
  };

  const accountsSummary = useMemo(() => {
    if (selectedAccIds.length === 0) return "";
    const names = selectedAccIds.map((id) => accById.get(id)?.name).filter(Boolean) as string[];
    if (names.length <= 2) return names.join(", ");
    return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
  }, [selectedAccIds, accById]);

  const snapshotsSummary = useMemo(() => {
    if (selectedAssetIds.length === 0) return "";
    const names = selectedAssetIds.map((id) => assetById.get(id)?.name).filter(Boolean) as string[];
    if (names.length <= 2) return names.join(", ");
    return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
  }, [selectedAssetIds, assetById]);

  const fallbackAccCount = countsByOwner.accCounts.get(fallbackOwner.id) ?? 0;
  const fallbackAssetCount = countsByOwner.assetCounts.get(fallbackOwner.id) ?? 0;

  return (
    <div
      className="modal-backdrop picker-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet tall wide" role="dialog" aria-modal="true" aria-label="Manage Owners">
        <div className="sheet-handle-wrap">
          <span className="sheet-handle" />
        </div>
        <div className="modal-header">
          <h3>Manage Owners</h3>
          <div className="modal-header-actions">
            {conditionedOwners.length > 1 && (
              <button
                type="button"
                className={`btn btn-sm ${reorderMode ? "btn-primary" : ""}`}
                onClick={() => {
                  setReorderMode((v) => !v);
                  setEditingOwner(null);
                }}
              >
                {reorderMode ? (
                  <>
                    <Check size={14} /> Done
                  </>
                ) : (
                  <>
                    <ArrowUpDown size={14} /> Reorder
                  </>
                )}
              </button>
            )}
            {!reorderMode && (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => openEditor("new")}>
                <Plus size={14} /> Add Owner
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="modal-body stack-form">
          <div className="grp-algo-note">
            <strong>Net Worth ownership:</strong> accounts and snapshots assigned to conditioned owners{" "}
            <strong>#1 (if)</strong>, <strong>#2 (else if)</strong>, … belong to them; everything else lands in the{" "}
            <strong>fallback (else)</strong> owner below.
          </div>

          {editingOwner && (
            <div className="inline-editor-card">
              <div className="group-head">
                <strong>{editingOwner === "new" ? "New Owner" : `Edit "${editingOwner.name}"`}</strong>
                <button type="button" className="icon-btn" onClick={() => setEditingOwner(null)}>
                  <X size={16} />
                </button>
              </div>
              <div className="stack-form">
                <div className="field-row">
                  <label>Owner Name</label>
                  <input
                    type="text"
                    autoFocus={editingOwner === "new"}
                    placeholder="e.g. Dad, Joint, Business"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void saveOwner();
                    }}
                  />
                </div>

                <div className="mm-form-card">
                  <div
                    className="mm-form-row clickable"
                    role="button"
                    tabIndex={0}
                    onClick={() => setPicker("accounts")}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") setPicker("accounts");
                    }}
                  >
                    <span className="mm-form-label">Accounts</span>
                    <div className="mm-form-field">
                      <span className={accountsSummary ? "mm-field-text" : "mm-field-placeholder"}>
                        {accountsSummary || "None assigned"}
                      </span>
                      <ChevronRight size={16} className="muted-icon" />
                    </div>
                  </div>

                  <div
                    className="mm-form-row clickable"
                    role="button"
                    tabIndex={0}
                    onClick={() => setPicker("snapshots")}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") setPicker("snapshots");
                    }}
                  >
                    <span className="mm-form-label">Snapshots</span>
                    <div className="mm-form-field">
                      <span className={snapshotsSummary ? "mm-field-text" : "mm-field-placeholder"}>
                        {snapshotsSummary || "None assigned"}
                      </span>
                      <ChevronRight size={16} className="muted-icon" />
                    </div>
                  </div>
                </div>

                <div className="btn-row" style={{ justifyContent: "flex-end", marginTop: 4 }}>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditingOwner(null)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!ownerName.trim()}
                    onClick={() => void saveOwner()}
                  >
                    Save Owner
                  </button>
                </div>
              </div>
            </div>
          )}

          {conditionedOwners.length === 0 ? (
            <p className="muted-sm" style={{ padding: "8px 4px", textAlign: "center" }}>
              No conditioned owners yet. All accounts and snapshots belong to <strong>{fallbackOwner.name}</strong>.
            </p>
          ) : (
            <div className="cat-mgr-list">
              {dnd.getOrdered("mgr-owners", conditionedOwners, (o) => o.id).map((o, idx) => {
                const accCount = countsByOwner.accCounts.get(o.id) ?? 0;
                const assetCount = countsByOwner.assetCounts.get(o.id) ?? 0;
                return (
                  <div
                    key={o.id}
                    ref={dnd.itemRef("mgr-owners", o.id)}
                    className={`cat-mgr-card ${dnd.isDragging("mgr-owners", o.id) ? "is-dragging" : ""}`}
                    style={dnd.itemStyle("mgr-owners", o.id)}
                  >
                    <div
                      className={`cat-mgr-row ${reorderMode ? "" : "clickable"}`}
                      onClick={() => {
                        if (!reorderMode) openEditor(o);
                      }}
                    >
                      {reorderMode && conditionedOwners.length > 1 && (
                        <button
                          type="button"
                          className="drag-handle"
                          aria-label={`Drag to reorder ${o.name}`}
                          onClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) =>
                            dnd.startDrag(
                              "mgr-owners",
                              o.id,
                              conditionedOwners.map((x) => x.id),
                              (ids) => void reorderPortfolios([fallbackOwner.id, ...ids]),
                              e,
                            )
                          }
                        >
                          <GripVertical size={16} />
                        </button>
                      )}
                      <span className="grp-cond-badge">
                        {idx === 0 ? "#1 if" : `#${idx + 1} else if`}
                      </span>
                      <div className="picker-row-icon">
                        <User size={15} />
                      </div>
                      <div className="cat-mgr-title" style={{ flex: 1 }}>
                        <strong>{o.name}</strong>
                        <span className="muted-sm">
                          {accCount} account{accCount === 1 ? "" : "s"} · {assetCount} snapshot{assetCount === 1 ? "" : "s"}
                        </span>
                      </div>
                      {!reorderMode && (
                        <div className="mgr-actions" onClick={(e) => e.stopPropagation()}>
                          <button type="button" className="icon-btn" onClick={() => openEditor(o)} title="Edit">
                            <Edit2 size={15} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn danger"
                            onClick={() => void handleDelete(o)}
                            title="Delete"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="grp-fallback-card">
            <div className="grp-fallback-head">
              <span className="grp-cond-badge">else</span>
              <strong>Fallback Default Owner</strong>
            </div>
            <p className="muted-sm">
              Every account and snapshot not assigned to owners #1..{conditionedOwners.length || "N"} lands here (
              {fallbackAccCount} account{fallbackAccCount === 1 ? "" : "s"} · {fallbackAssetCount} snapshot
              {fallbackAssetCount === 1 ? "" : "s"}).
            </p>
            <div className="inline-form">
              <input
                type="text"
                value={fallbackName}
                onChange={(e) => setFallbackName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void saveFallbackName();
                }}
                placeholder="Personal"
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={!fallbackName.trim() || fallbackName.trim() === fallbackOwner.name}
                onClick={() => void saveFallbackName()}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      </div>

      {picker === "accounts" && (
        <AccountPickerSheet
          db={db}
          title={`Accounts (${ownerName.trim() || "Owner"})`}
          selectedIds={selectedAccIds}
          onToggle={(id) =>
            setSelectedAccIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
          }
          onClose={() => setPicker(null)}
        />
      )}

      {picker === "snapshots" && (
        <div
          className="modal-backdrop picker-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPicker(null);
          }}
        >
          <div className="modal-sheet tall">
            <div className="sheet-handle-wrap">
              <span className="sheet-handle" />
            </div>
            <div className="split-picker-bar">
              <strong>Snapshots ({ownerName.trim() || "Owner"})</strong>
              <div className="modal-header-actions">
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setPicker(null)}>
                  Done ({selectedAssetIds.length})
                </button>
              </div>
            </div>
            <div className="modal-body">
              {liveAssets.length === 0 ? (
                <p className="muted-sm" style={{ padding: "8px 4px" }}>
                  No brokerage or retirement snapshots yet.
                </p>
              ) : (
                <div className="picker-list">
                  {liveAssets.map((ta) => {
                    const isSel = selectedAssetIds.includes(ta.id);
                    const curOwner = resolveAssetOwner(ta, owners);
                    return (
                      <button
                        key={ta.id}
                        type="button"
                        className={`picker-row ${isSel ? "selected" : ""}`}
                        onClick={() => toggleAsset(ta.id)}
                      >
                        <span className="picker-row-main">
                          <span className="picker-row-label">{ta.name}</span>
                          <span className="picker-row-sub">
                            {ta.kind} · currently {curOwner.name}
                          </span>
                        </span>
                        {isSel && <Check size={16} className="picker-check" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
