import { useMemo } from "react";
import { Banknote, Building2, CreditCard, Landmark, LineChart, Wallet, CircleDollarSign } from "lucide-react";
import { computeBalances, type AssetGroupType, type FinDb } from "@finalyzer/core";
import { PickerSheet, type PickerOption } from "./PickerSheet";
import { usd } from "../utils/format";

export function groupTypeIcon(type?: AssetGroupType) {
  switch (type) {
    case "cash":
      return <Banknote size={16} />;
    case "bank":
      return <Landmark size={16} />;
    case "credit":
      return <CreditCard size={16} />;
    case "debit":
      return <Wallet size={16} />;
    case "investment":
      return <LineChart size={16} />;
    case "loan":
      return <Building2 size={16} />;
    default:
      return <CircleDollarSign size={16} />;
  }
}

export const ASSET_GROUP_TYPES: Array<{ value: AssetGroupType; label: string; desc: string }> = [
  { value: "cash", label: "Cash", desc: "Wallet & cash on hand" },
  { value: "bank", label: "Bank", desc: "Checking & savings accounts" },
  { value: "credit", label: "Credit Card", desc: "Credit lines & cards" },
  { value: "debit", label: "Debit Card", desc: "Rolls into linked bank account" },
  { value: "investment", label: "Investment", desc: "Brokerage, 401k, stocks" },
  { value: "loan", label: "Loan", desc: "Auto loans, mortgage, debt" },
  { value: "other", label: "Other", desc: "Prepaid, gift cards, misc" },
];

interface AccountPickerSheetProps {
  db: FinDb;
  title?: string;
  value: string;
  excludeId?: string;
  includeHidden?: boolean;
  allowClear?: { label: string };
  onSelect: (accountId: string) => void;
  onClose: () => void;
  onManage?: () => void;
}

export function AccountPickerSheet({
  db,
  title = "Select Account",
  value,
  excludeId,
  includeHidden = false,
  allowClear,
  onSelect,
  onClose,
  onManage,
}: AccountPickerSheetProps) {
  const balances = useMemo(() => computeBalances(db, includeHidden), [db, includeHidden]);

  const options: PickerOption[] = useMemo(() => {
    return balances.items
      .filter((item) => item.account.status !== "deleted" && item.account.id !== excludeId)
      .map((item) => {
        const curIso = item.currency?.iso ?? db.settings.mainCurrencyIso;
        const subtitleParts: string[] = [];
        if (item.isDebitRolled) subtitleParts.push(`Debit → ${item.linkedAccountName ?? "?"}`);
        if (curIso !== db.settings.mainCurrencyIso) {
          subtitleParts.push(`${item.balance.toLocaleString("en-US")} ${curIso}`);
        }
        if (item.account.status === "hidden") subtitleParts.push("Hidden");
        return {
          value: item.account.id,
          label: item.account.name,
          subtitle: subtitleParts.join(" · ") || undefined,
          rightText: item.isDebitRolled ? undefined : usd(item.balanceMain),
          rightTone: item.balanceMain < 0 ? "exp" : "muted",
          group: item.group?.name ?? "Other",
          icon: groupTypeIcon(item.group?.type),
        };
      });
  }, [balances, db.settings.mainCurrencyIso, excludeId]);

  return (
    <PickerSheet
      title={title}
      options={options}
      value={value}
      onSelect={onSelect}
      onClose={onClose}
      searchable={options.length > 6}
      allowClear={allowClear}
      headerAction={onManage ? { label: "Manage", onClick: onManage } : undefined}
    />
  );
}
