import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Edit2,
  Layers,
  Link2,
  Plus,
  X,
} from "lucide-react";
import {
  cadenceLabel,
  categoryIdsWithRole,
  computeCreditCardDashboard,
  findCashbackCreditCategoryId,
  resolveCreditCardCatalog,
  todayIso,
  type Account,
  type CreditBenefitSummary,
  type CreditCardAccountSummary,
  type FinDb,
  type Transaction,
} from "@finalyzer/core";
import { upsertAccount } from "../data/db";
import { CardCatalogSheet } from "../components/CardCatalogSheet";
import { PickerField, PickerSheet } from "../components/PickerSheet";
import { TransactionSheet } from "../components/TransactionSheet";
import { useBackHandler } from "../utils/backStack";
import { usd } from "../utils/format";

interface CardsScreenProps {
  db: FinDb;
}

interface QuickLogPreset {
  accountId?: string;
  categoryId?: string;
  creditBenefitId?: string;
  amount?: string;
  note?: string;
}

function fmtShortWindow(start: string, end: string): string {
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const fmt = (iso: string, includeYear: boolean) => {
    const [y, m, d] = iso.split("-").map(Number);
    const base = `${MONTHS[(m || 1) - 1]} ${d}`;
    return includeYear ? `${base}, ${String(y).slice(2)}` : base;
  };
  const crossYear = start.slice(0, 4) !== end.slice(0, 4);
  return `${fmt(start, crossYear)} – ${fmt(end, crossYear)}`;
}

function daysBadgeText(daysLeft: number): string {
  if (daysLeft < 0) return "Expired";
  if (daysLeft === 0) return "Today";
  if (daysLeft === 1) return "1d left";
  return `${daysLeft}d left`;
}

export function CardsScreen({ db }: CardsScreenProps) {
  const today = todayIso();
  const currentYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(currentYear);
  const [expiringFilter, setExpiringFilter] = useState<"soon" | "all">("soon");
  const [collapsedCards, setCollapsedCards] = useState<Set<string>>(() => new Set());
  const [showUnlinked, setShowUnlinked] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogEditCardId, setCatalogEditCardId] = useState<string | null>(null);

  // Account link & startDate quick editor
  const [linkingAccount, setLinkingAccount] = useState<Account | null>(null);
  const [linkCardId, setLinkCardId] = useState("");
  const [linkStartDate, setLinkStartDate] = useState("");
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);

  // Benefit drill-down modal (view linked transactions for a benefit)
  const [inspectBenefit, setInspectBenefit] = useState<{
    accountId: string;
    benefitId: string;
  } | null>(null);

  // Unlinked cashback/credit txs modal
  const [unlinkedTxsOpen, setUnlinkedTxsOpen] = useState(false);

  // Transaction editor / quick credit log
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [quickLog, setQuickLog] = useState<QuickLogPreset | null>(null);

  useBackHandler(() => setCatalogOpen(false), catalogOpen);
  useBackHandler(() => setLinkingAccount(null), Boolean(linkingAccount));
  useBackHandler(() => setInspectBenefit(null), Boolean(inspectBenefit));
  useBackHandler(() => setUnlinkedTxsOpen(false), unlinkedTxsOpen);

  const dashboard = useMemo(
    () => computeCreditCardDashboard(db, { year, expiringDays: 31 }),
    [db, year],
  );

  const creditCatId = useMemo(() => findCashbackCreditCategoryId(db.categories), [db.categories]);
  const liveProducts = useMemo(
    () => resolveCreditCardCatalog(db.creditCards),
    [db.creditCards],
  );
  const accById = useMemo(() => new Map(db.accounts.map((a) => [a.id, a])), [db.accounts]);

  const visibleExpiring = useMemo(() => {
    if (expiringFilter === "all") return dashboard.expiringCredits;
    const soon = dashboard.expiringCredits.filter((e) => e.isExpiringSoon);
    return soon.length > 0 ? soon : dashboard.expiringCredits.slice(0, 5);
  }, [dashboard.expiringCredits, expiringFilter]);

  const soonCount = useMemo(
    () => dashboard.expiringCredits.filter((e) => e.isExpiringSoon).length,
    [dashboard.expiringCredits],
  );

  const unlinkedCreditTxs = useMemo(() => {
    if (!unlinkedTxsOpen) return [];
    const creditCatIds = categoryIdsWithRole(db.categories, "card_credit");
    return db.transactions
      .filter(
        (t) =>
          !t.deletedAt &&
          !t.creditBenefitId &&
          t.date.startsWith(`${year}-`) &&
          creditCatIds.has(t.categoryId ?? ""),
      )
      .sort((a, b) => (a.date !== b.date ? (a.date > b.date ? -1 : 1) : b.timestamp - a.timestamp));
  }, [db.transactions, db.categories, year, unlinkedTxsOpen]);

  const inspectedDetail = useMemo<{
    card: CreditCardAccountSummary;
    ben: CreditBenefitSummary;
  } | null>(() => {
    if (!inspectBenefit) return null;
    const card = dashboard.cards.find((c) => c.account.id === inspectBenefit.accountId);
    const ben = card?.benefits.find((b) => b.benefit.id === inspectBenefit.benefitId);
    return card && ben ? { card, ben } : null;
  }, [dashboard.cards, inspectBenefit]);

  const toggleCollapse = (accId: string) => {
    setCollapsedCards((prev) => {
      const next = new Set(prev);
      if (next.has(accId)) next.delete(accId);
      else next.add(accId);
      return next;
    });
  };

  const openLinkEditor = (acc: Account) => {
    setLinkingAccount(acc);
    setLinkCardId(acc.creditCardId ?? "");
    setLinkStartDate(acc.startDate ?? "");
  };

  const saveAccountLink = async () => {
    if (!linkingAccount) return;
    await upsertAccount({
      ...linkingAccount,
      creditCardId: linkCardId || null,
      startDate: linkStartDate.trim() || null,
    });
    setLinkingAccount(null);
  };

  const openQuickLog = (preset: QuickLogPreset) => {
    setQuickLog({
      ...preset,
      categoryId: preset.categoryId ?? creditCatId ?? undefined,
    });
  };

  const netRealProfit = dashboard.netFeeReal <= 0;

  return (
    <div className="page-pad cards-pad">
      {/* Summary Strip */}
      <div className="summary-strip">
        <div className="strip-cell">
          <span className="eyebrow">Annual Fees</span>
          <span className="val">{usd(dashboard.totalAnnualFees, 0)}</span>
        </div>
        <div className="strip-cell">
          <span className="eyebrow">Credits Used</span>
          <span className="val amt-inc">{usd(dashboard.totalUsedFace, 0)}</span>
          {Math.abs(dashboard.totalUsedReal - dashboard.totalUsedFace) > 0.01 && (
            <span className="cc-strip-sub">Real {usd(dashboard.totalUsedReal, 0)}</span>
          )}
        </div>
        <div className="strip-cell">
          <span className="eyebrow">{netRealProfit ? "Net Ahead" : "Net Fee"}</span>
          <span className={`val ${netRealProfit ? "amt-inc" : "amt-exp"}`}>
            {netRealProfit
              ? `+${usd(Math.abs(dashboard.netFeeReal), 0)}`
              : usd(dashboard.netFeeReal, 0)}
          </span>
          <span className="cc-strip-sub">
            {usd(dashboard.totalRemainingCurrentFace, 0)} open
          </span>
        </div>
      </div>

      {/* Action Bar */}
      <div className="action-bar wrap">
        <div className="year-nav">
          <button
            type="button"
            className="icon-btn"
            aria-label="Previous year"
            onClick={() => setYear((y) => y - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          <strong className="mono">{year}</strong>
          <button
            type="button"
            className="icon-btn"
            aria-label="Next year"
            onClick={() => setYear((y) => y + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
        <div className="row-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setCatalogEditCardId(null);
              setCatalogOpen(true);
            }}
          >
            <Layers size={14} /> Cards ({liveProducts.length})
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => openQuickLog({})}
          >
            <Plus size={14} /> Log Credit
          </button>
        </div>
      </div>

      {/* Unlinked Cashback/Credit Transactions Helper */}
      {dashboard.unlinkedCreditTxCount > 0 && (
        <button
          type="button"
          className="cc-banner-btn"
          onClick={() => setUnlinkedTxsOpen(true)}
        >
          <Link2 size={14} />
          <span>
            {dashboard.unlinkedCreditTxCount} credit transaction
            {dashboard.unlinkedCreditTxCount === 1 ? "" : "s"} in {year} not linked to a card benefit
          </span>
          <ChevronRight size={14} />
        </button>
      )}

      {/* Expiring & Remaining Credits */}
      {dashboard.expiringCredits.length > 0 && (
        <div className="card cc-expiring-card">
          <div className="group-head" style={{ marginBottom: 8 }}>
            <div className="group-head-left">
              <AlertTriangle size={15} className="cc-warn-icon" />
              <strong>Expiring Credits</strong>
            </div>
            <div className="cc-mini-toggle">
              <button
                type="button"
                className={expiringFilter === "soon" ? "active" : ""}
                onClick={() => setExpiringFilter("soon")}
              >
                ≤31d ({soonCount})
              </button>
              <button
                type="button"
                className={expiringFilter === "all" ? "active" : ""}
                onClick={() => setExpiringFilter("all")}
              >
                All ({dashboard.expiringCredits.length})
              </button>
            </div>
          </div>

          <div className="cc-exp-list">
            {visibleExpiring.map((item) => {
              const urgency =
                item.daysLeft <= 7 ? "critical" : item.daysLeft <= 31 ? "soon" : "calm";
              return (
                <div
                  key={`${item.account.id}:${item.benefit.id}:${item.period.key}`}
                  className="cc-exp-row"
                >
                  <div
                    className="cc-exp-main clickable"
                    onClick={() =>
                      setInspectBenefit({
                        accountId: item.account.id,
                        benefitId: item.benefit.id,
                      })
                    }
                  >
                    <div className="cc-exp-top">
                      <span className="cc-exp-name">{item.benefit.name}</span>
                      <span className={`cc-days-pill ${urgency}`}>
                        {daysBadgeText(item.daysLeft)}
                        {item.expirationTzLabel ? ` · ${item.expirationTzLabel}` : ""}
                      </span>
                    </div>
                    <div className="muted-sm">
                      {item.account.name} · {fmtShortWindow(item.period.startDate, item.period.endDate)}
                    </div>
                  </div>
                  <div className="cc-exp-right">
                    <span className="mono cc-exp-rem">
                      {usd(item.period.remainingFace)}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm cc-log-btn"
                      onClick={() =>
                        openQuickLog({
                          accountId: item.account.id,
                          creditBenefitId: item.benefit.id,
                          amount: String(item.period.remainingFace),
                          note: `${item.product.name} ${item.benefit.name}`,
                        })
                      }
                    >
                      + Log
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Linked Credit Cards Breakdown */}
      {dashboard.cards.length === 0 ? (
        <div className="card empty-card">
          <p>No credit cards linked yet.</p>
          <p className="muted-sm">
            Create underlying cards in <strong>Cards</strong> and link them to your credit card accounts to track annual fees, credits, real values, and expiration dates.
          </p>
        </div>
      ) : (
        dashboard.cards.map((card) => {
          const isCollapsed = collapsedCards.has(card.account.id);
          const cardAhead = card.netFeeReal <= 0;
          return (
            <div key={card.account.id} className={`card group-card ${isCollapsed ? "is-collapsed" : ""}`}>
              <div
                className={`group-head clickable ${isCollapsed ? "collapsed" : ""}`}
                role="button"
                tabIndex={0}
                aria-expanded={!isCollapsed}
                onClick={() => toggleCollapse(card.account.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    toggleCollapse(card.account.id);
                  }
                }}
              >
                <div className="group-head-left" style={{ minWidth: 0 }}>
                  <span className="group-chevron" aria-hidden="true">
                    {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="cc-card-title">{card.account.name}</div>
                    <div className="muted-sm cc-card-sub">
                      <div>{card.product.name}</div>
                      <div className="cc-card-dates">
                        <span>
                          {card.annualFee > 0 ? `AF ${usd(card.annualFee)}` : "No AF recorded"}
                          {card.startDate && " ·"}
                        </span>
                        {card.startDate && <span>Since {card.startDate}</span>}
                        {card.startDate && card.nextRenewalDate && card.daysUntilRenewal != null && (
                          <span>(renews {card.nextRenewalDate.slice(5)})</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="row-actions">
                  <span className={`cc-net-pill ${cardAhead ? "ahead" : "behind"}`}>
                    {cardAhead
                      ? `+${usd(Math.abs(card.netFeeReal), 0)}`
                      : `−${usd(card.netFeeReal, 0)}`}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Edit card link & start date"
                    onClick={(e) => {
                      e.stopPropagation();
                      openLinkEditor(card.account);
                    }}
                  >
                    <Edit2 size={14} />
                  </button>
                </div>
              </div>

              {!isCollapsed && (
                <div className="cc-card-body">
                  <div className="cc-kpi-line">
                    <span>
                      Credits <strong>{usd(card.usedFace)}</strong>
                      {card.availableFace > 0 && ` / ${usd(card.availableFace)}`}
                    </span>
                    {card.benefitsReal > 0 && (
                      <span>
                        Benefits <strong>{usd(card.benefitsReal)}</strong>
                      </span>
                    )}
                    {Math.abs(card.usedReal - (card.usedFace + card.benefitsFace)) > 0.01 && (
                      <span>
                        Real <strong>{usd(card.usedReal)}</strong>
                      </span>
                    )}
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => {
                        setCatalogEditCardId(card.product.id);
                        setCatalogOpen(true);
                      }}
                    >
                      Edit rules
                    </button>
                  </div>

                  {card.benefits.length === 0 ? (
                    <p className="muted-sm" style={{ padding: "4px 0" }}>
                      No statement credits on {card.product.name}.
                    </p>
                  ) : (
                    <div className="cc-ben-list">
                      {card.benefits.map((b) => {
                        const pct =
                          b.availableFace > 0
                            ? Math.min(100, Math.round((b.usedFace / b.availableFace) * 100))
                            : 0;
                        const cur = b.currentPeriod;
                        const curDone = cur ? cur.status === "used" : b.remainingCurrentFace <= 0.005;
                        return (
                          <div key={b.benefit.id} className="cc-ben-item">
                            <div
                              className="cc-ben-top clickable"
                              onClick={() =>
                                setInspectBenefit({
                                  accountId: card.account.id,
                                  benefitId: b.benefit.id,
                                })
                              }
                            >
                              <div className="cc-ben-title-wrap">
                                <span className="cc-ben-name">{b.benefit.name}</span>
                                <span className="cc-cadence-tag">
                                  {usd(b.benefit.amount, 0)} · {cadenceLabel(b.benefit.cadence)}
                                  {b.benefit.resetType === "member_year" ? " · MY" : ""}
                                </span>
                                {b.needsStartDate && (
                                  <span className="cc-days-pill soon">Set start date</span>
                                )}
                              </div>
                              <div className="cc-ben-amounts">
                                <span className="mono">
                                  <strong>{usd(b.usedFace)}</strong> / {usd(b.availableFace)}
                                </span>
                                {Math.abs(b.usedReal - b.usedFace) > 0.01 && (
                                  <span className="muted-sm">Real {usd(b.usedReal)}</span>
                                )}
                              </div>
                            </div>

                            <div className="cc-progress-track">
                              <div
                                className={`cc-progress-fill ${pct >= 100 ? "done" : pct > 0 ? "partial" : ""}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>

                            {/* Period pips for monthly / quarterly / semiannual */}
                            {b.periods.length > 1 && (
                              <div className="cc-pips">
                                {b.periods.map((p) => (
                                  <span
                                    key={p.key}
                                    className={`cc-pip status-${p.status} ${p.isCurrent ? "is-current" : ""} ${p.isExpired && p.status !== "used" && p.status !== "before_start" ? "is-missed" : ""}`}
                                    title={`${p.label} (${p.startDate} to ${p.endDate}): ${usd(p.usedFace)} / ${usd(p.targetAmount)}`}
                                  >
                                    {p.label}
                                  </span>
                                ))}
                              </div>
                            )}

                            <div className="cc-ben-foot">
                              <span className="muted-sm">
                                {cur ? (
                                  curDone ? (
                                    <span className="cc-done-inline">
                                      <CheckCircle2 size={12} /> {cur.label} used ({fmtShortWindow(cur.startDate, cur.endDate)})
                                    </span>
                                  ) : (
                                    <>
                                      {cur.label}: {usd(cur.remainingFace)} left ·{" "}
                                      <strong className={cur.daysLeft <= 31 ? "cc-warn-text" : ""}>
                                        {daysBadgeText(cur.daysLeft)}
                                      </strong>{" "}
                                      ({fmtShortWindow(cur.startDate, cur.endDate)}
                                      {b.expirationTzLabel ? ` · ${b.expirationTzLabel}` : ""})
                                    </>
                                  )
                                ) : (
                                  `${fmtShortWindow(b.cycleStartDate, b.cycleEndDate)}`
                                )}
                              </span>
                              <button
                                type="button"
                                className="btn-link"
                                onClick={() =>
                                  openQuickLog({
                                    accountId: card.account.id,
                                    creditBenefitId: b.benefit.id,
                                    amount: String(
                                      cur && cur.remainingFace > 0 ? cur.remainingFace : b.benefit.amount,
                                    ),
                                    note: `${card.product.name} ${b.benefit.name}`,
                                  })
                                }
                              >
                                + Log
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })
      )}

      {/* Collapsed Link Card Drawer (only cards with credits need to be linked) */}
      {dashboard.unlinkedAccounts.length > 0 && (
        <div className={`card group-card ${!showUnlinked ? "is-collapsed" : ""}`}>
          <div
            className={`group-head clickable ${!showUnlinked ? "collapsed" : ""}`}
            role="button"
            tabIndex={0}
            aria-expanded={showUnlinked}
            onClick={() => setShowUnlinked((v) => !v)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setShowUnlinked((v) => !v);
              }
            }}
          >
            <div className="group-head-left">
              <span className="group-chevron" aria-hidden="true">
                {showUnlinked ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>
              <CreditCard size={15} />
              <strong>Link another credit card ({dashboard.unlinkedAccounts.length})</strong>
            </div>
            <span className="muted-sm">Only cards with credits</span>
          </div>
          {showUnlinked && (
            <div className="acc-list" style={{ marginTop: 8 }}>
              {dashboard.unlinkedAccounts.map((acc) => (
                <div key={acc.id} className="acc-row">
                  <div className="acc-info">
                    <div className="acc-name">{acc.name}</div>
                    {acc.startDate && <div className="muted-sm">Since {acc.startDate}</div>}
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => openLinkEditor(acc)}
                  >
                    <Link2 size={13} /> Link Card
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Card Catalog Manager */}
      {catalogOpen && (
        <CardCatalogSheet
          db={db}
          initialEditCardId={catalogEditCardId}
          onClose={() => {
            setCatalogOpen(false);
            setCatalogEditCardId(null);
          }}
        />
      )}

      {/* Quick Account Link & Start Date Modal */}
      {linkingAccount && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLinkingAccount(null);
          }}
        >
          <div className="modal-sheet small">
            <div className="sheet-handle-wrap"><span className="sheet-handle" /></div>
            <div className="modal-header">
              <h3>{linkingAccount.name}</h3>
              <button type="button" className="icon-btn" onClick={() => setLinkingAccount(null)}>
                <X size={20} />
              </button>
            </div>
            <div className="modal-body">
              <PickerField
                label="Underlying Credit Card"
                valueLabel={
                  liveProducts.find((c) => c.id === linkCardId)?.name ?? ""
                }
                placeholder="None (unlinked)"
                onClick={() => setLinkPickerOpen(true)}
              />
              <div className="field-row">
                <label>
                  <Calendar size={12} style={{ verticalAlign: "-1px", marginRight: 4 }} />
                  Card Start Date (for member-year credits &amp; renewal)
                </label>
                <input
                  type="date"
                  value={linkStartDate}
                  onChange={(e) => setLinkStartDate(e.target.value)}
                />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setLinkingAccount(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void saveAccountLink()}>
                Save
              </button>
            </div>
          </div>

          {linkPickerOpen && (
            <PickerSheet
              title="Underlying Credit Card"
              value={linkCardId}
              allowClear={{ label: "None (unlinked)" }}
              headerAction={{
                label: "Manage Cards",
                onClick: () => {
                  setLinkPickerOpen(false);
                  setLinkingAccount(null);
                  setCatalogOpen(true);
                },
              }}
              options={liveProducts.map((c) => ({
                value: c.id,
                label: c.name,
                subtitle: [c.issuer, `${(c.credits ?? []).filter((b) => b.active !== false).length} credits`].filter(Boolean).join(" · "),
                rightText: `$${c.annualFee}/yr`,
              }))}
              onSelect={setLinkCardId}
              onClose={() => setLinkPickerOpen(false)}
            />
          )}
        </div>
      )}

      {/* Benefit Drill-Down Modal */}
      {inspectedDetail && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInspectBenefit(null);
          }}
        >
          <div className="modal-sheet tall wide">
            <div className="sheet-handle-wrap"><span className="sheet-handle" /></div>
            <div className="modal-header">
              <div>
                <h3>{inspectedDetail.ben.benefit.name}</h3>
                <p className="muted-sm">
                  {inspectedDetail.card.account.name} · {usd(inspectedDetail.ben.usedFace)} /{" "}
                  {usd(inspectedDetail.ben.availableFace)} face
                  {Math.abs(inspectedDetail.ben.usedReal - inspectedDetail.ben.usedFace) > 0.01 && (
                    <> · Real {usd(inspectedDetail.ben.usedReal)}</>
                  )}
                </p>
              </div>
              <div className="modal-header-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    const cur = inspectedDetail.ben.currentPeriod;
                    openQuickLog({
                      accountId: inspectedDetail.card.account.id,
                      creditBenefitId: inspectedDetail.ben.benefit.id,
                      amount: String(
                        cur && cur.remainingFace > 0
                          ? cur.remainingFace
                          : inspectedDetail.ben.benefit.amount,
                      ),
                      note: `${inspectedDetail.card.product.name} ${inspectedDetail.ben.benefit.name}`,
                    });
                  }}
                >
                  <Plus size={14} /> Log
                </button>
                <button type="button" className="icon-btn" onClick={() => setInspectBenefit(null)}>
                  <X size={20} />
                </button>
              </div>
            </div>
            <div className="modal-body">
              {inspectedDetail.ben.benefit.notes && (
                <p className="muted-sm" style={{ marginBottom: 10 }}>
                  {inspectedDetail.ben.benefit.notes}
                </p>
              )}
              <div className="cc-period-detail-list">
                {inspectedDetail.ben.periods
                  .filter((p) => !p.beforeStart)
                  .slice()
                  .reverse()
                  .map((p) => (
                    <div key={p.key} className="cc-period-detail-card">
                      <div className="group-head" style={{ marginBottom: 4 }}>
                        <strong>
                          {p.label}{" "}
                          <span className="muted-sm" style={{ fontWeight: 400 }}>
                            ({fmtShortWindow(p.startDate, p.endDate)})
                          </span>
                        </strong>
                        <span className={`mono ${p.status === "used" ? "amt-inc" : p.isExpired ? "amt-exp" : ""}`}>
                          {usd(p.usedFace)} / {usd(p.targetAmount)}
                        </span>
                      </div>
                      {p.transactions.length === 0 ? (
                        <div className="muted-sm">
                          {p.isCurrent
                            ? `Unused · ${daysBadgeText(p.daysLeft)}`
                            : p.isExpired
                              ? "Unused (expired)"
                              : "Upcoming"}
                        </div>
                      ) : (
                        <div className="tx-list">
                          {p.transactions.map((tx) => {
                            const realVal = tx.creditRealValue ?? tx.amountMain;
                            return (
                              <button
                                key={tx.id}
                                type="button"
                                className="tx-row"
                                onClick={() => setEditingTx(tx)}
                              >
                                <div className="tx-left">
                                  <div className="tx-cat">
                                    {tx.date} · {accById.get(tx.accountId)?.name ?? "Account"}
                                  </div>
                                  <div className="tx-note">{tx.note || "(no note)"}</div>
                                </div>
                                <div className="tx-right">
                                  <div className="tx-amt amt-inc">+{usd(tx.amountMain)}</div>
                                  {Math.abs(realVal - tx.amountMain) > 0.01 && (
                                    <div className="tx-bal">Real {usd(realVal)}</div>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Unlinked Credit Transactions Modal */}
      {unlinkedTxsOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setUnlinkedTxsOpen(false);
          }}
        >
          <div className="modal-sheet tall wide">
            <div className="sheet-handle-wrap"><span className="sheet-handle" /></div>
            <div className="modal-header">
              <div>
                <h3>Unlinked Credit Transactions ({year})</h3>
                <p className="muted-sm">Tap any transaction to link it to a card credit &amp; set real value</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setUnlinkedTxsOpen(false)}>
                <X size={20} />
              </button>
            </div>
            <div className="modal-body">
              {unlinkedCreditTxs.length === 0 ? (
                <p className="muted-sm" style={{ textAlign: "center", padding: 20 }}>
                  All credit transactions in {year} are linked.
                </p>
              ) : (
                <div className="tx-list">
                  {unlinkedCreditTxs.map((tx) => (
                    <button
                      key={tx.id}
                      type="button"
                      className="tx-row"
                      onClick={() => setEditingTx(tx)}
                    >
                      <div className="tx-left">
                        <div className="tx-cat">
                          {tx.date} · {accById.get(tx.accountId)?.name ?? "Account"}
                        </div>
                        <div className="tx-note">{tx.note || "(no note)"}</div>
                      </div>
                      <div className="tx-right">
                        <div className="tx-amt amt-inc">+{usd(tx.amountMain)}</div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Transaction Editor / Quick Credit Log */}
      {(editingTx || quickLog) && (
        <TransactionSheet
          db={db}
          initial={editingTx}
          defaultType={quickLog ? "income" : undefined}
          defaultAccountId={quickLog?.accountId}
          defaultCategoryId={quickLog?.categoryId}
          defaultCreditBenefitId={quickLog?.creditBenefitId}
          defaultAmount={quickLog?.amount}
          defaultNote={quickLog?.note}
          onClose={() => {
            setEditingTx(null);
            setQuickLog(null);
          }}
        />
      )}
    </div>
  );
}
