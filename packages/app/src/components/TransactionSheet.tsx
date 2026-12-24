import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Trash2, Calculator, ArrowRightLeft, Delete, Plus, X } from "lucide-react";
import {
  buildCreditPeriods,
  cadenceLabel,
  categoryIdsWithRole,
  centsPerPoint,
  equityAccountIds,
  evaluateAmountExpression,
  isCardBenefitsCategory,
  isCashbackCreditCategory,
  resolveCreditCardCatalog,
  todayIso,
  TRANSFER_KIND_LABELS,
  transferKind,
  type EquityLeg,
  type FinDb,
  type Transaction,
  type TxType,
} from "@finalyzer/core";
import { deleteTransaction, upsertTransaction } from "../data/db";
import { AccountPickerSheet } from "./AccountPickerSheet";
import { CategoryPickerSheet } from "./CategoryPickerSheet";
import { CategoryManagerPanel } from "./CategoryManagerSheet";
import { AccountGroupManagerSheet } from "./AccountGroupManagerSheet";
import { PickerSheet, type PickerOption } from "./PickerSheet";
import { useBackHandler } from "../utils/backStack";
import { fmtCpp } from "../utils/format";

/** Flip between the cash and equity side of the chosen account. */
function LegToggle({ leg, onChange }: { leg: EquityLeg; onChange: (leg: EquityLeg) => void }) {
  return (
    <span className="leg-toggle" role="group" aria-label="Cash or equity">
      {(["cash", "equity"] as const).map((l) => (
        <button
          key={l}
          type="button"
          className={leg === l ? "active" : ""}
          aria-pressed={leg === l}
          onClick={(e) => {
            e.stopPropagation();
            onChange(l);
          }}
        >
          {l === "cash" ? "Cash" : "Equity"}
        </button>
      ))}
    </span>
  );
}

interface TransactionSheetProps {
  db: FinDb;
  initial?: Transaction | null;
  defaultType?: EntryType;
  defaultDate?: string;
  defaultAccountId?: string;
  defaultCategoryId?: string;
  defaultCreditBenefitId?: string;
  defaultAmount?: string;
  defaultNote?: string;
  onClose: () => void;
}

type EntryType = "income" | "expense" | "transfer";
/** Fields typed on the docked numpad */
type NumpadField = "amount" | "realValue" | "points" | "cashPrice";

/** Whether an amount string holds a calculation rather than a plain number */
const isExpression = (s: string) => /[+*/()]|(?<=.)-/.test(s);

function localTimeHHMM(ts?: number): string {
  const d = ts ? new Date(ts) : new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function fmtMmDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dt.getUTCDay()] ?? "";
  return `${String(m).padStart(2, "0")}/${String(d).padStart(2, "0")}/${String(y).slice(2)} (${dow})`;
}

function combineDateTimeMs(dateIso: string, hhmm: string): number {
  const [y, m, d] = dateIso.split("-").map(Number);
  const [hh, mm] = (hhmm || "12:00").split(":").map(Number);
  const now = new Date();
  return new Date(
    y,
    (m || 1) - 1,
    d || 1,
    Number.isFinite(hh) ? hh : 12,
    Number.isFinite(mm) ? mm : 0,
    now.getSeconds(),
    now.getMilliseconds(),
  ).getTime();
}

export function TransactionSheet({
  db,
  initial,
  defaultType,
  defaultDate,
  defaultAccountId,
  defaultCategoryId,
  defaultCreditBenefitId,
  defaultAmount,
  defaultNote,
  onClose,
}: TransactionSheetProps) {
  useBackHandler(onClose);

  const activeAccounts = useMemo(
    () => db.accounts.filter((a) => !a.deletedAt && a.status !== "deleted").sort((a, b) => a.order - b.order),
    [db.accounts],
  );
  const liveCurrencies = useMemo(
    () => db.currencies.filter((c) => !c.deletedAt).sort((a, b) => a.order - b.order),
    [db.currencies],
  );
  const currenciesById = useMemo(() => new Map(liveCurrencies.map((c) => [c.id, c])), [liveCurrencies]);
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
        : initial
          ? "expense"
          : (defaultType ?? "expense");

  const editingId = initial?.id;
  const [type, setType] = useState<EntryType>(initialEntryType);
  const [date, setDate] = useState(initial?.date ?? defaultDate ?? todayIso());
  const [timeStr, setTimeStr] = useState(() => localTimeHHMM(initial?.timestamp));
  const [amountExpr, setAmountExpr] = useState(initial ? String(initial.amount) : (defaultAmount ?? ""));
  const [accountId, setAccountId] = useState(initial?.accountId ?? defaultAccountId ?? "");
  const [toAccountId, setToAccountId] = useState(initial?.toAccountId ?? "");
  const [accountLeg, setAccountLeg] = useState<EquityLeg>(initial?.accountLeg ?? "cash");
  const [toAccountLeg, setToAccountLeg] = useState<EquityLeg>(initial?.toAccountLeg ?? "cash");
  const [customMainOverride, setCustomMainOverride] = useState<string>(() => {
    if (!initial) return "";
    if (initial.currencyIso !== db.settings.mainCurrencyIso && initial.amountMain !== initial.amount) {
      return String(initial.amountMain);
    }
    return "";
  });
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? defaultCategoryId ?? "");
  const [creditBenefitId, setCreditBenefitId] = useState(initial?.creditBenefitId ?? defaultCreditBenefitId ?? "");
  const [creditPeriodKey, setCreditPeriodKey] = useState(initial?.creditPeriodKey ?? "");
  const [creditRealValueStr, setCreditRealValueStr] = useState(
    initial?.creditRealValue != null ? String(initial.creditRealValue) : "",
  );
  const [pointsStr, setPointsStr] = useState(initial?.points != null ? String(initial.points) : "");
  const [cashPriceStr, setCashPriceStr] = useState(
    initial?.pointsCashPrice != null ? String(initial.pointsCashPrice) : "",
  );
  const [pointsOpen, setPointsOpen] = useState(initial?.points != null || initial?.pointsCashPrice != null);
  const [note, setNote] = useState(initial?.note ?? defaultNote ?? "");
  const [noteSuggestOpen, setNoteSuggestOpen] = useState(false);
  const [memo, setMemo] = useState(initial?.memo ?? "");
  const noteInputRef = useRef<HTMLTextAreaElement>(null);
  const noteRowRef = useRef<HTMLDivElement>(null);
  const noteBlurTimerRef = useRef<number | null>(null);
  const memoRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    return () => {
      if (noteBlurTimerRef.current !== null) window.clearTimeout(noteBlurTimerRef.current);
    };
  }, []);

  // Pre-index unique non-empty transaction notes sorted newest-first for sub-ms substring matching
  const noteHistory = useMemo(() => {
    const byLower = new Map<string, { note: string; lower: string; lastTs: number; typeMask: number }>();
    for (const tx of db.transactions) {
      if (tx.deletedAt) continue;
      const trimmed = tx.note?.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      const ts = tx.timestamp || Date.parse(tx.date) || 0;
      const bit =
        tx.type === "income" || tx.type === "adjust_in"
          ? 2
          : tx.type === "transfer"
            ? 4
            : 1;
      const existing = byLower.get(lower);
      if (!existing) {
        byLower.set(lower, { note: trimmed, lower, lastTs: ts, typeMask: bit });
      } else {
        existing.typeMask |= bit;
        if (ts > existing.lastTs) {
          existing.note = trimmed;
          existing.lastTs = ts;
        }
      }
    }
    return Array.from(byLower.values()).sort((a, b) => b.lastTs - a.lastTs);
  }, [db.transactions]);

  const noteSuggestions = useMemo(() => {
    if (!noteSuggestOpen) return [];
    const qRaw = note.trim();
    if (!qRaw) return [];
    const q = qRaw.toLowerCase();
    const curBit = type === "income" ? 2 : type === "transfer" ? 4 : 1;
    const sameType: Array<{ note: string; matchStart: number; matchLen: number }> = [];
    const otherType: Array<{ note: string; matchStart: number; matchLen: number }> = [];
    const LIMIT = 25;
    for (let i = 0; i < noteHistory.length; i++) {
      const entry = noteHistory[i];
      const idx = entry.lower.indexOf(q);
      if (idx === -1) continue;
      if ((entry.typeMask & curBit) !== 0) {
        sameType.push({ note: entry.note, matchStart: idx, matchLen: q.length });
        if (sameType.length >= LIMIT) break;
      } else if (otherType.length < LIMIT) {
        otherType.push({ note: entry.note, matchStart: idx, matchLen: q.length });
      }
    }
    if (sameType.length >= LIMIT) return sameType;
    return sameType.concat(otherType.slice(0, LIMIT - sameType.length));
  }, [noteSuggestOpen, note, type, noteHistory]);

  const [activeField, setActiveField] = useState<NumpadField | "note" | "memo" | null>(
    initial ? null : "amount",
  );
  useEffect(() => {
    const el = noteInputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 24)}px`;
  }, [note, activeField]);
  useEffect(() => {
    const el = memoRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 24)}px`;
  }, [memo]);
  const [calcOps, setCalcOps] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [picker, setPicker] = useState<
    "account" | "toAccount" | "category" | "creditBenefit" | "creditPeriod" | "manageCats" | "manageAccounts" | null
  >(null);

  const selectedAccount = activeAccounts.find((a) => a.id === accountId);
  const selectedToAccount = activeAccounts.find((a) => a.id === toAccountId);
  const equityIds = useMemo(() => equityAccountIds(db), [db]);
  // An untouched side stays as recorded, even if its account was deleted or regrouped since
  const fromLeg: EquityLeg =
    equityIds.has(accountId) || accountId === initial?.accountId ? accountLeg : "cash";
  const toLeg: EquityLeg =
    equityIds.has(toAccountId) || toAccountId === initial?.toAccountId ? toAccountLeg : "cash";
  const transferLabel =
    TRANSFER_KIND_LABELS[
      transferKind({ type: "transfer", accountLeg: fromLeg, toAccountLeg: toLeg })
    ];
  const liveCreditCards = useMemo(
    () => resolveCreditCardCatalog(db.creditCards),
    [db.creditCards],
  );
  const linkedProductIds = useMemo(
    () => new Set(activeAccounts.map((a) => a.creditCardId).filter((id): id is string => Boolean(id))),
    [activeAccounts],
  );
  const isCreditCategory = type === "income" && isCashbackCreditCategory(categoryId, categories);
  const isBenefitsCategory = type === "income" && isCardBenefitsCategory(categoryId, categories);
  const showCreditPicker = isCreditCategory;
  const showRealValueField = isCreditCategory || isBenefitsCategory;

  const creditBenefitOptions = useMemo<PickerOption[]>(() => {
    const selectedProductId = selectedAccount?.creditCardId ?? null;
    const relevantProducts =
      linkedProductIds.size > 0
        ? liveCreditCards.filter(
            (c) =>
              linkedProductIds.has(c.id) ||
              (c.credits ?? []).some((b) => b.id === creditBenefitId),
          )
        : liveCreditCards;
    const orderedProducts = [...relevantProducts].sort((a, b) => {
      if (a.id === selectedProductId) return -1;
      if (b.id === selectedProductId) return 1;
      return a.order - b.order || a.name.localeCompare(b.name);
    });
    const opts: PickerOption[] = [];
    for (const card of orderedProducts) {
      for (const ben of card.credits ?? []) {
        if (ben.active === false && ben.id !== creditBenefitId) continue;
        const resetText = ben.resetType === "member_year" ? "Member yr" : "Calendar";
        opts.push({
          value: ben.id,
          label: ben.name,
          subtitle: `${cadenceLabel(ben.cadence)} · ${resetText}${ben.notes ? ` · ${ben.notes}` : ""}`,
          rightText: `$${ben.amount}`,
          group: card.id === selectedProductId ? `${card.name} (this card)` : card.name,
        });
      }
    }
    return opts;
  }, [liveCreditCards, selectedAccount?.creditCardId, creditBenefitId]);

  const selectedBenefitInfo = useMemo(() => {
    if (!creditBenefitId) return null;
    for (const card of liveCreditCards) {
      const ben = (card.credits ?? []).find((b) => b.id === creditBenefitId);
      if (ben) return { card, benefit: ben };
    }
    return null;
  }, [liveCreditCards, creditBenefitId]);

  const creditPeriodOptions = useMemo<PickerOption[]>(() => {
    if (!selectedBenefitInfo) return [];
    const txYear = Number(date.slice(0, 4)) || new Date().getFullYear();
    const startDate = selectedAccount?.startDate ?? null;
    const built = buildCreditPeriods(selectedBenefitInfo.benefit, txYear, date, startDate);
    return built.periods
      .filter((p) => !p.beforeStart)
      .map((p) => ({
        value: p.key,
        label: `${p.label} ${p.startDate.slice(0, 4)}`,
        subtitle: `${p.startDate} to ${p.endDate}`,
      }));
  }, [selectedBenefitInfo, date, selectedAccount?.startDate]);

  const autoPeriodLabel = useMemo(() => {
    if (!selectedBenefitInfo) return "";
    const match = creditPeriodOptions.find((o) => {
      const [s, e] = o.value.split("_");
      return date >= s && date <= e;
    });
    return match ? `Auto (${match.label})` : "Auto (by date)";
  }, [selectedBenefitInfo, creditPeriodOptions, date]);

  const selectedPeriodLabel = useMemo(() => {
    if (!creditPeriodKey) return autoPeriodLabel;
    const found = creditPeriodOptions.find((o) => o.value === creditPeriodKey);
    if (found) return found.label;
    const [s, e] = creditPeriodKey.split("_");
    return s && e ? `${s} – ${e}` : creditPeriodKey;
  }, [creditPeriodKey, creditPeriodOptions, autoPeriodLabel]);
  // Currency automatically aligns with the selected account (#6)
  const selectedCurrency = selectedAccount ? currenciesById.get(selectedAccount.currencyId) : undefined;
  const mainIso = db.settings.mainCurrencyIso || "USD";
  const currencyIso = selectedCurrency?.iso ?? mainIso;
  const currencySymbol = selectedCurrency?.symbol ?? "$";
  const mainSymbol = liveCurrencies.find((c) => c.iso === mainIso)?.symbol ?? "$";
  const rateToMain = selectedCurrency?.rateToMain ?? 1;
  const isForeign = currencyIso !== mainIso;
  const catKind = type === "income" ? "income" : "expense";

  useEffect(() => {
    if (type === "transfer" || !categoryId) return;
    const cur = catById.get(categoryId);
    if (cur && cur.type !== catKind) {
      setCategoryId("");
    }
  }, [type, catKind, catById, categoryId]);

  const categoryDisplay = useMemo(() => {
    const c = catById.get(categoryId);
    if (!c) return "";
    const p = c.parentId ? catById.get(c.parentId) : undefined;
    return p ? `${p.name} / ${c.name}` : c.name;
  }, [categoryId, catById]);

  const evaluated = useMemo(() => evaluateAmountExpression(amountExpr), [amountExpr]);
  const evaluatedRealValue = useMemo(
    () => (creditRealValueStr.trim() === "" ? null : evaluateAmountExpression(creditRealValueStr)),
    [creditRealValueStr],
  );
  const computedMain = useMemo(() => {
    if (evaluated === null) return null;
    if (!isForeign) return evaluated;
    if (customMainOverride.trim() !== "") {
      const parsed = Number(customMainOverride);
      if (Number.isFinite(parsed)) return Math.round(parsed * 100) / 100;
    }
    return Math.round(evaluated * rateToMain * 100) / 100;
  }, [evaluated, isForeign, customMainOverride, rateToMain]);

  // Points are for travel, but ones already entered stay visible under any category
  const isTravel = useMemo(() => categoryIdsWithRole(categories, "travel").has(categoryId), [categories, categoryId]);
  const canAddPoints = type === "expense" && isTravel;
  const showPoints =
    type === "expense" && pointsOpen && (isTravel || pointsStr.trim() !== "" || cashPriceStr.trim() !== "");
  const evaluatedPoints = useMemo(() => evaluateAmountExpression(pointsStr), [pointsStr]);
  const evaluatedCashPrice = useMemo(() => evaluateAmountExpression(cashPriceStr), [cashPriceStr]);
  const cpp = centsPerPoint(evaluatedPoints, evaluatedCashPrice, computedMain ?? 0);

  const numpadFields = {
    amount: { label: `Amount (${currencyIso})`, value: evaluated, set: setAmountExpr },
    realValue: { label: `Real Value (${mainIso})`, value: evaluatedRealValue, set: setCreditRealValueStr },
    points: { label: "Points or miles", value: evaluatedPoints, set: setPointsStr },
    cashPrice: { label: `Cash price (${mainIso})`, value: evaluatedCashPrice, set: setCashPriceStr },
  };
  const numpad = activeField && activeField !== "note" && activeField !== "memo" ? numpadFields[activeField] : null;

  const handleKey = (k: string) => {
    if (!numpad) return;
    const { set: setTarget, value: evalVal } = numpad;
    if (k === "AC") {
      setTarget("");
      return;
    }
    if (k === "⌫") {
      setTarget((prev) => prev.slice(0, -1));
      return;
    }
    if (k === "=") {
      if (evalVal !== null) setTarget(String(evalVal));
      return;
    }
    setTarget((prev) => prev + k);
  };

  const commitSave = async () => {
    setError(null);
    const resolvedAmount = amountExpr.trim() === "" ? 0 : evaluated;
    if (resolvedAmount === null) {
      setError("Enter a valid amount");
      setActiveField("amount");
      return;
    }
    if (type !== "transfer" && !categoryId && !(editingId && !initial?.categoryId)) {
      setError("Select a category");
      setActiveField(null);
      return;
    }
    if (!accountId) {
      setError("Select an account");
      setActiveField(null);
      return;
    }
    if (type === "transfer") {
      if (!toAccountId) {
        setError("Select a destination account");
        setActiveField(null);
        return;
      }
      if (toAccountId === accountId && fromLeg === toLeg) {
        setError(
          equityIds.has(accountId)
            ? "From and To must be different: pick Cash on one side and Equity on the other"
            : "From and To accounts must be different",
        );
        setActiveField(null);
        return;
      }
    }

    setSaving(true);
    try {
      const ts = combineDateTimeMs(date, timeStr);
      const finalType: TxType =
        editingId && (initial?.type === "adjust_in" || initial?.type === "adjust_out") && type === initialEntryType
          ? initial.type
          : type;

      const hasRealValueInput = showRealValueField && creditRealValueStr.trim() !== "";
      const parsedRealValue = hasRealValueInput ? evaluatedRealValue : null;
      if (hasRealValueInput && (parsedRealValue === null || !Number.isFinite(parsedRealValue))) {
        setError("Enter a valid real value");
        setActiveField("realValue");
        setSaving(false);
        return;
      }

      const hasPoints = showPoints && pointsStr.trim() !== "";
      const hasCashPrice = showPoints && cashPriceStr.trim() !== "";
      if ((hasPoints || hasCashPrice) && !evaluatedPoints) {
        setError("Enter how many points you used");
        setActiveField("points");
        setSaving(false);
        return;
      }
      if (hasCashPrice && evaluatedCashPrice === null) {
        setError("Enter a valid cash price");
        setActiveField("cashPrice");
        setSaving(false);
        return;
      }

      await upsertTransaction({
        id: editingId,
        date,
        timestamp: ts,
        type: finalType,
        amount: resolvedAmount,
        amountMain: computedMain ?? resolvedAmount,
        currencyIso,
        accountId,
        toAccountId: type === "transfer" ? toAccountId : null,
        accountLeg: fromLeg === "equity" ? "equity" : null,
        toAccountLeg: type === "transfer" && toLeg === "equity" ? "equity" : null,
        categoryId: type === "transfer" ? null : categoryId || null,
        groupId: initial?.groupId ?? null,
        creditBenefitId: showCreditPicker && creditBenefitId ? creditBenefitId : null,
        creditPeriodKey: showCreditPicker && creditBenefitId && creditPeriodKey ? creditPeriodKey : null,
        creditRealValue:
          showRealValueField && parsedRealValue !== null
            ? Math.round(parsedRealValue * 100) / 100
            : null,
        points: hasPoints && evaluatedPoints ? Math.round(evaluatedPoints) : null,
        pointsCashPrice:
          hasCashPrice && evaluatedCashPrice !== null ? Math.round(evaluatedCashPrice * 100) / 100 : null,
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
    if (!editingId) return;
    if (!confirm("Delete this transaction?")) return;
    await deleteTransaction(editingId);
    onClose();
  };

  const accentClass = type === "income" ? "is-income" : type === "transfer" ? "is-transfer" : "is-expense";

  return (
    <div
      className="modal-backdrop mm-entry-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`modal-sheet mm-entry-sheet ${accentClass}`}
        role="dialog"
        aria-modal="true"
        aria-label={editingId ? "Edit transaction" : "New transaction"}
      >
        {/* Top bar matching Money Manager: ← Expense */}
        <div className="mm-entry-header">
          <div className="modal-header-left">
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Back">
              <ArrowLeft size={20} />
            </button>
            <h3>
              {editingId
                ? "Edit"
                : type === "income"
                  ? "Income"
                  : type === "transfer"
                    ? transferLabel
                    : "Expense"}
            </h3>
          </div>
          <div className="modal-header-actions">
            {editingId && (
              <button type="button" className="icon-btn danger" onClick={handleDelete} aria-label="Delete">
                <Trash2 size={18} />
              </button>
            )}
          </div>
        </div>

        {/* 3 tabs: Income | Expense | Transfer */}
        <div className="mm-type-bar">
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

        {/* Clean Money Manager underline form */}
        <div className={`mm-entry-body ${noteSuggestions.length > 0 ? "note-suggest-open" : ""}`}>
          {error && <div className="alert-error">{error}</div>}

          {/* Date + Time inline row (zero white box, identical to Money Manager screenshot!) */}
          <div className="mm-form-row">
            <span className="mm-form-label">Date</span>
            <div className="mm-form-field mm-datetime-field">
              <label className="mm-inline-pick-btn">
                <span>{fmtMmDate(date)}</span>
                <input
                  type="date"
                  className="date-native-overlay"
                  value={date}
                  onChange={(e) => {
                    if (e.target.value) setDate(e.target.value);
                  }}
                />
              </label>
              <label className="mm-inline-pick-btn mono">
                <span>{timeStr}</span>
                <input
                  type="time"
                  className="date-native-overlay"
                  value={timeStr}
                  onChange={(e) => {
                    if (e.target.value) setTimeStr(e.target.value);
                  }}
                />
              </label>
            </div>
          </div>

          {/* Amount underline row (auto currency from account, taps open Money Manager docked numpad) */}
          <div
            className={`mm-form-row ${activeField === "amount" ? "focused" : ""}`}
            onClick={() => setActiveField("amount")}
          >
            <span className="mm-form-label">Amount</span>
            <div className="mm-form-field mm-amount-line">
              <span className="mm-amount-cur">{currencySymbol}</span>
              <span className={`mm-amount-val mono ${amountExpr ? "" : "placeholder"}`}>
                {amountExpr || "0.00"}
              </span>
              {evaluated !== null && isExpression(amountExpr) && (
                <span className="mm-amount-eval mono">= {evaluated.toFixed(2)}</span>
              )}
              {canAddPoints && !pointsOpen && (
                <button
                  type="button"
                  className="mm-points-add"
                  aria-label="Add points or miles"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPointsOpen(true);
                    setActiveField("points");
                  }}
                >
                  <Plus size={12} /> Points
                </button>
              )}
            </div>
          </div>

          {isForeign && (
            <div className="mm-form-row">
              <span className="mm-form-label">{mainIso}</span>
              <div className="mm-form-field mm-fx-line">
                <span className="muted-sm">≈</span>
                <input
                  type="number"
                  step="0.01"
                  className="mm-plain-input mono"
                  placeholder={evaluated !== null ? (evaluated * rateToMain).toFixed(2) : "0.00"}
                  value={customMainOverride}
                  onFocus={() => setActiveField(null)}
                  onChange={(e) => setCustomMainOverride(e.target.value)}
                />
                <span className="muted-sm">({currencyIso} × {rateToMain})</span>
              </div>
            </div>
          )}

          {/* Points or miles used, what it would have cost in cash, and the resulting cents per point */}
          {showPoints && (
            <>
              <div
                className={`mm-form-row ${activeField === "points" ? "focused" : ""}`}
                onClick={() => setActiveField("points")}
              >
                <span className="mm-form-label">Points</span>
                <div className="mm-form-field mm-amount-line">
                  <span className={`mm-amount-val mono ${pointsStr ? "" : "placeholder"}`}>
                    {/^\d+$/.test(pointsStr) ? Number(pointsStr).toLocaleString("en-US") : pointsStr || "0"}
                  </span>
                  {evaluatedPoints !== null && isExpression(pointsStr) && (
                    <span className="mm-amount-eval mono">= {evaluatedPoints.toLocaleString("en-US")}</span>
                  )}
                  <button
                    type="button"
                    className="mm-points-remove"
                    aria-label="Remove points"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPointsStr("");
                      setCashPriceStr("");
                      setPointsOpen(false);
                      setActiveField(null);
                    }}
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
              <div
                className={`mm-form-row ${activeField === "cashPrice" ? "focused" : ""}`}
                onClick={() => setActiveField("cashPrice")}
              >
                <span className="mm-form-label">Cash price</span>
                <div className="mm-form-field mm-amount-line">
                  <span className="mm-amount-cur">{mainSymbol}</span>
                  <span className={`mm-amount-val mono ${cashPriceStr ? "" : "placeholder"}`}>
                    {cashPriceStr || "0.00"}
                  </span>
                  {cpp !== null && (
                    <span className="mm-amount-eval mono" title="Cents per point: (cash price − amount paid) ÷ points">
                      {fmtCpp(cpp)}
                    </span>
                  )}
                </div>
              </div>
            </>
          )}

          {/* Category (Expense / Income) */}
          {type !== "transfer" && (
            <div
              className={`mm-form-row clickable ${picker === "category" ? "focused" : ""}`}
              onClick={() => {
                setActiveField(null);
                setPicker("category");
              }}
            >
              <span className="mm-form-label">Category</span>
              <div className="mm-form-field">
                <span className={categoryDisplay ? "mm-field-text" : "mm-field-placeholder"}>
                  {categoryDisplay || "Select category"}
                </span>
              </div>
            </div>
          )}

          {/* Account / From Account */}
          <div
            className={`mm-form-row clickable ${picker === "account" ? "focused" : ""}`}
            onClick={() => {
              setActiveField(null);
              setPicker("account");
            }}
          >
            <span className="mm-form-label">{type === "transfer" ? "From" : "Account"}</span>
            <div className="mm-form-field mm-acc-line">
              <span className="mm-acc-main">
                <span className={selectedAccount ? "mm-field-text" : "mm-field-placeholder"}>
                  {selectedAccount?.name || "Select account"}
                </span>
                {equityIds.has(accountId) && <LegToggle leg={fromLeg} onChange={setAccountLeg} />}
              </span>
              {selectedCurrency && selectedCurrency.iso !== mainIso && (
                <span className="badge">{selectedCurrency.iso}</span>
              )}
            </div>
          </div>

          {/* To Account (Transfer) */}
          {type === "transfer" && (
            <div
              className={`mm-form-row clickable ${picker === "toAccount" ? "focused" : ""}`}
              onClick={() => {
                setActiveField(null);
                setPicker("toAccount");
              }}
            >
              <span className="mm-form-label">To</span>
              <div className="mm-form-field mm-acc-line">
                <span className="mm-acc-main">
                  <span className={selectedToAccount ? "mm-field-text" : "mm-field-placeholder"}>
                    {selectedToAccount?.name || "Select account"}
                  </span>
                  {equityIds.has(toAccountId) && <LegToggle leg={toLeg} onChange={setToAccountLeg} />}
                </span>
                {accountId && toAccountId && (
                  <button
                    type="button"
                    className="icon-btn"
                    title="Swap From / To"
                    onClick={(e) => {
                      e.stopPropagation();
                      const prev = accountId;
                      setAccountId(toAccountId);
                      setToAccountId(prev);
                      setAccountLeg(toLeg);
                      setToAccountLeg(fromLeg);
                      setCustomMainOverride("");
                    }}
                  >
                    <ArrowRightLeft size={15} />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Linked Credit (Credit Card / credit) & Real Value (Credit Card / credit or benefits) */}
          {showCreditPicker && (
            <div
              className={`mm-form-row clickable ${picker === "creditBenefit" ? "focused" : ""}`}
              onClick={() => {
                setActiveField(null);
                setPicker("creditBenefit");
              }}
            >
              <span className="mm-form-label">Credit</span>
              <div className="mm-form-field mm-acc-line">
                <span className={selectedBenefitInfo ? "mm-field-text" : "mm-field-placeholder"}>
                  {selectedBenefitInfo
                    ? `${selectedBenefitInfo.card.name} · ${selectedBenefitInfo.benefit.name}`
                    : creditBenefitOptions.length > 0
                      ? "Select card credit (optional)"
                      : "Link a card with credits in Cards tab"}
                </span>
              </div>
            </div>
          )}

          {showCreditPicker && selectedBenefitInfo && creditPeriodOptions.length > 1 && (
            <div
              className={`mm-form-row clickable ${picker === "creditPeriod" ? "focused" : ""}`}
              onClick={() => {
                setActiveField(null);
                setPicker("creditPeriod");
              }}
            >
              <span className="mm-form-label">Period</span>
              <div className="mm-form-field mm-acc-line">
                <span className={creditPeriodKey ? "mm-field-text" : "mm-field-placeholder"}>
                  {selectedPeriodLabel}
                </span>
              </div>
            </div>
          )}

          {showRealValueField && (
            <div
              className={`mm-form-row ${activeField === "realValue" ? "focused" : ""}`}
              onClick={() => setActiveField("realValue")}
            >
              <span className="mm-form-label">Real Value</span>
              <div className="mm-form-field mm-amount-line">
                <span className="mm-amount-cur">$</span>
                <span className={`mm-amount-val mono ${creditRealValueStr ? "" : "placeholder"}`}>
                  {creditRealValueStr ||
                    (showCreditPicker && selectedBenefitInfo?.benefit.defaultRealValue != null
                      ? `${selectedBenefitInfo.benefit.defaultRealValue.toFixed(2)}`
                      : computedMain !== null
                        ? `${computedMain.toFixed(2)} (face)`
                        : "0.00")}
                </span>
                {evaluatedRealValue !== null && isExpression(creditRealValueStr) && (
                  <span className="mm-amount-eval mono">= {evaluatedRealValue.toFixed(2)}</span>
                )}
              </div>
            </div>
          )}

          {/* Note with fast history substring autocomplete */}
          <div
            ref={noteRowRef}
            className={`mm-form-row multiline mm-note-row ${activeField === "note" ? "focused" : ""}`}
          >
            <span className="mm-form-label">Note</span>
            <div className="mm-form-field mm-note-field">
              <textarea
                ref={noteInputRef}
                rows={Math.max(1, note.split("\n").length)}
                className="mm-plain-input mm-plain-textarea"
                autoComplete="off"
                placeholder=""
                value={note}
                onFocus={() => {
                  if (noteBlurTimerRef.current !== null) {
                    window.clearTimeout(noteBlurTimerRef.current);
                    noteBlurTimerRef.current = null;
                  }
                  setActiveField("note");
                  setNoteSuggestOpen(true);
                  window.requestAnimationFrame(() => {
                    noteRowRef.current?.scrollIntoView({ block: "nearest" });
                  });
                }}
                onBlur={() => {
                  noteBlurTimerRef.current = window.setTimeout(() => {
                    setNoteSuggestOpen(false);
                    noteBlurTimerRef.current = null;
                  }, 140);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setNoteSuggestOpen(false);
                }}
                onChange={(e) => {
                  setNote(e.target.value);
                  setNoteSuggestOpen(true);
                }}
              />
              {note.length > 0 && activeField === "note" && (
                <button
                  type="button"
                  className="mm-note-clear-btn"
                  aria-label="Clear note"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setNote("");
                    setNoteSuggestOpen(false);
                    noteInputRef.current?.focus();
                  }}
                >
                  <X size={12} />
                </button>
              )}
              {noteSuggestions.length > 0 && (
                <div className="mm-note-suggest-list" role="listbox" aria-label="Note history suggestions">
                  {noteSuggestions.map((s) => (
                    <button
                      key={s.note}
                      type="button"
                      role="option"
                      className="mm-note-suggest-item"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        if (noteBlurTimerRef.current !== null) {
                          window.clearTimeout(noteBlurTimerRef.current);
                          noteBlurTimerRef.current = null;
                        }
                        setNote(s.note);
                        setNoteSuggestOpen(false);
                      }}
                    >
                      <span>{s.note.slice(0, s.matchStart)}</span>
                      <span className="mm-note-match">
                        {s.note.slice(s.matchStart, s.matchStart + s.matchLen)}
                      </span>
                      <span>{s.note.slice(s.matchStart + s.matchLen)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Description (multi-line, supports \n) */}
          <div className={`mm-form-row multiline ${activeField === "memo" ? "focused" : ""}`} style={{ marginTop: 10 }}>
            <span className="mm-form-label">Description</span>
            <div className="mm-form-field">
              <textarea
                ref={memoRef}
                rows={Math.max(1, memo.split("\n").length)}
                className="mm-plain-input mm-plain-textarea"
                placeholder=""
                value={memo}
                onFocus={() => {
                  setActiveField("memo");
                  window.requestAnimationFrame(() => {
                    memoRef.current?.scrollIntoView({ block: "nearest" });
                  });
                }}
                onChange={(e) => setMemo(e.target.value)}
              />
            </div>
          </div>

          {/* Save button */}
          <div className="mm-entry-actions">
            <button
              type="button"
              className={`btn mm-save-btn ${accentClass}`}
              onClick={() => void commitSave()}
              disabled={saving}
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>

        {/* Money Manager Docked Bottom Numpad (shared by every number field) */}
        {numpad && (
          <div className="mm-docked-keypad">
            <div className="mm-keypad-bar">
              <span>{numpad.label}</span>
              <button type="button" className="icon-btn" onClick={() => setActiveField(null)} aria-label="Close keypad">
                <X size={18} />
              </button>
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
                <Delete size={22} />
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
                <Calculator size={21} />
              </button>

              <button type="button" className="numpad-key fn" onClick={() => handleKey("AC")}>AC</button>
              <button type="button" className="numpad-key" onClick={() => handleKey("0")}>0</button>
              <button type="button" className="numpad-key" onClick={() => handleKey(".")}>.</button>
              <button
                type="button"
                className="numpad-key done"
                onClick={() => {
                  if (numpad.value !== null) numpad.set(String(numpad.value));
                  // Points are only useful with a cash price, so go straight to it
                  setActiveField(activeField === "points" && !cashPriceStr ? "cashPrice" : null);
                }}
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>

      {picker === "account" && (
        <AccountPickerSheet
          db={db}
          title={type === "transfer" ? "From Account" : "Accounts"}
          value={accountId}
          withLegs
          valueLeg={fromLeg}
          onSelect={(id, leg) => {
            setAccountId(id);
            setAccountLeg(leg);
            setCustomMainOverride("");
          }}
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
          withLegs
          valueLeg={toLeg}
          excludeLeg={fromLeg}
          onSelect={(id, leg) => {
            setToAccountId(id);
            setToAccountLeg(leg);
          }}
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

      {picker === "creditBenefit" && (
        <PickerSheet
          title="Linked Card Credit"
          value={creditBenefitId}
          allowClear={{ label: "None (unlinked)" }}
          options={creditBenefitOptions}
          onSelect={(val) => {
            if (val !== creditBenefitId) setCreditPeriodKey("");
            setCreditBenefitId(val);
            if (!val) return;
            // If no account chosen yet, auto-select the active credit account linked to this benefit's card
            if (!accountId) {
              const ownerCard = liveCreditCards.find((c) => (c.credits ?? []).some((b) => b.id === val));
              if (ownerCard) {
                const matchingAcc = activeAccounts.find((a) => a.creditCardId === ownerCard.id && a.status === "active");
                if (matchingAcc) setAccountId(matchingAcc.id);
              }
            }
          }}
          onClose={() => setPicker(null)}
        />
      )}

      {picker === "creditPeriod" && (
        <PickerSheet
          title="Credit Period"
          value={creditPeriodKey}
          allowClear={{ label: autoPeriodLabel || "Auto (by date)" }}
          options={creditPeriodOptions}
          onSelect={setCreditPeriodKey}
          onClose={() => setPicker(null)}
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
