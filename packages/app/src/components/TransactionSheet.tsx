import { useEffect, useMemo, useState } from "react";
import { X, Trash2, Calculator } from "lucide-react";
import {
  evaluateAmountExpression,
  todayIso,
  type FinDb,
  type Transaction,
  type TxType,
} from "@finalyzer/core";
import { deleteTransaction, upsertTransaction } from "../data/db";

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
  const currenciesById = useMemo(
    () => new Map(db.currencies.filter((c) => !c.deletedAt).map((c) => [c.id, c])),
    [db.currencies],
  );
  const categories = useMemo(
    () => db.categories.filter((c) => !c.deletedAt).sort((a, b) => a.order - b.order),
    [db.categories],
  );

  const [type, setType] = useState<TxType>(initial?.type ?? "expense");
  const [date, setDate] = useState(initial?.date ?? defaultDate ?? todayIso());
  const [amountExpr, setAmountExpr] = useState(
    initial ? String(Math.abs(initial.amount)) : "",
  );
  const [isRefund, setIsRefund] = useState(
    initial ? initial.type === "expense" && initial.amount < 0 : false,
  );
  const [accountId, setAccountId] = useState(
    initial?.accountId ?? defaultAccountId ?? activeAccounts[0]?.id ?? "",
  );
  const [toAccountId, setToAccountId] = useState(
    initial?.toAccountId ?? activeAccounts[1]?.id ?? activeAccounts[0]?.id ?? "",
  );
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [memo, setMemo] = useState(initial?.memo ?? "");
  const [showKeypad, setShowKeypad] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const selectedAccount = activeAccounts.find((a) => a.id === accountId);
  const selectedCurrency = selectedAccount ? currenciesById.get(selectedAccount.currencyId) : undefined;
  const rateToMain = selectedCurrency?.rateToMain ?? 1;
  const currencyIso = selectedCurrency?.iso ?? db.settings.mainCurrencyIso ?? "USD";

  // Build hierarchical category list for current type
  const categoryOptions = useMemo(() => {
    const kind = type === "income" || type === "adjust_in" ? "income" : "expense";
    const ofKind = categories.filter((c) => c.type === kind);
    const parents = ofKind.filter((c) => !c.parentId);
    const out: Array<{ id: string; label: string }> = [];
    for (const p of parents) {
      out.push({ id: p.id, label: p.name });
      const subs = ofKind.filter((c) => c.parentId === p.id);
      for (const s of subs) {
        out.push({ id: s.id, label: `${p.name} › ${s.name}` });
      }
    }
    // Include any orphans
    for (const c of ofKind) {
      if (c.parentId && !parents.some((p) => p.id === c.parentId)) {
        out.push({ id: c.id, label: c.name });
      }
    }
    return out;
  }, [categories, type]);

  useEffect(() => {
    if (type !== "transfer" && categoryId && !categoryOptions.some((o) => o.id === categoryId)) {
      setCategoryId(categoryOptions[0]?.id ?? "");
    } else if (type !== "transfer" && !categoryId && categoryOptions.length > 0) {
      setCategoryId(categoryOptions[0].id);
    }
  }, [type, categoryOptions, categoryId]);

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

  const handleSave = async () => {
    setError(null);
    if (signedAmount === null || signedAmount === 0) {
      setError("Enter a valid non-zero amount");
      return;
    }
    if (!accountId) {
      setError("Pick an account");
      return;
    }
    if (type === "transfer") {
      if (!toAccountId) {
        setError("Pick a destination account");
        return;
      }
      if (toAccountId === accountId) {
        setError("From and To accounts must be different");
        return;
      }
    }

    setSaving(true);
    try {
      const ts = initial?.date === date ? initial.timestamp : Date.parse(`${date}T12:00:00Z`) || Date.now();
      await upsertTransaction({
        id: initial?.id,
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
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save transaction");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!initial) return;
    if (!confirm("Delete this transaction?")) return;
    await deleteTransaction(initial.id);
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-sheet" role="dialog" aria-modal="true" aria-label={initial ? "Edit transaction" : "New transaction"}>
        <div className="modal-header">
          <h3>{initial ? "Edit Transaction" : "Add Transaction"}</h3>
          <div className="modal-header-actions">
            {initial && (
              <button type="button" className="icon-btn danger" onClick={handleDelete} aria-label="Delete">
                <Trash2 size={18} />
              </button>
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
              ["adjust_in", "Adjust +"],
              ["adjust_out", "Adjust −"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={type === val ? "active" : ""}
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

          <div className="field-row">
            <label>Amount ({currencyIso})</label>
            <div className="amount-input-wrap">
              <input
                type="text"
                inputMode="decimal"
                placeholder="0.00 (supports 12.5 + 4.2)"
                value={amountExpr}
                onChange={(e) => setAmountExpr(e.target.value)}
                autoFocus
              />
              <button
                type="button"
                className={`icon-btn ${showKeypad ? "active" : ""}`}
                onClick={() => setShowKeypad((v) => !v)}
                title="Toggle calculator keypad"
              >
                <Calculator size={18} />
              </button>
            </div>
            <div className="field-hint-row">
              {evaluated !== null && amountExpr.match(/[+\-*/()]/) && (
                <span className="pill-hint">= {evaluated.toFixed(2)} {currencyIso}</span>
              )}
              {currencyIso !== db.settings.mainCurrencyIso && amountMain !== null && (
                <span className="pill-hint">
                  ≈ ${amountMain.toLocaleString("en-US", { minimumFractionDigits: 2 })} {db.settings.mainCurrencyIso}
                </span>
              )}
              {type === "expense" && (
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={isRefund}
                    onChange={(e) => setIsRefund(e.target.checked)}
                  />
                  Refund (negative expense)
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
                =
              </button>
            </div>
          )}

          <div className="field-grid-2">
            <div className="field-row">
              <label>Date</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="field-row">
              <label>{type === "transfer" ? "From Account" : "Account"}</label>
              <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {activeAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {type === "transfer" ? (
            <div className="field-row">
              <label>To Account</label>
              <select value={toAccountId} onChange={(e) => setToAccountId(e.target.value)}>
                {activeAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="field-row">
              <label>Category</label>
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">(None)</option>
                {categoryOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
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
            <textarea
              rows={2}
              placeholder="Extra details"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
            />
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? "Saving…" : initial ? "Save Changes" : "Add Transaction"}
          </button>
        </div>
      </div>
    </div>
  );
}
