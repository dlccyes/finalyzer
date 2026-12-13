import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, Edit2, FolderPlus, Plus, Trash2, X } from "lucide-react";
import type { Category, CategoryKind, FinDb } from "@finalyzer/core";
import { deleteCategory, reorderCategories, upsertCategory } from "../data/db";
import { PickerSheet } from "./PickerSheet";
import { useBackHandler } from "../utils/backStack";

interface CategoryManagerPanelProps {
  db: FinDb;
  initialKind?: CategoryKind;
  onClose?: () => void;
  asModal?: boolean;
}

export function CategoryManagerPanel({
  db,
  initialKind = "expense",
  onClose,
  asModal = false,
}: CategoryManagerPanelProps) {
  useBackHandler(() => {
    onClose?.();
  }, Boolean(asModal && onClose));
  const [kind, setKind] = useState<CategoryKind>(initialKind);
  const [newParentName, setNewParentName] = useState("");
  const [addingSubFor, setAddingSubFor] = useState<string | null>(null);
  const [newSubName, setNewSubName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [movingSub, setMovingSub] = useState<Category | null>(null);

  const liveCats = useMemo(
    () =>
      db.categories
        .filter((c) => !c.deletedAt && c.type === kind)
        .sort((a, b) => a.order - b.order),
    [db.categories, kind],
  );
  const parents = useMemo(() => liveCats.filter((c) => !c.parentId), [liveCats]);

  const subsOf = (parentId: string) =>
    liveCats.filter((c) => c.parentId === parentId).sort((a, b) => a.order - b.order);

  const handleAddParent = async () => {
    const name = newParentName.trim();
    if (!name) return;
    await upsertCategory({ type: kind, parentId: null, name, order: parents.length });
    setNewParentName("");
  };

  const handleAddSub = async (parentId: string) => {
    const name = newSubName.trim();
    if (!name) return;
    const subs = subsOf(parentId);
    await upsertCategory({ type: kind, parentId, name, order: subs.length });
    setNewSubName("");
    setAddingSubFor(null);
  };

  const startRename = (cat: Category) => {
    setEditingId(cat.id);
    setEditName(cat.name);
  };

  const commitRename = async (cat: Category) => {
    const name = editName.trim();
    setEditingId(null);
    if (!name || name === cat.name) return;
    await upsertCategory({ ...cat, name });
  };

  const moveInList = async (list: Category[], idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= list.length) return;
    const ids = list.map((c) => c.id);
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    await reorderCategories(ids);
  };

  const content = (
    <div className="manager-body">
      <div className="seg-tabs full-width-2" style={{ marginBottom: 12 }}>
        <button type="button" className={kind === "expense" ? "active" : ""} onClick={() => setKind("expense")}>
          Expense Categories ({db.categories.filter((c) => !c.deletedAt && c.type === "expense" && !c.parentId).length})
        </button>
        <button type="button" className={kind === "income" ? "active" : ""} onClick={() => setKind("income")}>
          Income Categories ({db.categories.filter((c) => !c.deletedAt && c.type === "income" && !c.parentId).length})
        </button>
      </div>

      <div className="inline-form" style={{ marginBottom: 14 }}>
        <input
          type="text"
          placeholder={`Add ${kind} category (e.g. 🍣 Dining)`}
          value={newParentName}
          onChange={(e) => setNewParentName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void handleAddParent();
          }}
        />
        <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleAddParent()}>
          <Plus size={15} /> Add
        </button>
      </div>

      <div className="cat-mgr-list">
        {parents.map((p, pIdx) => {
          const subs = subsOf(p.id);
          return (
            <div key={p.id} className="cat-mgr-card">
              <div className="cat-mgr-row">
                {editingId === p.id ? (
                  <div className="inline-edit-row">
                    <input
                      type="text"
                      autoFocus
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void commitRename(p);
                        if (e.key === "Escape") setEditingId(null);
                      }}
                    />
                    <button type="button" className="icon-btn active" onClick={() => void commitRename(p)}>
                      <Check size={16} />
                    </button>
                  </div>
                ) : (
                  <div className="cat-mgr-title">
                    <strong>{p.name}</strong>
                    <span className="muted-sm">{subs.length} sub</span>
                  </div>
                )}

                <div className="mgr-actions">
                  <button
                    type="button"
                    className="icon-btn"
                    title="Move up"
                    disabled={pIdx === 0}
                    onClick={() => void moveInList(parents, pIdx, -1)}
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Move down"
                    disabled={pIdx === parents.length - 1}
                    onClick={() => void moveInList(parents, pIdx, 1)}
                  >
                    <ArrowDown size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Add subcategory"
                    onClick={() => {
                      setAddingSubFor((cur) => (cur === p.id ? null : p.id));
                      setNewSubName("");
                    }}
                  >
                    <FolderPlus size={15} />
                  </button>
                  <button type="button" className="icon-btn" title="Rename" onClick={() => startRename(p)}>
                    <Edit2 size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn danger"
                    title="Delete"
                    onClick={() => {
                      if (confirm(`Delete "${p.name}" and its ${subs.length} subcategories?`)) {
                        void deleteCategory(p.id);
                      }
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              {addingSubFor === p.id && (
                <div className="inline-form sub-add-bar">
                  <input
                    type="text"
                    autoFocus
                    placeholder={`New subcategory under ${p.name}`}
                    value={newSubName}
                    onChange={(e) => setNewSubName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleAddSub(p.id);
                      if (e.key === "Escape") setAddingSubFor(null);
                    }}
                  />
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleAddSub(p.id)}>
                    Add Sub
                  </button>
                </div>
              )}

              {subs.length > 0 && (
                <div className="cat-mgr-subs">
                  {subs.map((s, sIdx) => (
                    <div key={s.id} className="cat-mgr-sub-row">
                      {editingId === s.id ? (
                        <div className="inline-edit-row">
                          <input
                            type="text"
                            autoFocus
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void commitRename(s);
                              if (e.key === "Escape") setEditingId(null);
                            }}
                          />
                          <button type="button" className="icon-btn active" onClick={() => void commitRename(s)}>
                            <Check size={15} />
                          </button>
                        </div>
                      ) : (
                        <span className="sub-name">{s.name}</span>
                      )}

                      <div className="mgr-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={sIdx === 0}
                          onClick={() => void moveInList(subs, sIdx, -1)}
                          title="Move up"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={sIdx === subs.length - 1}
                          onClick={() => void moveInList(subs, sIdx, 1)}
                          title="Move down"
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => setMovingSub(s)}
                        >
                          Move
                        </button>
                        <button type="button" className="icon-btn" onClick={() => startRename(s)} title="Rename">
                          <Edit2 size={13} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn danger"
                          title="Delete"
                          onClick={() => {
                            if (confirm(`Delete subcategory "${s.name}"?`)) void deleteCategory(s.id);
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {movingSub && (
        <PickerSheet
          title={`Move "${movingSub.name}" under…`}
          value={movingSub.parentId ?? ""}
          allowClear={{ label: "Promote to top-level category" }}
          options={parents
            .filter((p) => p.id !== movingSub.id)
            .map((p) => ({ value: p.id, label: p.name }))}
          onSelect={async (newParentId) => {
            await upsertCategory({ ...movingSub, parentId: newParentId || null });
            setMovingSub(null);
          }}
          onClose={() => setMovingSub(null)}
        />
      )}
    </div>
  );

  if (!asModal) return <div className="card">{content}</div>;

  return (
    <div
      className="modal-backdrop picker-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
    >
      <div className="modal-sheet tall wide" role="dialog" aria-modal="true" aria-label="Manage Categories">
        <div className="sheet-handle-wrap">
          <span className="sheet-handle" />
        </div>
        <div className="modal-header">
          <h3>Manage Categories</h3>
          {onClose && (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={20} />
            </button>
          )}
        </div>
        <div className="modal-body">{content}</div>
      </div>
    </div>
  );
}
