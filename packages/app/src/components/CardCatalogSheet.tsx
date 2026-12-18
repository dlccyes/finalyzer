import { useMemo, useState } from "react";
import { CreditCard, Edit2, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import {
  annualFaceValue,
  cadenceLabel,
  getBuiltInCreditCard,
  isBuiltInCreditCardId,
  newId,
  resolveCreditCardCatalog,
  shortTimeZoneLabel,
  type CreditBenefit,
  type CreditCadence,
  type CreditCardProduct,
  type CreditResetType,
  type FinDb,
} from "@finalyzer/core";
import { deleteCreditCard, upsertCreditCard } from "../data/db";
import { PillSelector } from "./PickerSheet";
import { useBackHandler } from "../utils/backStack";
import { usd } from "../utils/format";

interface CardCatalogSheetProps {
  db: FinDb;
  initialEditCardId?: string | null;
  onClose: () => void;
}

const CADENCE_OPTIONS: Array<{ value: CreditCadence; label: string }> = [
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "semiannual", label: "Semi-Annual" },
  { value: "annual", label: "Annual" },
];

const RESET_OPTIONS: Array<{ value: CreditResetType; label: string }> = [
  { value: "calendar", label: "Calendar Year" },
  { value: "member_year", label: "Member Year" },
];

const TZ_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "", label: "Local" },
  { value: "America/New_York", label: "ET" },
  { value: "America/Denver", label: "MT" },
  { value: "America/Los_Angeles", label: "PT" },
  { value: "Pacific/Honolulu", label: "HST" },
];

export function CardCatalogSheet({ db, initialEditCardId = null, onClose }: CardCatalogSheetProps) {
  useBackHandler(onClose);

  const cards = useMemo(() => resolveCreditCardCatalog(db.creditCards), [db.creditCards]);
  const customizedIds = useMemo(
    () => new Set((db.creditCards ?? []).filter((c) => !c.deletedAt).map((c) => c.id)),
    [db.creditCards],
  );
  const [query, setQuery] = useState("");
  const filteredCards = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return cards;
    return cards.filter((c) =>
      [c.name, c.issuer, ...(c.credits ?? []).map((b) => b.name)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [cards, query]);

  const accountCountByCard = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of db.accounts) {
      if (!a.deletedAt && a.status !== "deleted" && a.creditCardId) {
        m.set(a.creditCardId, (m.get(a.creditCardId) ?? 0) + 1);
      }
    }
    return m;
  }, [db.accounts]);

  const initialCard = initialEditCardId ? cards.find((c) => c.id === initialEditCardId) ?? null : null;

  const [editing, setEditing] = useState<CreditCardProduct | "new" | null>(initialCard);
  const [name, setName] = useState(initialCard?.name ?? "");
  const [issuer, setIssuer] = useState(initialCard?.issuer ?? "");
  const [annualFee, setAnnualFee] = useState(initialCard ? String(initialCard.annualFee) : "0");
  const [notes, setNotes] = useState(initialCard?.notes ?? "");
  const [credits, setCredits] = useState<CreditBenefit[]>(initialCard?.credits ?? []);

  // Inline credit benefit editor inside card editor
  const [editingBenefitId, setEditingBenefitId] = useState<string | "new" | null>(null);
  const [benName, setBenName] = useState("");
  const [benAmount, setBenAmount] = useState("");
  const [benCadence, setBenCadence] = useState<CreditCadence>("annual");
  const [benReset, setBenReset] = useState<CreditResetType>("calendar");
  const [benTz, setBenTz] = useState<string>("");
  const [benDefaultReal, setBenDefaultReal] = useState("");
  const [benNotes, setBenNotes] = useState("");

  useBackHandler(() => setEditing(null), Boolean(editing));

  const openEditor = (card: CreditCardProduct | "new") => {
    setEditingBenefitId(null);
    if (card === "new") {
      setEditing("new");
      setName("");
      setIssuer("");
      setAnnualFee("0");
      setNotes("");
      setCredits([]);
    } else {
      setEditing(card);
      setName(card.name);
      setIssuer(card.issuer ?? "");
      setAnnualFee(String(card.annualFee ?? 0));
      setNotes(card.notes ?? "");
      setCredits([...(card.credits ?? [])]);
    }
  };

  const openBenefitEditor = (b: CreditBenefit | "new") => {
    if (b === "new") {
      setEditingBenefitId("new");
      setBenName("");
      setBenAmount("");
      setBenCadence("annual");
      setBenReset("calendar");
      setBenTz("");
      setBenDefaultReal("");
      setBenNotes("");
    } else {
      setEditingBenefitId(b.id);
      setBenName(b.name);
      setBenAmount(String(b.amount));
      setBenCadence(b.cadence);
      setBenReset(b.resetType);
      setBenTz(b.expirationTimeZone ?? "");
      setBenDefaultReal(b.defaultRealValue != null ? String(b.defaultRealValue) : "");
      setBenNotes(b.notes ?? "");
    }
  };

  const commitBenefit = () => {
    const trimmed = benName.trim();
    const amt = Number(benAmount);
    if (!trimmed || !Number.isFinite(amt) || amt <= 0) return;
    const defReal = benDefaultReal.trim() !== "" ? Number(benDefaultReal) : null;
    const item: CreditBenefit = {
      id: editingBenefitId === "new" || !editingBenefitId ? newId("ben") : editingBenefitId,
      name: trimmed,
      amount: Math.round(amt * 100) / 100,
      cadence: benCadence,
      resetType: benReset,
      expirationTimeZone: benTz || null,
      defaultRealValue: defReal !== null && Number.isFinite(defReal) && defReal >= 0 ? Math.round(defReal * 100) / 100 : null,
      notes: benNotes.trim() || undefined,
      active: true,
    };
    setCredits((prev) => {
      const idx = prev.findIndex((x) => x.id === item.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = item;
        return next;
      }
      return [...prev, item];
    });
    setEditingBenefitId(null);
  };

  const removeBenefit = (id: string) => {
    setCredits((prev) => prev.filter((x) => x.id !== id));
    if (editingBenefitId === id) setEditingBenefitId(null);
  };

  const saveCard = async () => {
    if (!name.trim()) return;
    const af = Number(annualFee);
    await upsertCreditCard({
      id: editing === "new" ? undefined : editing?.id,
      name: name.trim(),
      issuer: issuer.trim() || undefined,
      annualFee: Number.isFinite(af) && af >= 0 ? Math.round(af * 100) / 100 : 0,
      credits,
      notes: notes.trim() || undefined,
      order: editing === "new" ? cards.length : (editing?.order ?? 0),
    });
    setEditing(null);
  };

  const totalAnnualCredits = credits.reduce((s, b) => (b.active === false ? s : s + annualFaceValue(b)), 0);

  return (
    <div
      className="modal-backdrop picker-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet tall wide" role="dialog" aria-modal="true" aria-label="Credit Card Catalog">
        <div className="sheet-handle-wrap">
          <span className="sheet-handle" />
        </div>
        <div className="modal-header">
          <div>
            <h3>Underlying Credit Cards</h3>
            <p className="muted-sm">Define annual fees &amp; credit mechanisms per card product</p>
          </div>
          <div className="modal-header-actions">
            {!editing && (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => openEditor("new")}>
                <Plus size={14} /> Add Card
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="modal-body">
          {editing ? (
            <div className="inline-editor-card">
              <div className="group-head">
                <strong>{editing === "new" ? "New Credit Card Product" : `Edit ${editing.name}`}</strong>
                <button type="button" className="icon-btn" onClick={() => setEditing(null)}>
                  <X size={16} />
                </button>
              </div>
              <div className="stack-form">
                <div className="field-row">
                  <label>Card Name</label>
                  <input
                    type="text"
                    placeholder="e.g. Amex Gold, Bilt Palladium, Chase Sapphire Preferred"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="field-grid-2">
                  <div className="field-row">
                    <label>Issuer</label>
                    <input
                      type="text"
                      placeholder="e.g. Amex, Chase, Cardless"
                      value={issuer}
                      onChange={(e) => setIssuer(e.target.value)}
                    />
                  </div>
                  <div className="field-row">
                    <label>Annual Fee ($)</label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      value={annualFee}
                      onChange={(e) => setAnnualFee(e.target.value)}
                    />
                  </div>
                </div>
                <div className="field-row">
                  <label>Notes (optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. 1st year AF waived"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>

                {/* Credit mechanisms section */}
                <div className="cc-ben-section">
                  <div className="group-head" style={{ marginBottom: 6 }}>
                    <span className="eyebrow">
                      Credit Mechanisms ({credits.length} · {usd(totalAnnualCredits, 0)}/yr)
                    </span>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => openBenefitEditor("new")}
                    >
                      <Plus size={13} /> Add Credit
                    </button>
                  </div>

                  {editingBenefitId && (
                    <div className="cc-ben-editor">
                      <div className="field-row">
                        <label>Credit Name</label>
                        <input
                          type="text"
                          placeholder="e.g. Resy Credit, Annual Bilt Cash, Hotel Credit"
                          value={benName}
                          onChange={(e) => setBenName(e.target.value)}
                        />
                      </div>
                      <div className="field-grid-2">
                        <div className="field-row">
                          <label>Amount per Period ($)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            placeholder="e.g. 50"
                            value={benAmount}
                            onChange={(e) => setBenAmount(e.target.value)}
                          />
                        </div>
                        <div className="field-row">
                          <label>Default Real Value (optional)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            placeholder="Same as face"
                            value={benDefaultReal}
                            onChange={(e) => setBenDefaultReal(e.target.value)}
                          />
                        </div>
                      </div>
                      <div className="field-row">
                        <label>Cadence</label>
                        <PillSelector
                          value={benCadence}
                          onChange={setBenCadence}
                          options={CADENCE_OPTIONS}
                        />
                      </div>
                      <div className="field-row">
                        <label>Reset Cycle</label>
                        <PillSelector
                          value={benReset}
                          onChange={setBenReset}
                          options={RESET_OPTIONS}
                        />
                      </div>
                      <div className="field-row">
                        <label>Expiration Timezone</label>
                        <PillSelector
                          value={benTz}
                          onChange={setBenTz}
                          options={TZ_OPTIONS}
                        />
                      </div>
                      <div className="field-row">
                        <label>Details / Terms (optional)</label>
                        <input
                          type="text"
                          placeholder="e.g. min 2-night stay, Grubhub/Five Guys"
                          value={benNotes}
                          onChange={(e) => setBenNotes(e.target.value)}
                        />
                      </div>
                      <div className="btn-row" style={{ justifyContent: "flex-end" }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => setEditingBenefitId(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={commitBenefit}
                        >
                          {editingBenefitId === "new" ? "Add Credit" : "Update Credit"}
                        </button>
                      </div>
                    </div>
                  )}

                  {credits.length === 0 ? (
                    <p className="muted-sm">No statement credits configured on this card yet.</p>
                  ) : (
                    <div className="cc-ben-edit-list">
                      {credits.map((b) => (
                        <div key={b.id} className="cc-ben-edit-row">
                          <div className="cc-ben-edit-info">
                            <strong>{b.name}</strong>
                            <span className="muted-sm">
                              {usd(b.amount)} · {cadenceLabel(b.cadence)} ·{" "}
                              {b.resetType === "member_year" ? "Member yr" : "Calendar"}
                              {b.expirationTimeZone ? ` · ${shortTimeZoneLabel(b.expirationTimeZone)}` : ""}
                              {b.defaultRealValue != null && ` · Est. real ${usd(b.defaultRealValue)}`}
                            </span>
                            {b.notes && <span className="muted-sm">{b.notes}</span>}
                          </div>
                          <div className="row-actions">
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`Edit ${b.name}`}
                              onClick={() => openBenefitEditor(b)}
                            >
                              <Edit2 size={14} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn danger"
                              aria-label={`Remove ${b.name}`}
                              onClick={() => removeBenefit(b.id)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="btn-row" style={{ justifyContent: "space-between", marginTop: 4 }}>
                  {editing !== "new" ? (
                    <div className="row-actions">
                      {isBuiltInCreditCardId(editing.id) && customizedIds.has(editing.id) && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={async () => {
                            const def = getBuiltInCreditCard(editing.id);
                            if (!def) return;
                            await upsertCreditCard({
                              id: def.id,
                              name: def.name,
                              issuer: def.issuer,
                              annualFee: def.annualFee,
                              credits: [...def.credits],
                              notes: def.notes,
                              order: def.order,
                            });
                            setEditing(null);
                          }}
                        >
                          <RotateCcw size={13} /> Reset Default
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm danger-text"
                        onClick={async () => {
                          if (!confirm(`Delete card "${editing.name}"? Linked accounts will be unlinked.`)) return;
                          await deleteCreditCard(editing.id);
                          setEditing(null);
                        }}
                      >
                        <Trash2 size={14} /> {isBuiltInCreditCardId(editing.id) ? "Hide Card" : "Delete Card"}
                      </button>
                    </div>
                  ) : (
                    <span />
                  )}
                  <div className="row-actions">
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => void saveCard()}>
                      Save Card
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : cards.length === 0 ? (
            <div className="empty-card">
              <p>No underlying credit cards defined yet.</p>
              <p className="muted-sm">
                Add card products (like Amex Gold, Bilt Palladium, or Chase Sapphire Preferred) with their annual fees and credit rules, then link your credit card accounts to them.
              </p>
            </div>
          ) : (
            <>
              <div className="picker-search" style={{ marginBottom: 10 }}>
                <Search size={15} />
                <input
                  type="search"
                  placeholder="Search built-in & custom cards…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <div className="cat-mgr-list">
                {filteredCards.map((card) => {
                  const liveCredits = (card.credits ?? []).filter((b) => b.active !== false);
                  const annualCr = liveCredits.reduce((s, b) => s + annualFaceValue(b), 0);
                  const linkedCount = accountCountByCard.get(card.id) ?? 0;
                  const builtIn = isBuiltInCreditCardId(card.id);
                  const customized = builtIn && customizedIds.has(card.id);
                  return (
                    <div key={card.id} className="cat-mgr-card">
                      <div className="cat-mgr-row">
                        <div className="group-head-left" style={{ minWidth: 0 }}>
                          <span className="group-icon">
                            <CreditCard size={15} />
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <strong>{card.name}</strong>
                              {builtIn && (
                                <span className="badge">{customized ? "Customized" : "Built-in"}</span>
                              )}
                            </div>
                            <div className="muted-sm">
                              {[
                                card.issuer,
                                `AF ${usd(card.annualFee, 0)}`,
                                `${liveCredits.length} credit${liveCredits.length === 1 ? "" : "s"} (${usd(annualCr, 0)}/yr)`,
                                linkedCount > 0 ? `${linkedCount} linked` : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Edit ${card.name}`}
                          onClick={() => openEditor(card)}
                        >
                          <Edit2 size={15} />
                        </button>
                      </div>
                      {liveCredits.length > 0 && (
                        <div className="cc-catalog-chips">
                          {liveCredits.map((b) => (
                            <span key={b.id} className="cc-chip">
                              {b.name}: {usd(b.amount, 0)}/
                              {b.cadence === "monthly"
                                ? "mo"
                                : b.cadence === "quarterly"
                                  ? "qtr"
                                  : b.cadence === "semiannual"
                                    ? "6mo"
                                    : "yr"}
                              {b.resetType === "member_year" ? " (MY)" : ""}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
