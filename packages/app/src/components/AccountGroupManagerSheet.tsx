import { useMemo, useState } from "react";
import { ArrowUpDown, Check, Edit2, Eye, EyeOff, GripVertical, Plus, Trash2, User, X } from "lucide-react";
import {
  resolveAccountOwner,
  resolveCreditCardCatalog,
  resolveOwners,
  type Account,
  type AssetGroup,
  type AssetGroupType,
  type FinDb,
} from "@finalyzer/core";
import {
  deleteAccount,
  deleteAssetGroup,
  reorderAccounts,
  reorderAssetGroups,
  upsertAccount,
  upsertAssetGroup,
} from "../data/db";
import { AccountPickerSheet, ASSET_GROUP_TYPES, groupTypeIcon } from "./AccountPickerSheet";
import { OwnerManagerSheet } from "./OwnerManagerSheet";
import { PickerField, PickerSheet, PillSelector } from "./PickerSheet";
import { useBackHandler } from "../utils/backStack";
import { useDragReorder } from "../utils/useDragReorder";

interface AccountGroupManagerSheetProps {
  db: FinDb;
  initialTab?: "accounts" | "groups";
  onClose: () => void;
}

export function AccountGroupManagerSheet({
  db,
  initialTab = "accounts",
  onClose,
}: AccountGroupManagerSheetProps) {
  useBackHandler(onClose);

  const [tab, setTab] = useState<"accounts" | "groups">(initialTab);
  const [reorderMode, setReorderMode] = useState(false);
  const dnd = useDragReorder();
  useBackHandler(() => setReorderMode(false), reorderMode);

  const groups = useMemo(
    () => db.assetGroups.filter((g) => !g.deletedAt).sort((a, b) => a.order - b.order),
    [db.assetGroups],
  );
  const currencies = useMemo(
    () => db.currencies.filter((c) => !c.deletedAt).sort((a, b) => a.order - b.order),
    [db.currencies],
  );
  const accounts = useMemo(
    () => db.accounts.filter((a) => !a.deletedAt && a.status !== "deleted").sort((a, b) => a.order - b.order),
    [db.accounts],
  );
  const creditCards = useMemo(
    () => resolveCreditCardCatalog(db.creditCards),
    [db.creditCards],
  );
  const owners = useMemo(() => resolveOwners(db), [db]);
  const primaryOwner = owners[0];

  // Account editor state
  const [editingAcc, setEditingAcc] = useState<Account | "new" | null>(null);
  const [accName, setAccName] = useState("");
  const [accGroupId, setAccGroupId] = useState("");
  const [accCurId, setAccCurId] = useState("");
  const [accOwnerId, setAccOwnerId] = useState("");
  const [accStatus, setAccStatus] = useState<"active" | "hidden">("active");
  const [accLinkedId, setAccLinkedId] = useState("");
  const [accCreditCardId, setAccCreditCardId] = useState("");
  const [accStartDate, setAccStartDate] = useState("");
  const [accOpening, setAccOpening] = useState("0");
  const [accMemo, setAccMemo] = useState("");
  const [accSubPicker, setAccSubPicker] = useState<"group" | "currency" | "owner" | "manageOwners" | "linked" | "creditCard" | null>(null);

  // Group editor state (simplified: Name + Icon/Category + Debit roll-up toggle — no confusing 2-layer jargon)
  const [editingGrp, setEditingGrp] = useState<AssetGroup | "new" | null>(null);
  const [grpName, setGrpName] = useState("");
  const [grpType, setGrpType] = useState<AssetGroupType>("bank");
  const [deletingGroup, setDeletingGroup] = useState<AssetGroup | null>(null);

  const openAccountEditor = (a: Account | "new", defaultGroupId?: string) => {
    if (a === "new") {
      setEditingAcc("new");
      setAccName("");
      setAccGroupId(defaultGroupId ?? groups[0]?.id ?? "");
      setAccCurId(currencies[0]?.id ?? "");
      setAccOwnerId(primaryOwner.id);
      setAccStatus("active");
      setAccLinkedId("");
      setAccCreditCardId("");
      setAccStartDate("");
      setAccOpening("0");
      setAccMemo("");
    } else {
      setEditingAcc(a);
      setAccName(a.name);
      setAccGroupId(a.groupId);
      setAccCurId(a.currencyId);
      setAccOwnerId(resolveAccountOwner(a, owners).id);
      setAccStatus(a.status === "hidden" ? "hidden" : "active");
      setAccLinkedId(a.linkedAccountId ?? "");
      setAccCreditCardId(a.creditCardId ?? "");
      setAccStartDate(a.startDate ?? "");
      setAccOpening(String(a.openingBalance || 0));
      setAccMemo(a.memo ?? "");
    }
  };

  const saveAccount = async () => {
    if (!accName.trim() || !accGroupId || !accCurId) return;
    await upsertAccount({
      id: editingAcc === "new" ? undefined : editingAcc?.id,
      name: accName.trim(),
      groupId: accGroupId,
      currencyId: accCurId,
      ownerId: accOwnerId || primaryOwner.id,
      status: accStatus,
      linkedAccountId: accLinkedId || null,
      creditCardId: accCreditCardId || null,
      equityKind: editingAcc === "new" ? undefined : editingAcc?.equityKind,
      startDate: accStartDate.trim() || null,
      openingBalance: Number(accOpening) || 0,
      memo: accMemo.trim(),
      order: editingAcc === "new" ? accounts.length : (editingAcc?.order ?? 0),
    });
    setEditingAcc(null);
  };

  const openGroupEditor = (g: AssetGroup | "new") => {
    if (g === "new") {
      setEditingGrp("new");
      setGrpName("");
      setGrpType("bank");
    } else {
      setEditingGrp(g);
      setGrpName(g.name);
      setGrpType(g.type);
    }
  };

  const saveGroup = async () => {
    if (!grpName.trim()) return;
    await upsertAssetGroup({
      id: editingGrp === "new" ? undefined : editingGrp?.id,
      name: grpName.trim(),
      type: grpType,
      order: editingGrp === "new" ? groups.length : (editingGrp?.order ?? 0),
    });
    setEditingGrp(null);
  };

  const handleDeleteGroup = async (g: AssetGroup) => {
    const count = accounts.filter((a) => a.groupId === g.id).length;
    if (count === 0) {
      if (confirm(`Delete group "${g.name}"?`)) await deleteAssetGroup(g.id);
      return;
    }
    if (groups.length <= 1) {
      alert("Create another account group before deleting the last one.");
      return;
    }
    setDeletingGroup(g);
  };

  const selectedGrp = groups.find((g) => g.id === accGroupId);
  const selectedCur = currencies.find((c) => c.id === accCurId);
  const selectedLinked = accounts.find((a) => a.id === accLinkedId);
  const selectedCreditCard = creditCards.find((c) => c.id === accCreditCardId);

  return (
    <div
      className="modal-backdrop picker-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet tall wide" role="dialog" aria-modal="true" aria-label="Manage Accounts">
        <div className="sheet-handle-wrap">
          <span className="sheet-handle" />
        </div>
        <div className="modal-header">
          <h3>Manage Accounts</h3>
          <div className="modal-header-actions">
            <button
              type="button"
              className={`btn btn-sm ${reorderMode ? "btn-primary" : ""}`}
              onClick={() => setReorderMode((v) => !v)}
            >
              {reorderMode ? <><Check size={14} /> Done</> : <><ArrowUpDown size={14} /> Reorder</>}
            </button>
            {!reorderMode && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => (tab === "accounts" ? openAccountEditor("new") : openGroupEditor("new"))}
              >
                <Plus size={14} /> {tab === "accounts" ? "Add Account" : "Add Group"}
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={20} />
            </button>
          </div>
        </div>

        <div style={{ padding: "10px 14px 0" }}>
          <div className="seg-tabs full-width-2">
            <button type="button" className={tab === "accounts" ? "active" : ""} onClick={() => setTab("accounts")}>
              Accounts ({accounts.length})
            </button>
            <button type="button" className={tab === "groups" ? "active" : ""} onClick={() => setTab("groups")}>
              Account Groups ({groups.length})
            </button>
          </div>
        </div>

        <div className="modal-body">
          {tab === "accounts" ? (
            <>
              {editingAcc && (
                <div className="inline-editor-card">
                  <div className="group-head">
                    <strong>{editingAcc === "new" ? "New Account" : `Edit "${editingAcc.name}"`}</strong>
                    <button type="button" className="icon-btn" onClick={() => setEditingAcc(null)}>
                      <X size={16} />
                    </button>
                  </div>
                  <div className="stack-form">
                    <div className="field-row">
                      <label>Name</label>
                      <input
                        type="text"
                        autoFocus
                        placeholder="e.g. Chase Sapphire, BofA Checking"
                        value={accName}
                        onChange={(e) => setAccName(e.target.value)}
                      />
                    </div>
                    <PickerField
                      label="Account Group"
                      valueLabel={selectedGrp?.name ?? ""}
                      icon={groupTypeIcon(selectedGrp?.type)}
                      onClick={() => setAccSubPicker("group")}
                    />
                    <PickerField
                      label="Currency"
                      valueLabel={selectedCur ? `${selectedCur.iso} (${selectedCur.symbol})` : ""}
                      onClick={() => setAccSubPicker("currency")}
                    />
                    <PickerField
                      label="Owner"
                      valueLabel={(owners.find((o) => o.id === accOwnerId) ?? primaryOwner).name}
                      icon={<User size={15} />}
                      onClick={() => setAccSubPicker("owner")}
                    />
                    <div className="field-grid-2">
                      <div className="field-row">
                        <label>Opening Balance</label>
                        <input type="number" step="0.01" value={accOpening} onChange={(e) => setAccOpening(e.target.value)} />
                      </div>
                      <div className="field-row">
                        <label>Visibility</label>
                        <PillSelector
                          value={accStatus}
                          onChange={setAccStatus}
                          options={[
                            { value: "active", label: "Visible" },
                            { value: "hidden", label: "Hidden" },
                          ]}
                        />
                      </div>
                    </div>
                    {selectedGrp?.type === "credit" && (
                      <>
                        <PickerField
                          label="Underlying Credit Card (for credit tracking)"
                          valueLabel={selectedCreditCard ? `${selectedCreditCard.name} ($${selectedCreditCard.annualFee}/yr)` : ""}
                          placeholder="None"
                          onClick={() => setAccSubPicker("creditCard")}
                        />
                        <div className="field-row">
                          <label>Card Start Date (for member-year credits)</label>
                          <input
                            type="date"
                            value={accStartDate}
                            onChange={(e) => setAccStartDate(e.target.value)}
                          />
                        </div>
                      </>
                    )}
                    <PickerField
                      label="Linked Bank Account (optional, for debit/credit cards)"
                      valueLabel={selectedLinked?.name ?? ""}
                      placeholder="None"
                      onClick={() => setAccSubPicker("linked")}
                    />
                    <div className="field-row">
                      <label>Memo</label>
                      <input type="text" value={accMemo} onChange={(e) => setAccMemo(e.target.value)} />
                    </div>
                    <div className="btn-row" style={{ justifyContent: "flex-end" }}>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditingAcc(null)}>
                        Cancel
                      </button>
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => void saveAccount()}>
                        Save Account
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="cat-mgr-list">
                {groups.map((g) => {
                  const listKey = `mgr-acc:${g.id}`;
                  const baseList = accounts.filter((a) => a.groupId === g.id);
                  const list = dnd.getOrdered(listKey, baseList, (a) => a.id);
                  return (
                    <div key={g.id} className="cat-mgr-card">
                      <div className="cat-mgr-row">
                        <div className="group-head-left">
                          <span className="group-icon">{groupTypeIcon(g.type)}</span>
                          <strong>{g.name}</strong>
                          <span className="muted-sm">({list.length})</span>
                        </div>
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => openAccountEditor("new", g.id)}
                        >
                          <Plus size={13} /> Add
                        </button>
                      </div>
                      {list.length > 0 && (
                        <div className="cat-mgr-subs">
                          {list.map((a) => {
                            const cur = currencies.find((c) => c.id === a.currencyId);
                            return (
                              <div
                                key={a.id}
                                ref={dnd.itemRef(listKey, a.id)}
                                className={`cat-mgr-sub-row ${dnd.isDragging(listKey, a.id) ? "is-dragging" : ""}`}
                                style={dnd.itemStyle(listKey, a.id)}
                              >
                                {reorderMode && baseList.length > 1 && (
                                  <button
                                    type="button"
                                    className="drag-handle"
                                    aria-label={`Drag to reorder ${a.name}`}
                                    onClick={(e) => e.stopPropagation()}
                                    onPointerDown={(e) =>
                                      dnd.startDrag(
                                        listKey,
                                        a.id,
                                        baseList.map((x) => x.id),
                                        (ids) => void reorderAccounts(ids),
                                        e,
                                      )
                                    }
                                  >
                                    <GripVertical size={15} />
                                  </button>
                                )}
                                <div className="cat-mgr-title" style={{ flex: 1 }}>
                                  <span className="sub-name">
                                    {a.name}
                                    {resolveAccountOwner(a, owners).id !== primaryOwner.id && (
                                      <span className="badge">{resolveAccountOwner(a, owners).name}</span>
                                    )}
                                    {a.status === "hidden" && <span className="badge">Hidden</span>}
                                  </span>
                                  <span className="muted-sm">{cur?.iso ?? "USD"}</span>
                                </div>
                                {!reorderMode && (
                                  <div className="mgr-actions">
                                    <button
                                      type="button"
                                      className="icon-btn"
                                      title={a.status === "hidden" ? "Unhide" : "Hide"}
                                      onClick={() =>
                                        void upsertAccount({
                                          ...a,
                                          status: a.status === "hidden" ? "active" : "hidden",
                                        })
                                      }
                                    >
                                      {a.status === "hidden" ? <EyeOff size={14} /> : <Eye size={14} />}
                                    </button>
                                    <button
                                      type="button"
                                      className="icon-btn"
                                      title="Edit"
                                      onClick={() => openAccountEditor(a)}
                                    >
                                      <Edit2 size={14} />
                                    </button>
                                    <button
                                      type="button"
                                      className="icon-btn danger"
                                      title="Delete"
                                      onClick={() => {
                                        if (confirm(`Delete account "${a.name}"?`)) void deleteAccount(a.id);
                                      }}
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              {editingGrp && (
                <div className="inline-editor-card">
                  <div className="group-head">
                    <strong>{editingGrp === "new" ? "New Account Group" : `Edit "${editingGrp.name}"`}</strong>
                    <button type="button" className="icon-btn" onClick={() => setEditingGrp(null)}>
                      <X size={16} />
                    </button>
                  </div>
                  <div className="field-row">
                    <label>Group Name</label>
                    <input
                      type="text"
                      autoFocus
                      placeholder="e.g. Credit Cards, Checking Accounts, Savings"
                      value={grpName}
                      onChange={(e) => setGrpName(e.target.value)}
                    />
                  </div>
                  <div className="field-row" style={{ marginTop: 8 }}>
                    <label>Icon / Kind</label>
                    <PillSelector
                      value={grpType}
                      onChange={setGrpType}
                      options={ASSET_GROUP_TYPES.map((t) => ({
                        value: t.value,
                        label: t.label,
                        icon: groupTypeIcon(t.value),
                      }))}
                    />
                    <span className="muted-sm">
                      Note: only <strong>Debit Card</strong> groups roll card spending into their linked checking account; all other kinds just pick the icon.
                    </span>
                  </div>
                  <div className="btn-row" style={{ justifyContent: "flex-end", marginTop: 10 }}>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditingGrp(null)}>
                      Cancel
                    </button>
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => void saveGroup()}>
                      Save Group
                    </button>
                  </div>
                </div>
              )}

              <div className="cat-mgr-list">
                {dnd.getOrdered("mgr-groups", groups, (g) => g.id).map((g) => {
                  const accCount = accounts.filter((a) => a.groupId === g.id).length;
                  const typeMeta = ASSET_GROUP_TYPES.find((t) => t.value === g.type);
                  return (
                    <div
                      key={g.id}
                      ref={dnd.itemRef("mgr-groups", g.id)}
                      className={`cat-mgr-card ${dnd.isDragging("mgr-groups", g.id) ? "is-dragging" : ""}`}
                      style={dnd.itemStyle("mgr-groups", g.id)}
                    >
                      <div className="cat-mgr-row">
                        {reorderMode && groups.length > 1 && (
                          <button
                            type="button"
                            className="drag-handle"
                            aria-label={`Drag to reorder ${g.name}`}
                            onClick={(e) => e.stopPropagation()}
                            onPointerDown={(e) =>
                              dnd.startDrag(
                                "mgr-groups",
                                g.id,
                                groups.map((x) => x.id),
                                (ids) => void reorderAssetGroups(ids),
                                e,
                              )
                            }
                          >
                            <GripVertical size={16} />
                          </button>
                        )}
                        <div className="picker-row-icon">{groupTypeIcon(g.type)}</div>
                        <div className="cat-mgr-title" style={{ flex: 1 }}>
                          <strong>{g.name}</strong>
                          <span className="muted-sm">
                            {typeMeta?.label ?? g.type} · {accCount} account{accCount === 1 ? "" : "s"}
                            {g.type === "debit" ? " · rolls into linked bank" : ""}
                          </span>
                        </div>
                        {!reorderMode && (
                          <div className="mgr-actions">
                            <button type="button" className="icon-btn" onClick={() => openGroupEditor(g)} title="Edit">
                              <Edit2 size={15} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn danger"
                              onClick={() => void handleDeleteGroup(g)}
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
            </>
          )}
        </div>
      </div>

      {accSubPicker === "group" && (
        <PickerSheet
          title="Account Group"
          value={accGroupId}
          options={groups.map((g) => ({
            value: g.id,
            label: g.name,
            icon: groupTypeIcon(g.type),
          }))}
          onSelect={setAccGroupId}
          onClose={() => setAccSubPicker(null)}
        />
      )}

      {accSubPicker === "currency" && (
        <PickerSheet
          title="Currency"
          value={accCurId}
          options={currencies.map((c) => ({
            value: c.id,
            label: `${c.iso} (${c.symbol})`,
            subtitle: c.name,
            rightText: c.isMain ? "Main" : `×${c.rateToMain}`,
          }))}
          onSelect={setAccCurId}
          onClose={() => setAccSubPicker(null)}
        />
      )}

      {accSubPicker === "owner" && (
        <PickerSheet
          title="Owner"
          value={accOwnerId || primaryOwner.id}
          options={owners.map((o, idx) => ({
            value: o.id,
            label: o.name,
            subtitle: idx === 0 ? "Fallback default owner" : undefined,
            icon: <User size={15} />,
          }))}
          headerAction={{
            label: "Manage Owners",
            onClick: () => setAccSubPicker("manageOwners"),
          }}
          onSelect={setAccOwnerId}
          onClose={() => setAccSubPicker(null)}
        />
      )}

      {accSubPicker === "manageOwners" && (
        <OwnerManagerSheet db={db} onClose={() => setAccSubPicker("owner")} />
      )}

      {accSubPicker === "linked" && (
        <AccountPickerSheet
          db={db}
          title="Linked Bank Account"
          value={accLinkedId}
          excludeId={editingAcc === "new" ? undefined : editingAcc?.id}
          allowClear={{ label: "None" }}
          onSelect={setAccLinkedId}
          onClose={() => setAccSubPicker(null)}
        />
      )}

      {accSubPicker === "creditCard" && (
        <PickerSheet
          title="Underlying Credit Card"
          value={accCreditCardId}
          allowClear={{ label: "None" }}
          options={creditCards.map((c) => ({
            value: c.id,
            label: c.name,
            subtitle: [c.issuer, `${(c.credits ?? []).filter((b) => b.active !== false).length} credit${(c.credits ?? []).filter((b) => b.active !== false).length === 1 ? "" : "s"}`].filter(Boolean).join(" · "),
            rightText: `$${c.annualFee}/yr`,
          }))}
          onSelect={setAccCreditCardId}
          onClose={() => setAccSubPicker(null)}
        />
      )}

      {deletingGroup && (
        <PickerSheet
          title={`Move accounts from "${deletingGroup.name}" to…`}
          value=""
          options={groups
            .filter((g) => g.id !== deletingGroup.id)
            .map((g) => ({
              value: g.id,
              label: g.name,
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
