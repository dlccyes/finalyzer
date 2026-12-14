import { useMemo, useState } from "react";
import { Check, ChevronRight, Pencil, Plus, Search, X } from "lucide-react";
import type { Category, CategoryKind, FinDb } from "@finalyzer/core";
import { upsertCategory } from "../data/db";
import { useBackHandler } from "../utils/backStack";

interface CategoryPickerSheetProps {
  db: FinDb;
  kind: CategoryKind;
  value: string;
  onSelect: (categoryId: string) => void;
  onClose: () => void;
  onManage?: () => void;
  allowClear?: { label: string };
  onSwitchKind?: () => void;
  /** When true (Search filter mode), shows both "(All)" and "(No subcategory)" options for parent categories */
  filterMode?: boolean;
}

/** Split leading emoji (if present) from the category text */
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
  allowClear,
  onSwitchKind,
  filterMode = false,
}: CategoryPickerSheetProps) {
  useBackHandler(onClose);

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

  const [activeParentId, setActiveParentId] = useState<string>(() => {
    const rawId = value.startsWith("nosub:") ? value.slice(6) : value;
    const cur = liveCats.find((c) => c.id === rawId);
    if (cur?.parentId) return cur.parentId;
    if (cur) return cur.id;
    return parents.find((p) => (subsByParent.get(p.id)?.length ?? 0) > 0)?.id ?? parents[0]?.id ?? "";
  });
  const [query, setQuery] = useState("");
  const [quickAdd, setQuickAdd] = useState<"parent" | "sub" | null>(null);
  const [quickName, setQuickName] = useState("");

  const activeParent = parents.find((p) => p.id === activeParentId) ?? parents[0] ?? null;
  const activeSubs = activeParent ? subsByParent.get(activeParent.id) ?? [] : [];

  const searchMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const parentName = new Map(parents.map((p) => [p.id, p.name]));
    const rows: Array<{ key: string; valueId: string; fullLabel: string }> = [];
    for (const c of liveCats) {
      if (!c.parentId) {
        const hasSubs = (subsByParent.get(c.id)?.length ?? 0) > 0;
        rows.push({
          key: c.id,
          valueId: c.id,
          fullLabel: filterMode && hasSubs ? `${c.name} (All)` : c.name,
        });
        if (filterMode && hasSubs) {
          rows.push({
            key: `nosub:${c.id}`,
            valueId: `nosub:${c.id}`,
            fullLabel: `${c.name} (No subcategory)`,
          });
        }
      } else {
        rows.push({
          key: c.id,
          valueId: c.id,
          fullLabel: `${parentName.get(c.parentId) ?? ""} › ${c.name}`,
        });
      }
    }
    return rows.filter((x) => x.fullLabel.toLowerCase().includes(q));
  }, [query, liveCats, parents, subsByParent, filterMode]);

  const handleQuickAdd = async () => {
    const name = quickName.trim();
    if (!name) return;
    const isSub = quickAdd === "sub" && activeParent;
    const created = await upsertCategory({
      type: kind,
      parentId: isSub ? activeParent.id : null,
      name,
      order: isSub ? activeSubs.length : parents.length,
    });
    setQuickName("");
    setQuickAdd(null);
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
      <div className="modal-sheet split-picker-sheet" role="dialog" aria-modal="true" aria-label="Category">
        <div className="split-picker-bar">
          <strong>{kind === "income" ? "Income Category" : "Category"}</strong>
          <div className="modal-header-actions">
            {onSwitchKind && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={onSwitchKind}>
                {kind === "expense" ? "Income" : "Expense"}
              </button>
            )}
            {allowClear && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  onSelect("");
                  onClose();
                }}
              >
                {allowClear.label}
              </button>
            )}
            {onManage && (
              <button type="button" className="icon-btn" onClick={onManage} title="Manage categories">
                <Pencil size={17} />
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="picker-search-wrap" style={{ paddingBottom: 8 }}>
          <div className="search-box">
            <Search size={14} />
            <input
              type="search"
              placeholder="Search categories…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        {searchMatches ? (
          <div className="modal-body picker-body">
            <div className="picker-list">
              {searchMatches.length === 0 ? (
                <p className="muted-sm" style={{ textAlign: "center", padding: 16 }}>
                  No matching categories.
                </p>
              ) : (
                searchMatches.map(({ key, valueId, fullLabel }) => (
                  <button
                    key={key}
                    type="button"
                    className={`picker-row ${valueId === value ? "selected" : ""}`}
                    onClick={() => {
                      onSelect(valueId);
                      onClose();
                    }}
                  >
                    <span className="picker-row-main">
                      <span className="picker-row-label">{fullLabel}</span>
                    </span>
                    {valueId === value && <Check size={16} className="picker-check" />}
                  </button>
                ))
              )}
            </div>
          </div>
        ) : (
          /* Realbyte Money Manager 2-column split panel: Left = Categories, Right = Subcategories */
          <div className="split-pane">
            <div className="split-col split-left">
              {parents.map((p) => {
                const subs = subsByParent.get(p.id) ?? [];
                const isActive = activeParent?.id === p.id;
                const isSelected =
                  value === p.id || value === `nosub:${p.id}` || subs.some((s) => s.id === value);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`split-item ${isActive ? "active" : ""} ${isSelected ? "has-sel" : ""}`}
                    onClick={() => {
                      if (subs.length === 0) {
                        onSelect(p.id);
                        onClose();
                      } else {
                        setActiveParentId(p.id);
                        setQuickAdd(null);
                      }
                    }}
                  >
                    <span className="split-item-label">{p.name}</span>
                    {subs.length > 0 && <ChevronRight size={15} className="split-chev" />}
                  </button>
                );
              })}
              <button
                type="button"
                className="split-item split-add"
                onClick={() => setQuickAdd((q) => (q === "parent" ? null : "parent"))}
              >
                <Plus size={14} /> <span>New category</span>
              </button>
            </div>

            <div className="split-col split-right">
              {activeParent && (
                <>
                  <button
                    type="button"
                    className={`split-item ${value === activeParent.id ? "selected" : ""}`}
                    onClick={() => {
                      onSelect(activeParent.id);
                      onClose();
                    }}
                  >
                    <span className="split-item-label">
                      {activeParent.name}{" "}
                      <span className="muted-sm">{filterMode ? "(All)" : "(General)"}</span>
                    </span>
                    {value === activeParent.id && <Check size={15} className="picker-check" />}
                  </button>
                  {filterMode && activeSubs.length > 0 && (
                    <button
                      type="button"
                      className={`split-item ${value === `nosub:${activeParent.id}` ? "selected" : ""}`}
                      onClick={() => {
                        onSelect(`nosub:${activeParent.id}`);
                        onClose();
                      }}
                    >
                      <span className="split-item-label">
                        {activeParent.name} <span className="muted-sm">(No subcategory)</span>
                      </span>
                      {value === `nosub:${activeParent.id}` && <Check size={15} className="picker-check" />}
                    </button>
                  )}
                  {activeSubs.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`split-item ${value === s.id ? "selected" : ""}`}
                      onClick={() => {
                        onSelect(s.id);
                        onClose();
                      }}
                    >
                      <span className="split-item-label">{s.name}</span>
                      {value === s.id && <Check size={15} className="picker-check" />}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="split-item split-add"
                    onClick={() => setQuickAdd((q) => (q === "sub" ? null : "sub"))}
                  >
                    <Plus size={14} /> <span>New subcategory</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {quickAdd && (
          <div className="quick-add-box" style={{ padding: "10px 14px" }}>
            <input
              type="text"
              autoFocus
              placeholder={
                quickAdd === "sub" && activeParent
                  ? `New subcategory under ${activeParent.name}`
                  : "New category (e.g. ☕ Coffee)"
              }
              value={quickName}
              onChange={(e) => setQuickName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleQuickAdd();
              }}
            />
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleQuickAdd()}>
              Add
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
