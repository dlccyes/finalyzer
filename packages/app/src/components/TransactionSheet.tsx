import { useEffect, useMemo, useState } from "react";
import { X, Trash2, Calculator, ChevronLeft, ChevronRight, Copy, ArrowRightLeft, Delete } from "lucide-react";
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
import { useBackHandler } from "../utils/backStack";
import { fmtFullDay } from "../utils/format";

interface TransactionSheetProps {
  db: FinDb;
  initial?: Transaction | null;
  defaultDate?: string;
  defaultAccountId?: string;
  onClose: () => void;
}

type EntryType = "income" | "expense" | "transfer";

function localTimeHHMM(ts?: number): string {
  const d = ts ? new Date(ts) : new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function combineDateTimeMs(dateIso: string, hhmm: string): number {
  const [y, m, d] = dateIso.split("-").map(Number);
  const [hh, mm] = (hhmm || "12:00").split(":").map(Number);
  const now = new Date();
  const dt = new Date(y, (m || 1) - 1, d || 1, Number.isFinite(hh) ? hh : 12, Number.isFinite(mm) ? mm : 0, now.getSeconds(), now.getMilliseconds());
  return dt.getTime();
}

export function TransactionSheet({
  db,
  initial,
  defaultDate,
  defaultAccountId,
  onClose,
}: TransactionSheetProps) {
  useBackHandler(onClose);

  const activeAccounts = useMemo(
    () => db.accounts.filter((a) => !a.deletedAt && a.status !== "deleted").sort((a, b) => a.order - b.order),
    [db.accounts],
  );
  const groupsById = useMemo(
    () => new Map(db.assetGroups.filter((g) => !g.deletedAt).map((g) => [g.id, g])),
    [db.assetGroups],
  );
  const liveCurrencies = useMemo(
    () => db.currencies.filter((c) => !c.deletedAt).sort((a, b) => a.order - b.order),
    [db.currencies],
  );
  const currenciesById = useMemo(() => new Map(liveCurrencies.map((c) => [c.id, c])), [liveCurrencies]);
  const currenciesByIso = useMemo(() => new Map(liveCurrencies.map((c) => [c.iso, c])), [liveCurrencies]);
  const categories = useMemo(
    () => db.categories.filter((c) => !c.deletedAt).sort((a, b) => a.order - b.order),
    [db.categories],
  );
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const initialEntryType: EntryType =
    initial?.type === "income" || initial?.type === "adjust_in"
      ? "income"
      : initial?.type === "transfer"
        ? "transfer"
        : "expense";

  const [editingId, setEditingId] = useState<string | undefined>(initial?.id);
  const [type, setType] = useState<EntryType>(initialEntryType);
  const [date, setDate] = useState(initial?.date ?? defaultDate ?? todayIso());
  const [timeStr, setTimeStr] = useState(() => localTimeHHMM(initial?.timestamp));
  const [amountExpr, setAmountExpr] = useState(initial ? String(initial.amount) : "");
  const [accountId, setAccountId] = useState(initial?.accountId ?? defaultAccountId ?? activeAccounts[0]?.id ?? "");
  const [toAccountId, setToAccountId] = useState(
    initial?.toAccountId ?? activeAccounts.find((a) => a.id !== (initial?.accountId ?? defaultAccountId))?.id ?? "",
  );
  const [currencyIso, setCurrencyIso] = useState<string>(() => {
    if (initial?.currencyIso) return initial.currencyIso;
    const acc = activeAccounts.find((a) => a.id === (defaultAccountId ?? activeAccounts[0]?.id));
    return (acc && currenciesById.get(acc.currencyId)?.iso) || db.settings.mainCurrencyIso || "USD";
  });
  const [customMainOverride, setCustomMainOverride] = useState<string>(() => {
    if (!initial) return "";
    if (initial.currencyIso !== db.settings.mainCurrencyIso && initial.amountMain !== initial.amount) {
      return String(initial.amountMain);
    }
    return "";
  });
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [memo, setMemo] = useState(initial?.memo ?? "");
  const [showKeypad, setShowKeypad] = useState(!initial);
  const [calcOps, setCalcOps] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [picker, setPicker] = useState<"account" | "toAccount" | "category" | "manageCats" | "manageAccounts" | null>(
    null,
  );

  const selectedAccount = activeAccounts.find((a) => a.id === accountId);
  const selectedToAccount = activeAccounts.find((a) => a.id === toAccountId);
  const selectedCurrency = currenciesByIso.get(currencyIso);
  const rateToMain = selectedCurrency?.rateToMain ?? 1;
  const mainIso = db.settings.mainCurrencyIso || "USD";
  const isForeign = currencyIso !== mainIso;
  const catKind = type === "income" ? "income" : "expense";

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

  const handleSelectAccount = (newAccId: string) => {
    setAccountId(newAccId);
    const acc = activeAccounts.find((a) => a.id === newAccId);
    const accCur = acc ? currenciesById.get(acc.currencyId)?.iso : undefined;
    if (accCur && !initial) {
      setCurrencyIso(accCur);
      setCustomMainOverride("");
    }
  };

  const categoryDisplay = useMemo(() => {
    const c = catById.get(categoryId);
    if (!c) return "";
    const p = c.parentId ? catById.get(c.parentId) : undefined;
    return p ? `${p.name} › ${c.name}` : c.name;
  }, [categoryId, catById]);

  const evaluated = useMemo(() => evaluateAmountExpression(amountExpr), [amountExpr]);
  const computedMain = useMemo(() => {
    if (evaluated === null) return null;
    if (!isForeign) return evaluated;
    if (customMainOverride.trim() !== "") {
      const parsed = Number(customMainOverride);
      if (Number.isFinite(parsed)) return Math.round(parsed * 100) / 100;
    }
    return Math.round(evaluated * rateToMain * 100) / 100;
  }, [evaluated, isForeign, customMainOverride, rateToMain]);

  const handleKey = (k: string) => {
    if (k === "⌫") {
      setAmountExpr((prev) => prev.slice(0, -1));
      return;
    }
    if (k === "=") {
      if (evaluated !== null) setAmountExpr(String(evaluated));
      return;
    }
    setAmountExpr((prev) => prev + k);
  };

  const commitSave = async (keepOpenForNext: boolean) => {
    setError(null);
    if (evaluated === null || evaluated === 0) {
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
      const ts = combineDateTimeMs(date, timeStr);
      // Preserve adjust_in/adjust_out if editing a legacy adjustment without switching type
      const finalType: TxType =
        editingId && (initial?.type === "adjust_in" || initial?.type === "adjust_out") && type === initialEntryType
          ? initial.type
          : type;

      await upsertTransaction({
        id: editingId,
        date,
        timestamp: ts,
        type: finalType,
        amount: evaluated,
        amountMain: computedMain ?? evaluated,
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
        setCustomMainOverride("");
        setNote("");
        setMemo("");
        setTimeStr(localTimeHHMM());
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
          <h3>{editingId ? "Edit Transaction" : type === "income" ? "Income" : type === "transfer" ? "Transfer" : "Expense"}</h3>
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
                    setTimeStr(localTimeHHMM());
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

        {/* Clean 3-tab selector matching Realbyte Money Manager: Income | Expense | Transfer */}
        <div className="seg-tabs tx-type-tabs-3">
          {(
            [
              ["income", "Income"],
              ["expense", "Expense"],
              ["transfer", "Transfer"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={type === val ? `active type-${val}` : ""}
              onClick={() => setType(val)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="modal-body">
          {error && <div className="alert-error">{error}</div>}

          {/* Date + Time row (matching Money Manager: 12/13/26 (Sun) 15:07) */}
          <div className="field-row">
            <label>Date &amp; Time</label>
            <div className="datetime-row">
              <div className="date-stepper" style={{ flex: 1 }}>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setDate(addDaysIso(date, -1))}
                  aria-label="Previous day"
                >
                  <ChevronLeft size={17} />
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
                  <ChevronRight size={17} />
                </button>
              </div>
              <input
                type="time"
                className="time-input mono"
                value={timeStr}
                onChange={(e) => setTimeStr(e.target.value)}
                aria-label="Transaction time"
              />
            </div>
            <div className="quick-date-chips">
              <button type="button" className={`mini-chip ${date === today ? "active" : ""}`} onClick={() => setDate(today)}>
                Today
              </button>
              <button type="button" className={`mini-chip ${date === yesterday ? "active" : ""}`} onClick={() => setDate(yesterday)}>
                Yesterday
              </button>
              <button type="button" className="mini-chip" onClick={() => setTimeStr(localTimeHHMM())}>
                Now
              </button>
            </div>
          </div>

          {/* Amount + Foreign Currency Conversion */}
          <div className={`amount-hero type-${type}`} onClick={() => setShowKeypad(true)}>
            <div className="amount-hero-top">
              <span className="eyebrow">
                Amount ({selectedCurrency?.symbol ?? currencyIso} · {currencyIso})
              </span>
              <button
                type="button"
                className={`btn btn-sm btn-ghost ${showKeypad ? "active-accent" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setShowKeypad((v) => !v);
                }}
              >
                <Calculator size={14} /> {showKeypad ? "Hide pad" : "Keypad"}
              </button>
            </div>
            <input
              className="amount-hero-input mono"
              type="text"
              inputMode="decimal"
              placeholder="0.00 (prefix − for refund)"
              value={amountExpr}
              onChange={(e) => setAmountExpr(e.target.value)}
            />
            {evaluated !== null && amountExpr.match(/[+*/()]|(?<=.)-/g) && (
              <div className="pill-hint">
                = {evaluated.toFixed(2)} {currencyIso}
              </div>
            )}
            {isForeign && (
              <div className="fx-convert-row" onClick={(e) => e.stopPropagation()}>
                <span className="muted-sm">
                  {mainIso} amount (rate {rateToMain}):
                </span>
                <input
                  type="number"
                  step="0.01"
                  className="fx-override-input mono"
                  placeholder={evaluated !== null ? (evaluated * rateToMain).toFixed(2) : "0.00"}
                  value={customMainOverride}
                  onChange={(e) => setCustomMainOverride(e.target.value)}
                />
              </div>
            )}
          </div>

          {/* Realbyte-style Currency Bar + Docked Keypad */}
          {showKeypad && (
            <div className="mm-keypad-wrap">
              <div className="currency-bar">
                {liveCurrencies.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`currency-tab ${currencyIso === c.iso ? "active" : ""}`}
                    onClick={() => {
                      setCurrencyIso(c.iso);
                      setCustomMainOverride("");
                    }}
                  >
                    <span>{c.symbol}</span>
                    {c.symbol !== c.iso && <span className="currency-iso-mini">{c.iso}</span>}
                  </button>
                ))}
              </div>
              {calcOps && (
                <div className="calc-ops-row">
                  {["+", "*", "/", "(", ")", "="].map((op) => (
                    <button key={op} type="button" className="calc-op-btn" onClick={() => handleKey(op)}>
                      {op}
                    </button>
                  ))}
                </div>
              )}
              <div className="mm-numpad">
                {["1", "2", "3"].map((k) => (
                  <button key={k} type="button" className="numpad-key" onClick={() => handleKey(k)}>{k}</button>
                ))}
                <button type="button" className="numpad-key fn" onClick={() => handleKey("⌫")} aria-label="Backspace">
                  <Delete size={18} />
                </button>

                {["4", "5", "6"].map((k) => (
                  <button key={k} type="button" className="numpad-key" onClick={() => handleKey(k)}>{k}</button>
                ))}
                <button type="button" className="numpad-key fn" onClick={() => handleKey("-")}>−</button>

                {["7", "8", "9"].map((k) => (
                  <button key={k} type="button" className="numpad-key" onClick={() => handleKey(k)}>{k}</button>
                ))}
                <button
                  type="button"
                  className={`numpad-key fn ${calcOps ? "active" : ""}`}
                  onClick={() => setCalcOps((v) => !v)}
                  title="Calculator operators"
                >
                  <Calculator size={17} />
                </button>

                <button type="button" className="numpad-key" onClick={() => handleKey("00")}>00</button>
                <button type="button" className="numpad-key" onClick={() => handleKey("0")}>0</button>
                <button type="button" className="numpad-key" onClick={() => handleKey(".")}>.</button>
                <button
                  type="button"
                  className="numpad-key done"
                  onClick={() => {
                    if (evaluated !== null) setAmountExpr(String(evaluated));
                    setShowKeypad(false);
                  }}
                >
                  Done
                </button>
              </div>
            </div>
          )}

          {/* Category (for Expense / Income) */}
          {type !== "transfer" && (
            <PickerField
              label="Category"
              valueLabel={categoryDisplay}
              placeholder="Choose category"
              onClick={() => {
                setShowKeypad(false);
                setPicker("category");
              }}
            />
          )}

          {/* Account / From Account */}
          <PickerField
            label={type === "transfer" ? "From Account" : "Account"}
            valueLabel={selectedAccount?.name ?? ""}
            placeholder="Choose account"
            subLabel={selectedAccount ? groupsById.get(selectedAccount.groupId)?.name : undefined}
            icon={groupTypeIcon(selectedAccount ? groupsById.get(selectedAccount.groupId)?.type : undefined)}
            onClick={() => {
              setShowKeypad(false);
              setPicker("account");
            }}
          />

          {/* To Account (for Transfer) */}
          {type === "transfer" && (
            <div className="transfer-dest-wrap">
              <PickerField
                label="To Account"
                valueLabel={selectedToAccount?.name ?? ""}
                placeholder="Choose destination account"
                subLabel={selectedToAccount ? groupsById.get(selectedToAccount.groupId)?.name : undefined}
                icon={groupTypeIcon(selectedToAccount ? groupsById.get(selectedToAccount.groupId)?.type : undefined)}
                onClick={() => {
                  setShowKeypad(false);
                  setPicker("toAccount");
                }}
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
          )}

          <div className="field-row">
            <label>Note</label>
            <input
              type="text"
              placeholder="Merchant or description"
              value={note}
              onFocus={() => setShowKeypad(false)}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <div className="field-row">
            <label>Description / Memo (optional)</label>
            <textarea
              rows={2}
              placeholder="Extra details"
              value={memo}
              onFocus={() => setShowKeypad(false)}
              onChange={(e) => setMemo(e.target.value)}
            />
          </div>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 2 }}
            onClick={() => void commitSave(false)}
            disabled={saving}
          >
            {saving ? "Saving…" : editingId ? "Save Changes" : "Save"}
          </button>
          {!editingId && (
            <button
              type="button"
              className="btn"
              style={{ flex: 1 }}
              onClick={() => void commitSave(true)}
              disabled={saving}
            >
              Continue
            </button>
          )}
        </div>
      </div>

      {picker === "account" && (
        <AccountPickerSheet
          db={db}
          title={type === "transfer" ? "From Account" : "Accounts"}
          value={accountId}
          onSelect={handleSelectAccount}
          onClose={() => setPicker(null)}
          onManage={() => setPicker("manageAccounts")}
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
          onManage={() => setPicker("manageAccounts")}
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
        <CategoryManagerPanel db={db} initialKind={catKind} asModal onClose={() => setPicker("category")} />
      )}

      {picker === "manageAccounts" && (
        <AccountGroupManagerSheet db={db} initialTab="accounts" onClose={() => setPicker("account")} />
      )}
    </div>
  );
}
