import { useMemo, useState } from "react";
import { ChevronRight, Plus, Trash2, X } from "lucide-react";
import { newId, todayIso, type FinDb, type SmoothingRule } from "@finalyzer/core";
import { saveSettings } from "../data/db";
import { PickerField } from "./PickerSheet";
import { CategoryPickerSheet } from "./CategoryPickerSheet";
import { useBackHandler } from "../utils/backStack";

interface SmoothingRulesSheetProps {
  db: FinDb;
  onClose: () => void;
  onToast?: (msg: string) => void;
}

export function SmoothingRulesSheet({ db, onClose, onToast }: SmoothingRulesSheetProps) {
  const [editing, setEditing] = useState<SmoothingRule | "new" | null>(null);
  const [label, setLabel] = useState("");
  const [selectedCatId, setSelectedCatId] = useState("");
  const [fallbackSubName, setFallbackSubName] = useState("");
  const [matchStart, setMatchStart] = useState("");
  const [matchEnd, setMatchEnd] = useState("");
  const [fromMonth, setFromMonth] = useState("");
  const [toMonth, setToMonth] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [catPickerOpen, setCatPickerOpen] = useState(false);

  useBackHandler(onClose);
  useBackHandler(() => setEditing(null), Boolean(editing));

  const expenseCats = useMemo(
    () => db.categories.filter((c) => !c.deletedAt && c.type === "expense"),
    [db.categories],
  );
  const catById = useMemo(() => new Map(expenseCats.map((c) => [c.id, c])), [expenseCats]);

  const findCatIdBySubName = (name: string): string => {
    const needle = name.trim().toLowerCase();
    if (!needle) return "";
    // Prefer matching a subcategory first, then top-level category
    const subMatch = expenseCats.find((c) => c.parentId && c.name.trim().toLowerCase() === needle);
    if (subMatch) return subMatch.id;
    const parentMatch = expenseCats.find((c) => !c.parentId && c.name.trim().toLowerCase() === needle);
    return parentMatch?.id ?? "";
  };

  const formatCatLabel = (catId: string, fallback = ""): string => {
    const c = catById.get(catId);
    if (!c) return fallback;
    const p = c.parentId ? catById.get(c.parentId) : undefined;
    return p ? `${p.name} › ${c.name}` : c.name;
  };

  const openEditor = (rule: SmoothingRule | "new") => {
    if (rule === "new") {
      const yr = todayIso().slice(0, 4);
      setEditing("new");
      setLabel("");
      setSelectedCatId("");
      setFallbackSubName("");
      setMatchStart(`${yr}-01-01`);
      setMatchEnd(`${yr}-12-31`);
      setFromMonth(`${yr}-01`);
      setToMonth(`${yr}-12`);
      setEnabled(true);
    } else {
      setEditing(rule);
      setLabel(rule.label);
      setSelectedCatId(findCatIdBySubName(rule.subcategory));
      setFallbackSubName(rule.subcategory);
      setMatchStart(rule.matchStart);
      setMatchEnd(rule.matchEnd);
      setFromMonth(rule.fromMonth);
      setToMonth(rule.toMonth);
      setEnabled(rule.enabled);
    }
  };

  const saveRule = async () => {
    const chosenCat = selectedCatId ? catById.get(selectedCatId) : undefined;
    const subName = chosenCat ? chosenCat.name : fallbackSubName.trim();
    if (!label.trim() || !subName || !matchStart || !matchEnd || !fromMonth || !toMonth) return;

    const existing = db.settings.smoothingRules;
    const nextRule: SmoothingRule = {
      id: editing === "new" || !editing ? newId("sm") : editing.id,
      label: label.trim(),
      subcategory: subName,
      matchStart,
      matchEnd,
      fromMonth,
      toMonth,
      enabled,
    };

    const nextRules =
      editing === "new" || !editing
        ? [...existing, nextRule]
        : existing.map((r) => (r.id === nextRule.id ? nextRule : r));

    await saveSettings({ smoothingRules: nextRules }, { markDirty: true, touchSettings: true });
    setEditing(null);
    onToast?.(editing === "new" ? "Added smoothing rule" : "Updated smoothing rule");
  };

  const deleteRule = async (rule: SmoothingRule) => {
    if (!confirm(`Delete smoothing rule "${rule.label}"?`)) return;
    await saveSettings(
      { smoothingRules: db.settings.smoothingRules.filter((x) => x.id !== rule.id) },
      { markDirty: true, touchSettings: true },
    );
    setEditing(null);
    onToast?.("Deleted smoothing rule");
  };

  const rules = db.settings.smoothingRules;
  const pickedCatLabel = formatCatLabel(selectedCatId, fallbackSubName);

  return (
    <div
      className="modal-backdrop picker-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet tall" role="dialog" aria-modal="true" aria-label="Expense Smoothing Rules">
        <div className="sheet-handle-wrap"><span className="sheet-handle" /></div>
        <div className="modal-header">
          <h3>Expense Smoothing Rules</h3>
          <div className="modal-header-actions">
            {!editing && (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => openEditor("new")}>
                <Plus size={14} /> Add Rule
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="modal-body">
          {editing ? (
            <div className="stack-form">
              <div className="section-head" style={{ marginBottom: 4 }}>
                <strong>{editing === "new" ? "New Smoothing Rule" : "Edit Smoothing Rule"}</strong>
                {editing !== "new" && (
                  <button
                    type="button"
                    className="icon-btn danger"
                    aria-label="Delete rule"
                    onClick={() => void deleteRule(editing)}
                  >
                    <Trash2 size={17} />
                  </button>
                )}
              </div>

              <div className="field-row">
                <label>Rule Label</label>
                <input
                  type="text"
                  placeholder="e.g. Car payments"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                />
              </div>

              <PickerField
                label="Category / Subcategory"
                valueLabel={pickedCatLabel}
                placeholder="Select expense subcategory"
                onClick={() => setCatPickerOpen(true)}
              />

              <div className="field-grid-2">
                <div className="field-row">
                  <label>Match From</label>
                  <input type="date" value={matchStart} onChange={(e) => setMatchStart(e.target.value)} />
                </div>
                <div className="field-row">
                  <label>Match To</label>
                  <input type="date" value={matchEnd} onChange={(e) => setMatchEnd(e.target.value)} />
                </div>
              </div>

              <div className="field-grid-2">
                <div className="field-row">
                  <label>Spread From (Month)</label>
                  <input type="month" value={fromMonth} onChange={(e) => setFromMonth(e.target.value)} />
                </div>
                <div className="field-row">
                  <label>Spread To (Month)</label>
                  <input type="month" value={toMonth} onChange={(e) => setToMonth(e.target.value)} />
                </div>
              </div>

              <label className="inline-check">
                <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                <span>Rule enabled (toggleable in Stats)</span>
              </label>

              <div className="modal-footer-row">
                <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!label.trim() || (!selectedCatId && !fallbackSubName.trim())}
                  onClick={() => void saveRule()}
                >
                  Save Rule
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="muted-sm">
                Spread lumpy expenses (like car payments or annual insurance) evenly across months when smoothing is enabled in <strong>Stats</strong>. Tap any rule to edit.
              </p>

              {rules.length === 0 ? (
                <div className="empty-card" style={{ padding: 20 }}>
                  <p className="muted-sm">No smoothing rules yet. Tap <strong>+ Add Rule</strong> to create one.</p>
                </div>
              ) : (
                <div className="settings-nav-list">
                  {rules.map((r) => {
                    const catDisplay = formatCatLabel(findCatIdBySubName(r.subcategory), r.subcategory);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        className="settings-nav-row"
                        onClick={() => openEditor(r)}
                      >
                        <span className="settings-nav-text">
                          <strong>
                            {r.label}{" "}
                            {!r.enabled && <span className="badge">Disabled</span>}
                          </strong>
                          <span className="muted-sm">
                            {catDisplay} · match {r.matchStart}..{r.matchEnd}
                          </span>
                          <span className="muted-sm">
                            Spread across {r.fromMonth} → {r.toMonth}
                          </span>
                        </span>
                        <ChevronRight size={17} className="picker-trigger-chev" />
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {catPickerOpen && (
        <CategoryPickerSheet
          db={db}
          kind="expense"
          value={selectedCatId}
          onSelect={(catId) => {
            setSelectedCatId(catId);
            const c = catById.get(catId);
            if (c) setFallbackSubName(c.name);
          }}
          onClose={() => setCatPickerOpen(false)}
        />
      )}
    </div>
  );
}
