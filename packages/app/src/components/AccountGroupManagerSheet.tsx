import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Edit2, Plus, Trash2, X } from "lucide-react";
import type { AssetGroup, AssetGroupType, FinDb } from "@finalyzer/core";
import { deleteAssetGroup, reorderAssetGroups, upsertAssetGroup } from "../data/db";
import { ASSET_GROUP_TYPES, groupTypeIcon } from "./AccountPickerSheet";
import { PickerSheet } from "./PickerSheet";

interface AccountGroupManagerSheetProps {
  db: FinDb;
  onClose: () => void;
}

export function AccountGroupManagerSheet({ db, onClose }: AccountGroupManagerSheetProps) {
  const groups = useMemo(
    () => db.assetGroups.filter((g) => !g.deletedAt).sort((a, b) => a.order - b.order),
    [db.assetGroups],
  );
  const liveAccounts = useMemo(
    () => db.accounts.filter((a) => !a.deletedAt && a.status !== "deleted"),
    [db.accounts],
  );

  const [editing, setEditing] = useState<AssetGroup | "new" | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState<AssetGroupType>("bank");
  const [deletingGroup, setDeletingGroup] = useState<AssetGroup | null>(null);

  const openEditor = (g: AssetGroup | "new") => {
    if (g === "new") {
      setEditing("new");
      setName("");
      setType("bank");
    } else {
      setEditing(g);
      setName(g.name);
      setType(g.type);
    }
  };

  const handleSave = async () => {
    if (!name.trim()) return;
    await upsertAssetGroup({
      id: editing === "new" ? undefined : editing?.id,
      name: name.trim(),
      type,
      order: editing === "new" ? groups.length : (editing?.order ?? 0),
    });
    setEditing(null);
  };

  const moveGroup = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= groups.length) return;
    const ids = groups.map((g) => g.id);
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    await reorderAssetGroups(ids);
  };

  const handleDeleteClick = async (g: AssetGroup) => {
    const count = liveAccounts.filter((a) => a.groupId === g.id).length;
    if (count === 0) {
      if (confirm(`Delete account type "${g.name}"?`)) {
        await deleteAssetGroup(g.id);
      }
      return;
    }
    if (groups.length <= 1) {
      alert("Create another account type before deleting the last one.");
      return;
    }
    setDeletingGroup(g);
  };

  return (
    <div
      className="modal-backdrop picker-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet tall" role="dialog" aria-modal="true" aria-label="Manage Account Types">
        <div className="sheet-handle-wrap">
          <span className="sheet-handle" />
        </div>
        <div className="modal-header">
          <h3>Account Types (Groups)</h3>
          <div className="modal-header-actions">
            <button type="button" className="btn btn-sm btn-primary" onClick={() => openEditor("new")}>
              <Plus size={14} /> Add Type
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="modal-body">
          {editing && (
            <div className="inline-editor-card">
              <div className="group-head">
                <strong>{editing === "new" ? "New Account Type" : `Edit "${editing.name}"`}</strong>
                <button type="button" className="icon-btn" onClick={() => setEditing(null)}>
                  <X size={16} />
                </button>
              </div>
              <div className="field-row">
                <label>Group Name</label>
                <input
                  type="text"
                  autoFocus
                  placeholder="e.g. Savings, Credit Cards, Brokerage"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="field-row" style={{ marginTop: 8 }}>
                <label>Behavior Type</label>
                <div className="picker-tile-grid">
                  {ASSET_GROUP_TYPES.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      className={`picker-tile ${type === t.value ? "selected" : ""}`}
                      onClick={() => setType(t.value)}
                    >
                      <span className="picker-tile-icon">{groupTypeIcon(t.value)}</span>
                      <span className="picker-tile-label">{t.label}</span>
                      <span className="picker-tile-sub">{t.desc}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="btn-row" style={{ justifyContent: "flex-end", marginTop: 10 }}>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(null)}>
                  Cancel
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleSave()}>
                  Save Type
                </button>
              </div>
            </div>
          )}

          <div className="cat-mgr-list">
            {groups.map((g, idx) => {
              const accCount = liveAccounts.filter((a) => a.groupId === g.id).length;
              const typeMeta = ASSET_GROUP_TYPES.find((t) => t.value === g.type);
              return (
                <div key={g.id} className="cat-mgr-card">
                  <div className="cat-mgr-row">
                    <div className="picker-row-icon">{groupTypeIcon(g.type)}</div>
                    <div className="cat-mgr-title" style={{ flex: 1 }}>
                      <strong>{g.name}</strong>
                      <span className="muted-sm">
                        {typeMeta?.label ?? g.type} · {accCount} account{accCount === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div className="mgr-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={idx === 0}
                        onClick={() => void moveGroup(idx, -1)}
                        title="Move up"
                      >
                        <ArrowUp size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={idx === groups.length - 1}
                        onClick={() => void moveGroup(idx, 1)}
                        title="Move down"
                      >
                        <ArrowDown size={15} />
                      </button>
                      <button type="button" className="icon-btn" onClick={() => openEditor(g)} title="Edit">
                        <Edit2 size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        onClick={() => void handleDeleteClick(g)}
                        title="Delete"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {deletingGroup && (
        <PickerSheet
          title={`Move accounts from "${deletingGroup.name}" to…`}
          value=""
          options={groups
            .filter((g) => g.id !== deletingGroup.id)
            .map((g) => ({
              value: g.id,
              label: g.name,
              subtitle: ASSET_GROUP_TYPES.find((t) => t.value === g.type)?.label,
              icon: groupTypeIcon(g.type),
            }))}
          onSelect={async (targetGroupId) => {
            await deleteAssetGroup(deletingGroup.id, targetGroupId);
            setDeletingGroup(null);
          }}
          onClose={() => setDeletingGroup(null)}
        />
      )}
    </div>
  );
}
