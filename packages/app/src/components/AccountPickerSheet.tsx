import { useMemo, useState } from "react";
import {
  Banknote,
  Building2,
  Check,
  ChevronRight,
  CircleDollarSign,
  CreditCard,
  Landmark,
  LineChart,
  Pencil,
  Search,
  Wallet,
  X,
} from "lucide-react";
import { computeBalances, type AssetGroupType, type FinDb } from "@finalyzer/core";
import { usd } from "../utils/format";
import { useBackHandler } from "../utils/backStack";

export function groupTypeIcon(type?: AssetGroupType) {
  switch (type) {
    case "cash":
      return <Banknote size={15} />;
    case "bank":
      return <Landmark size={15} />;
    case "credit":
      return <CreditCard size={15} />;
    case "debit":
      return <Wallet size={15} />;
    case "investment":
      return <LineChart size={15} />;
    case "loan":
      return <Building2 size={15} />;
    default:
      return <CircleDollarSign size={15} />;
  }
}

export const ASSET_GROUP_TYPES: Array<{ value: AssetGroupType; label: string; desc: string }> = [
  { value: "cash", label: "Cash", desc: "Wallet & cash" },
  { value: "credit", label: "Credit Card", desc: "Credit cards" },
  { value: "debit", label: "Debit Card", desc: "Rolls into linked bank" },
  { value: "bank", label: "Bank", desc: "Checking & savings" },
  { value: "investment", label: "Investment", desc: "Brokerage & retirement" },
  { value: "loan", label: "Loan", desc: "Loans & credit lines" },
  { value: "other", label: "Other", desc: "Virtual / gift / misc" },
];

interface AccountPickerSheetProps {
  db: FinDb;
  title?: string;
  value?: string;
  selectedIds?: string[];
  excludeId?: string;
  includeHidden?: boolean;
  allowClear?: { label: string };
  onSelect?: (accountId: string) => void;
  onToggle?: (accountId: string) => void;
  onClose: () => void;
  onManage?: () => void;
}

export function AccountPickerSheet({
  db,
  title = "Accounts",
  value = "",
  selectedIds,
  excludeId,
  includeHidden = false,
  allowClear,
  onSelect,
  onToggle,
  onClose,
  onManage,
}: AccountPickerSheetProps) {
  useBackHandler(onClose);

  const isMulti = Boolean(selectedIds && onToggle);
  const selectedSet = useMemo(
    () => new Set(isMulti ? selectedIds : value ? [value] : []),
    [isMulti, selectedIds, value],
  );

  const balances = useMemo(
    () => computeBalances(db, includeHidden || isMulti),
    [db, includeHidden, isMulti],
  );
  const groups = useMemo(
    () => db.assetGroups.filter((g) => !g.deletedAt).sort((a, b) => a.order - b.order),
    [db.assetGroups],
  );

  const items = useMemo(
    () =>
      balances.items.filter(
        (i) =>
          i.account.status !== "deleted" &&
          i.account.id !== excludeId &&
          (includeHidden || i.account.status === "active" || selectedSet.has(i.account.id)),
      ),
    [balances, excludeId, includeHidden, selectedSet],
  );

  const groupsWithItems = useMemo(() => {
    const byGrp = new Map<string, typeof items>();
    for (const it of items) {
      const gid = it.account.groupId;
      const list = byGrp.get(gid) ?? [];
      list.push(it);
      byGrp.set(gid, list);
    }
    return groups
      .filter((g) => (byGrp.get(g.id)?.length ?? 0) > 0)
      .map((g) => ({ group: g, accounts: byGrp.get(g.id)! }));
  }, [groups, items]);

  const [activeGroupId, setActiveGroupId] = useState<string>(() => {
    const cur = items.find((i) => selectedSet.has(i.account.id));
    if (cur) return cur.account.groupId;
    return groupsWithItems[0]?.group.id ?? "";
  });
  const [query, setQuery] = useState("");

  const handlePick = (id: string) => {
    if (isMulti) {
      onToggle?.(id);
    } else {
      onSelect?.(id);
      onClose();
    }
  };

  const activeEntry =
    groupsWithItems.find((g) => g.group.id === activeGroupId) ?? groupsWithItems[0] ?? null;

  const searchMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    return items.filter((i) =>
      [i.account.name, i.group?.name, i.currency?.iso].filter(Boolean).join(" ").toLowerCase().includes(q),
    );
  }, [query, items]);

  return (
    <div
      className="modal-backdrop picker-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet split-picker-sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="split-picker-bar">
          <strong>{title}</strong>
          <div className="modal-header-actions">
            {isMulti && (
              <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>
                Done ({selectedSet.size})
              </button>
            )}
            {allowClear && !isMulti && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  onSelect?.("");
                  onClose();
                }}
              >
                {allowClear.label}
              </button>
            )}
            {onManage && (
              <button type="button" className="icon-btn" onClick={onManage} title="Manage accounts & groups">
                <Pencil size={17} />
              </button>
            )}
            {!isMulti && (
              <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
                <X size={20} />
              </button>
            )}
          </div>
        </div>

        <div className="picker-search-wrap" style={{ paddingBottom: 8 }}>
          <div className="search-box">
            <Search size={14} />
            <input
              type="search"
              placeholder="Search accounts…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        {searchMatches ? (
          <div className="modal-body picker-body">
            <div className="picker-list">
              {searchMatches.map((it) => {
                const isSel = selectedSet.has(it.account.id);
                return (
                  <button
                    key={it.account.id}
                    type="button"
                    className={`picker-row ${isSel ? "selected" : ""}`}
                    onClick={() => handlePick(it.account.id)}
                  >
                    <span className="picker-row-icon">{groupTypeIcon(it.group?.type)}</span>
                    <span className="picker-row-main">
                      <span className="picker-row-label">{it.account.name}</span>
                      <span className="picker-row-sub">
                        {it.isDebitRolled
                          ? `Debit → ${it.linkedAccountName ?? "Bank"}`
                          : it.group?.name}
                      </span>
                    </span>
                    {(() => {
                      const balMain = it.isDebitRolled ? it.linkedBalanceMain : it.balanceMain;
                      if (balMain === undefined) return null;
                      return (
                        <span className={`picker-row-right mono ${balMain < 0 ? "amt-exp" : "muted-sm"}`}>
                          {usd(balMain)}
                        </span>
                      );
                    })()}
                    {isSel && <Check size={16} className="picker-check" />}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          /* Realbyte Money Manager 2-column split panel: Left = Account Groups, Right = Accounts */
          <div className="split-pane">
            <div className="split-col split-left">
              {groupsWithItems.map(({ group, accounts }) => {
                const isActive = activeEntry?.group.id === group.id;
                const selCount = accounts.filter((a) => selectedSet.has(a.account.id)).length;
                return (
                  <button
                    key={group.id}
                    type="button"
                    className={`split-item ${isActive ? "active" : ""} ${selCount > 0 ? "has-sel" : ""}`}
                    onClick={() => setActiveGroupId(group.id)}
                  >
                    <span className="split-item-label">{group.name}</span>
                    {isMulti && selCount > 0 && <span className="split-sel-count">{selCount}</span>}
                    <ChevronRight size={15} className="split-chev" />
                  </button>
                );
              })}
            </div>

            <div className="split-col split-right">
              {activeEntry?.accounts.map((it) => {
                const curIso = it.currency?.iso ?? db.settings.mainCurrencyIso;
                const isSel = selectedSet.has(it.account.id);
                return (
                  <button
                    key={it.account.id}
                    type="button"
                    className={`split-item split-acc-item ${isSel ? "selected" : ""}`}
                    onClick={() => handlePick(it.account.id)}
                  >
                    <span className="split-acc-main">
                      <span className="split-item-label">{it.account.name}</span>
                      <span className="muted-sm mono">
                        {it.isDebitRolled
                          ? (() => {
                              const linkedIso = it.linkedCurrency?.iso ?? db.settings.mainCurrencyIso;
                              const linkedBalText =
                                it.linkedBalance !== undefined && it.linkedBalanceMain !== undefined
                                  ? linkedIso !== db.settings.mainCurrencyIso
                                    ? ` · ${it.linkedBalance.toLocaleString("en-US")} ${linkedIso}`
                                    : ` · ${usd(it.linkedBalanceMain, 0)}`
                                  : "";
                              return `→ ${it.linkedAccountName ?? "Bank"}${linkedBalText}`;
                            })()
                          : curIso !== db.settings.mainCurrencyIso
                            ? `${it.balance.toLocaleString("en-US")} ${curIso}`
                            : usd(it.balanceMain, 0)}
                      </span>
                    </span>
                    {isSel && <Check size={15} className="picker-check" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
