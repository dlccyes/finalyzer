import { useMemo, useState } from "react";
import { ArrowUpDown, Briefcase, Check, Edit2, GripVertical, Plus, Trash2, X } from "lucide-react";
import type { FinDb, Portfolio } from "@finalyzer/core";
import { deletePortfolio, reorderPortfolios, upsertPortfolio } from "../data/db";
import { useBackHandler } from "../utils/backStack";
import { useDragReorder } from "../utils/useDragReorder";

interface PortfolioManagerSheetProps {
  db: FinDb;
  onClose: () => void;
}

export function PortfolioManagerSheet({ db, onClose }: PortfolioManagerSheetProps) {
  const [editingPf, setEditingPf] = useState<Portfolio | "new" | null>(null);
  const [pfName, setPfName] = useState("");
  const [reorderMode, setReorderMode] = useState(false);
  const dnd = useDragReorder();

  useBackHandler(onClose);
  useBackHandler(() => setReorderMode(false), reorderMode);
  useBackHandler(() => setEditingPf(null), Boolean(editingPf));

  const portfolios = useMemo(
    () => db.portfolios.filter((p) => !p.deletedAt).sort((a, b) => a.order - b.order),
    [db.portfolios],
  );
  const liveAssets = useMemo(
    () => db.trackedAssets.filter((a) => !a.deletedAt && !a.isCash && a.kind !== "cash"),
    [db.trackedAssets],
  );

  const openEditor = (p: Portfolio | "new") => {
    setReorderMode(false);
    if (p === "new") {
      setEditingPf("new");
      setPfName("");
    } else {
      setEditingPf(p);
      setPfName(p.name);
    }
  };

  const savePortfolio = async () => {
    const trimmed = pfName.trim();
    if (!trimmed) return;
    await upsertPortfolio({
      id: editingPf === "new" ? undefined : editingPf?.id,
      name: trimmed,
      ownership: 100,
      order: editingPf === "new" ? portfolios.length : (editingPf?.order ?? 0),
    });
    setEditingPf(null);
    setPfName("");
  };

  const handleDelete = async (p: Portfolio) => {
    if (portfolios.length <= 1) {
      alert("You must keep at least one portfolio.");
      return;
    }
    const count = liveAssets.filter((a) => a.portfolioId === p.id).length;
    const msg =
      count > 0
        ? `Delete portfolio "${p.name}"? ${count} snapshot account${count === 1 ? "" : "s"} currently belong to it.`
        : `Delete portfolio "${p.name}"?`;
    if (!confirm(msg)) return;
    await deletePortfolio(p.id);
    if (editingPf && editingPf !== "new" && editingPf.id === p.id) {
      setEditingPf(null);
    }
  };

  return (
    <div
      className="modal-backdrop picker-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet tall wide" role="dialog" aria-modal="true" aria-label="Manage Portfolios">
        <div className="sheet-handle-wrap">
          <span className="sheet-handle" />
        </div>
        <div className="modal-header">
          <h3>Manage Portfolios</h3>
          <div className="modal-header-actions">
            {portfolios.length > 1 && (
              <button
                type="button"
                className={`btn btn-sm ${reorderMode ? "btn-primary" : ""}`}
                onClick={() => {
                  setReorderMode((v) => !v);
                  setEditingPf(null);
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
                <Plus size={14} /> Add Portfolio
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="modal-body">
          {editingPf && (
            <div className="inline-editor-card">
              <div className="group-head">
                <strong>{editingPf === "new" ? "New Portfolio" : `Edit "${editingPf.name}"`}</strong>
                <button type="button" className="icon-btn" onClick={() => setEditingPf(null)}>
                  <X size={16} />
                </button>
              </div>
              <div className="field-row">
                <label>Portfolio Name</label>
                <input
                  type="text"
                  autoFocus
                  placeholder="e.g. Personal, Dad, Joint"
                  value={pfName}
                  onChange={(e) => setPfName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void savePortfolio();
                  }}
                />
              </div>
              <div className="btn-row" style={{ justifyContent: "flex-end", marginTop: 10 }}>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditingPf(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!pfName.trim()}
                  onClick={() => void savePortfolio()}
                >
                  Save Portfolio
                </button>
              </div>
            </div>
          )}

          <div className="cat-mgr-list">
            {dnd.getOrdered("mgr-portfolios", portfolios, (p) => p.id).map((p) => {
              const assetCount = liveAssets.filter((a) => a.portfolioId === p.id).length;
              return (
                <div
                  key={p.id}
                  ref={dnd.itemRef("mgr-portfolios", p.id)}
                  className={`cat-mgr-card ${dnd.isDragging("mgr-portfolios", p.id) ? "is-dragging" : ""}`}
                  style={dnd.itemStyle("mgr-portfolios", p.id)}
                >
                  <div className="cat-mgr-row">
                    {reorderMode && portfolios.length > 1 && (
                      <button
                        type="button"
                        className="drag-handle"
                        aria-label={`Drag to reorder ${p.name}`}
                        onClick={(e) => e.stopPropagation()}
                        onPointerDown={(e) =>
                          dnd.startDrag(
                            "mgr-portfolios",
                            p.id,
                            portfolios.map((x) => x.id),
                            (ids) => void reorderPortfolios(ids),
                            e,
                          )
                        }
                      >
                        <GripVertical size={16} />
                      </button>
                    )}
                    <div className="picker-row-icon">
                      <Briefcase size={15} />
                    </div>
                    <div className="cat-mgr-title" style={{ flex: 1 }}>
                      <strong>{p.name}</strong>
                      <span className="muted-sm">
                        {assetCount} snapshot account{assetCount === 1 ? "" : "s"}
                      </span>
                    </div>
                    {!reorderMode && (
                      <div className="mgr-actions">
                        <button type="button" className="icon-btn" onClick={() => openEditor(p)} title="Edit">
                          <Edit2 size={15} />
                        </button>
                        {portfolios.length > 1 && (
                          <button
                            type="button"
                            className="icon-btn danger"
                            onClick={() => void handleDelete(p)}
                            title="Delete"
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
