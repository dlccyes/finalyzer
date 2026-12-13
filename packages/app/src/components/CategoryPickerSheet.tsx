import { useMemo, useState } from "react";
import { ArrowLeft, Check, Pencil, Plus, Search, X } from "lucide-react";
import type { Category, CategoryKind, FinDb } from "@finalyzer/core";
import { upsertCategory } from "../data/db";

interface CategoryPickerSheetProps {
  db: FinDb;
  kind: CategoryKind;
  value: string;
  onSelect: (categoryId: string) => void;
  onClose: () => void;
  onManage?: () => void;
}

/** Split leading emoji (if present) from the category text for crisp tile display */
export function splitLeadingEmoji(name: string): { emoji: string | null; text: string } {
  const m = name.trim().match(/^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)\s*(.*)$/u);
  if (m && m[2]) return { emoji: m[1], text: m[2] };
  return { emoji: null, text: name.trim() };
}

export function CategoryPickerSheet({
  db,
  kind,
  value,
  onSelect,
  onClose,
  onManage,
}: CategoryPickerSheetProps) {
  const [query, setQuery] = useState("");
  const [drillParentId, setDrillParentId] = useState<string | null>(() => {
    const cur = db.categories.find((c) => c.id === value && !c.deletedAt);
    return cur?.parentId ?? null;
  });
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickName, setQuickName] = useState("");

  const liveCats = useMemo(
    () =>
      db.categories
        .filter((c) => !c.deletedAt && c.type === kind)
        .sort((a, b) => a.order - b.order),
    [db.categories, kind],
  );

  const parents = useMemo(() => liveCats.filter((c) => !c.parentId), [liveCats]);
  const subsByParent = useMemo(() => {
    const map = new Map<string, Category[]>();
    for (const c of liveCats) {
      if (c.parentId) {
        const list = map.get(c.parentId) ?? [];
        list.push(c);
        map.set(c.parentId, list);
      }
    }
    return map;
  }, [liveCats]);

  const drillParent = drillParentId ? parents.find((p) => p.id === drillParentId) ?? null : null;
  const drillSubs = drillParent ? subsByParent.get(drillParent.id) ?? [] : [];

  const searchMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const parentName = new Map(parents.map((p) => [p.id, p.name]));
    return liveCats
      .map((c) => ({
        cat: c,
        fullLabel: c.parentId ? `${parentName.get(c.parentId) ?? ""} › ${c.name}` : c.name,
      }))
      .filter((x) => x.fullLabel.toLowerCase().includes(q));
  }, [query, liveCats, parents]);

  const handleQuickAdd = async () => {
    const name = quickName.trim();
    if (!name) return;
    const created = await upsertCategory({
      type: kind,
      parentId: drillParent ? drillParent.id : null,
      name,
      order: drillParent ? drillSubs.length : parents.length,
    });
    setQuickName("");
    setQuickAddOpen(false);
    onSelect(created.id);
    onClose();
  };

  return (
    <div
      className="modal-backdrop picker-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet picker-sheet" role="dialog" aria-modal="true" aria-label="Pick Category">
        <div className="sheet-handle-wrap">
          <span className="sheet-handle" />
        </div>
        <div className="modal-header">
          <div className="modal-header-left">
            {drillParent && !searchMatches && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setDrillParentId(null);
                  setQuickAddOpen(false);
                }}
                aria-label="Back to categories"
              >
                <ArrowLeft size={19} />
              </button>
            )}
            <h3>
              {drillParent && !searchMatches
                ? drillParent.name
                : kind === "income"
                  ? "Income Category"
                  : "Expense Category"}
            </h3>
          </div>
          <div className="modal-header-actions">
            {onManage && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={onManage}>
                <Pencil size={13} /> Edit
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="picker-search-wrap">
          <div className="search-box">
            <Search size={15} />
            <input
              type="search"
              placeholder="Search category or subcategory…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="modal-body picker-body">
          {searchMatches ? (
            <div className="picker-list">
              {searchMatches.length === 0 ? (
                <p className="muted-sm" style={{ textAlign: "center", padding: "16px 0" }}>
                  No matching categories.
                </p>
              ) : (
                searchMatches.map(({ cat, fullLabel }) => (
                  <button
                    key={cat.id}
                    type="button"
                    className={`picker-row ${cat.id === value ? "selected" : ""}`}
                    onClick={() => {
                      onSelect(cat.id);
                      onClose();
                    }}
                  >
                    <span className="picker-row-main">
                      <span className="picker-row-label">{fullLabel}</span>
                    </span>
                    {cat.id === value && <Check size={17} className="picker-check" />}
                  </button>
                ))
              )}
            </div>
          ) : drillParent ? (
            <div className="picker-cat-grid">
              <button
                type="button"
                className={`cat-tile ${value === drillParent.id ? "selected" : ""}`}
                onClick={() => {
                  onSelect(drillParent.id);
                  onClose();
                }}
              >
                <span className="cat-tile-emoji">{splitLeadingEmoji(drillParent.name).emoji ?? "•"}</span>
                <span className="cat-tile-label">General</span>
                <span className="cat-tile-meta">No subcategory</span>
              </button>
              {drillSubs.map((sub) => {
                const { emoji, text } = splitLeadingEmoji(sub.name);
                return (
                  <button
                    key={sub.id}
                    type="button"
                    className={`cat-tile ${value === sub.id ? "selected" : ""}`}
                    onClick={() => {
                      onSelect(sub.id);
                      onClose();
                    }}
                  >
                    {emoji && <span className="cat-tile-emoji">{emoji}</span>}
                    <span className="cat-tile-label">{text}</span>
                  </button>
                );
              })}
              <button
                type="button"
                className="cat-tile add-tile"
                onClick={() => setQuickAddOpen((v) => !v)}
              >
                <Plus size={18} />
                <span className="cat-tile-label">New Sub</span>
              </button>
            </div>
          ) : (
            <div className="picker-cat-grid">
              {parents.map((p) => {
                const subs = subsByParent.get(p.id) ?? [];
                const { emoji, text } = splitLeadingEmoji(p.name);
                const isSelected = value === p.id || subs.some((s) => s.id === value);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`cat-tile ${isSelected ? "selected" : ""}`}
                    onClick={() => {
                      if (subs.length > 0) {
                        setDrillParentId(p.id);
                      } else {
                        onSelect(p.id);
                        onClose();
                      }
                    }}
                  >
                    <span className="cat-tile-emoji">{emoji ?? "🏷️"}</span>
                    <span className="cat-tile-label">{text}</span>
                    {subs.length > 0 && (
                      <span className="cat-tile-meta">{subs.length} sub ›</span>
                    )}
                  </button>
                );
              })}
              <button
                type="button"
                className="cat-tile add-tile"
                onClick={() => setQuickAddOpen((v) => !v)}
              >
                <Plus size={18} />
                <span className="cat-tile-label">New Cat</span>
              </button>
            </div>
          )}

          {quickAddOpen && (
            <div className="quick-add-box">
              <input
                type="text"
                autoFocus
                placeholder={drillParent ? `New subcategory under ${drillParent.name}` : "New category (e.g. ☕ Coffee)"}
                value={quickName}
                onChange={(e) => setQuickName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleQuickAdd();
                }}
              />
              <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleQuickAdd()}>
                Add &amp; Select
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
