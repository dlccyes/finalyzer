import { useEffect, useMemo, useState } from "react";
import { X, Trash2, Calculator, ChevronLeft, ChevronRight, Copy, ArrowRightLeft } from "lucide-react";
import {
  addDaysIso,
  evaluateAmountExpression,
  todayIso,
  type FinDb,
  type Transaction,
  type TxType,
} from "@finalyzer/core";
import { deleteTransaction, upsertTransaction } from "../data/db";
import { PickerField } from "./PickerSheet";
import { AccountPickerSheet, groupTypeIcon } from "./AccountPickerSheet";
import { CategoryPickerSheet } from "./CategoryPickerSheet";
import { CategoryManagerPanel } from "./CategoryManagerSheet";
import { AccountGroupManagerSheet } from "./AccountGroupManagerSheet";
import { fmtFullDay } from "../utils/format";

interface TransactionSheetProps {
  db: FinDb;
  initial?: Transaction | null;
  defaultDate?: string;
  defaultAccountId?: string;
  onClose: () => void;
}

const CALC_KEYS = ["7", "8", "9", "/", "4", "5", "6", "*", "1", "2", "3", "-", ".", "0", "⌫", "+"];

export function TransactionSheet({
  db,
  initial,
  defaultDate,
  defaultAccountId,
  onClose,
}: TransactionSheetProps) {
  const activeAccounts = useMemo(
    () => db.accounts.filter((a) => !a.deletedAt && a.status !== "deleted").sort((a, b) => a.order - b.order),
    [db.accounts],
  );
  const groupsById = useMemo(
    () => new Map(db.assetGroups.filter((g) => !g.deletedAt).map((g) => [g.id, g])),
    [db.assetGroups],
  );
  const currenciesById = useMemo(
    () => new Map(db.currencies.filter((c) => !c.deletedAt).map((c) => [c.id, c])),
    [db.currencies],
  );
  const categories = useMemo(
    () => db.categories.filter((c) => !c.deletedAt).sort((a, b) => a.order - b.order),
    [db.categories],
  );
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const [editingId, setEditingId] = useState<string | undefined>(initial?.id);
  const [type, setType] = useState<TxType>(initial?.type ?? "expense");
  const [date, setDate] = useState(initial?.date ?? defaultDate ?? todayIso());
  const [amountExpr, setAmountExpr] = useState(initial ? String(Math.abs(initial.amount)) : "");
  const [isRefund, setIsRefund] = useState(initial ? initial.type === "expense" && initial.amount < 0 : false);
  const [accountId, setAccountId] = useState(initial?.accountId ?? defaultAccountId ?? activeAccounts[0]?.id ?? "");
  const [toAccountId, setToAccountId] = useState(
    initial?.toAccountId ?? activeAccounts.find((a) => a.id !== (initial?.accountId ?? defaultAccountId))?.id ?? "",
  );
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [memo, setMemo] = useState(initial?.memo ?? "");
  const [showKeypad, setShowKeypad] = useState(!initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Native bottom-sheet picker states
  const [picker, setPicker] = useState<"account" | "toAccount" | "category" | "manageCats" | "manageGroups" | null>(
    null,
  );

  const selectedAccount = activeAccounts.find((a) => a.id === accountId);
  const selectedToAccount = activeAccounts.find((a) => a.id === toAccountId);
  const selectedCurrency = selectedAccount ? currenciesById.get(selectedAccount.currencyId) : undefined;
  const rateToMain = selectedCurrency?.rateToMain ?? 1;
  const currencyIso = selectedCurrency?.iso ?? db.settings.mainCurrencyIso ?? "USD";
  const catKind = type === "income" || type === "adjust_in" ? "income" : "expense";

  useEffect(() => {
    if (type === "transfer") return;
    const cur = catById.get(categoryId);
    if (cur && cur.type !== catKind) {
      const firstOfKind = categories.find((c) => c.type === catKind && !c.parentId);
      setCategoryId(firstOfKind?.id ?? "");
    } else if (!categoryId) {
      const firstOfKind = categories.find((c) => c.type === catKind && !c.parentId);
      if (firstOfKind) setCategoryId(firstOfKind.id);
    }
  }, [type, catKind, categories, catById, categoryId]);

  const categoryDisplay = useMemo(() => {
    const c = catById.get(categoryId);
    if (!c) return { main: "", sub: "" };
    const p = c.parentId ? catById.get(c.parentId) : undefined;
    return p ? { main: `${p.name} › ${c.name}`, sub: p.name } : { main: c.name, sub: "" };
  }, [categoryId, catById]);

  const evaluated = useMemo(() => evaluateAmountExpression(amountExpr), [amountExpr]);
  const signedAmount = useMemo(() => {
    if (evaluated === null) return null;
    if (type === "expense" && isRefund) return -Math.abs(evaluated);
    return evaluated;
  }, [evaluated, type, isRefund]);

  const amountMain = useMemo(() => {
    if (signedAmount === null) return null;
    return Math.round(signedAmount * rateToMain * 100) / 100;
  }, [signedAmount, rateToMain]);

  const handleCalcKey = (k: string) => {
    if (k === "⌫") {
      setAmountExpr((prev) => prev.slice(0, -1));
      return;
    }
    setAmountExpr((prev) => prev + k);
  };

  const commitSave = async (keepOpenForNext: boolean) => {
    setError(null);
    if (signedAmount === null || signedAmount === 0) {
      setError("Enter a valid non-zero amount");
      return;
    }
    if (!accountId) {
      setError("Select an account");
      return;
    }
    if (type === "transfer") {
      if (!toAccountId) {
        setError("Select a destination account");
        return;
      }
      if (toAccountId === accountId) {
        setError("From and To accounts must be different");
        return;
      }
    }

    setSaving(true);
    try {
      const ts =
        editingId && initial?.date === date
          ? initial.timestamp
          : Date.parse(`${date}T12:00:00Z`) || Date.now();
      await upsertTransaction({
        id: editingId,
        date,
        timestamp: ts,
        type,
        amount: signedAmount,
        amountMain: amountMain ?? signedAmount,
        currencyIso,
        accountId,
        toAccountId: type === "transfer" ? toAccountId : null,
        categoryId: type === "transfer" ? null : categoryId || null,
        note: note.trim(),
        memo: memo.trim(),
      });
      if (keepOpenForNext) {
        setEditingId(undefined);
        setAmountExpr("");
        setNote("");
        setMemo("");
        setIsRefund(false);
        setShowKeypad(true);
      } else {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save transaction");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingId) return;
    if (!confirm("Delete this transaction?")) return;
    await deleteTransaction(editingId);
    onClose();
  };

  const today = todayIso();
  const yesterday = addDaysIso(today, -1);

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-sheet tall"
        role="dialog"
        aria-modal="true"
        aria-label={editingId ? "Edit transaction" : "New transaction"}
      >
        <div className="sheet-handle-wrap">
          <span className="sheet-handle" />
        </div>
        <div className="modal-header">
          <h3>{editingId ? "Edit Transaction" : "Add Transaction"}</h3>
          <div className="modal-header-actions">
            {editingId && (
              <>
                <button
                  type="button"
                  className="icon-btn"
                  title="Duplicate as new"
                  onClick={() => {
                    setEditingId(undefined);
                    setDate(today);
                  }}
                >
                  <Copy size={17} />
                </button>
                <button type="button" className="icon-btn danger" onClick={handleDelete} aria-label="Delete">
                  <Trash2 size={18} />
                </button>
              </>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="seg-tabs tx-type-tabs">
          {(
            [
              ["expense", "Expense"],
              ["income", "Income"],
              ["transfer", "Transfer"],
              ["adjust_in", "Adj +"],
              ["adjust_out", "Adj −"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={type === val ? `active type-${val}` : ""}
              onClick={() => {
                setType(val);
                if (val !== "expense") setIsRefund(false);
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="modal-body">
          {error && <div className="alert-error">{error}</div>}

          {/* Big Money-Manager-style Amount Hero */}
          <div className={`amount-hero type-${type}`}>
            <div className="amount-hero-top">
              <span className="eyebrow">Amount ({currencyIso})</span>
              <button
                type="button"
                className={`btn btn-sm btn-ghost ${showKeypad ? "active-accent" : ""}`}
                onClick={() => setShowKeypad((v) => !v)}
              >
                <Calculator size={14} /> {showKeypad ? "Hide pad" : "Keypad"}
              </button>
            </div>
            <input
              className="amount-hero-input mono"
              type="text"
              inputMode="decimal"
              placeholder="0.00"
              value={amountExpr}
              onChange={(e) => setAmountExpr(e.target.value)}
            />
            <div className="field-hint-row">
              {evaluated !== null && amountExpr.match(/[+\-*/()]/) && (
                <span className="pill-hint">
                  = {evaluated.toFixed(2)} {currencyIso}
                </span>
              )}
              {currencyIso !== db.settings.mainCurrencyIso && amountMain !== null && (
                <span className="pill-hint">
                  ≈ ${amountMain.toLocaleString("en-US", { minimumFractionDigits: 2 })} {db.settings.mainCurrencyIso}
                </span>
              )}
              {type === "expense" && (
                <label className="inline-check">
                  <input type="checkbox" checked={isRefund} onChange={(e) => setIsRefund(e.target.checked)} />
                  Refund
                </label>
              )}
            </div>
          </div>

          {showKeypad && (
            <div className="calc-grid">
              {CALC_KEYS.map((k) => (
                <button key={k} type="button" className="calc-key" onClick={() => handleCalcKey(k)}>
                  {k}
                </button>
              ))}
              <button
                type="button"
                className="calc-key calc-eq"
                onClick={() => {
                  if (evaluated !== null) setAmountExpr(String(evaluated));
                }}
              >
                = {evaluated !== null ? evaluated.toFixed(2) : ""}
              </button>
            </div>
          )}

          {/* Date stepper + quick chips */}
          <div className="field-row">
            <label>Date</label>
            <div className="date-stepper">
              <button
                type="button"
                className="icon-btn"
                onClick={() => setDate(addDaysIso(date, -1))}
                aria-label="Previous day"
              >
                <ChevronLeft size={18} />
              </button>
              <label className="date-display-btn">
                <span>{fmtFullDay(date)}</span>
                <input
                  type="date"
                  className="date-native-overlay"
                  value={date}
                  onChange={(e) => {
                    if (e.target.value) setDate(e.target.value);
                  }}
                />
              </label>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setDate(addDaysIso(date, 1))}
                aria-label="Next day"
              >
                <ChevronRight size={18} />
              </button>
            </div>
            <div className="quick-date-chips">
              <button
                type="button"
                className={`mini-chip ${date === today ? "active" : ""}`}
                onClick={() => setDate(today)}
              >
                Today
              </button>
              <button
                type="button"
                className={`mini-chip ${date === yesterday ? "active" : ""}`}
                onClick={() => setDate(yesterday)}
              >
                Yesterday
              </button>
            </div>
          </div>

          {/* Native Account Picker */}
          <PickerField
            label={type === "transfer" ? "From Account" : "Account"}
            valueLabel={selectedAccount?.name ?? ""}
            placeholder="Choose account"
            subLabel={selectedAccount ? groupsById.get(selectedAccount.groupId)?.name : undefined}
            icon={groupTypeIcon(selectedAccount ? groupsById.get(selectedAccount.groupId)?.type : undefined)}
            onClick={() => setPicker("account")}
          />

          {/* Native To Account or Category Picker */}
          {type === "transfer" ? (
            <div className="transfer-dest-wrap">
              <PickerField
                label="To Account"
                valueLabel={selectedToAccount?.name ?? ""}
                placeholder="Choose destination account"
                subLabel={selectedToAccount ? groupsById.get(selectedToAccount.groupId)?.name : undefined}
                icon={groupTypeIcon(selectedToAccount ? groupsById.get(selectedToAccount.groupId)?.type : undefined)}
                onClick={() => setPicker("toAccount")}
              />
              {accountId && toAccountId && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    const prevFrom = accountId;
                    setAccountId(toAccountId);
                    setToAccountId(prevFrom);
                  }}
                >
                  <ArrowRightLeft size={13} /> Swap From / To
                </button>
              )}
            </div>
          ) : (
            <PickerField
              label="Category"
              valueLabel={categoryDisplay.main}
              placeholder="Choose category"
              onClick={() => setPicker("category")}
            />
          )}

          <div className="field-row">
            <label>Note</label>
            <input
              type="text"
              placeholder="Merchant or description"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <div className="field-row">
            <label>Memo (optional)</label>
            <textarea rows={2} placeholder="Extra details" value={memo} onChange={(e) => setMemo(e.target.value)} />
          </div>
        </div>

        <div className="modal-footer">
          {!editingId && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void commitSave(true)}
              disabled={saving}
            >
              Continue
            </button>
          )}
          <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={() => void commitSave(false)} disabled={saving}>
            {saving ? "Saving…" : editingId ? "Save Changes" : "Save"}
          </button>
        </div>
      </div>

      {picker === "account" && (
        <AccountPickerSheet
          db={db}
          title={type === "transfer" ? "From Account" : "Select Account"}
          value={accountId}
          onSelect={setAccountId}
          onClose={() => setPicker(null)}
          onManage={() => setPicker("manageGroups")}
        />
      )}

      {picker === "toAccount" && (
        <AccountPickerSheet
          db={db}
          title="To Account"
          value={toAccountId}
          excludeId={accountId}
          onSelect={setToAccountId}
          onClose={() => setPicker(null)}
          onManage={() => setPicker("manageGroups")}
        />
      )}

      {picker === "category" && (
        <CategoryPickerSheet
          db={db}
          kind={catKind}
          value={categoryId}
          onSelect={setCategoryId}
          onClose={() => setPicker(null)}
          onManage={() => setPicker("manageCats")}
        />
      )}

      {picker === "manageCats" && (
        <CategoryManagerPanel
          db={db}
          initialKind={catKind}
          asModal
          onClose={() => setPicker("category")}
        />
      )}

      {picker === "manageGroups" && (
        <AccountGroupManagerSheet db={db} onClose={() => setPicker("account")} />
      )}
    </div>
  );
}
