import React, { useMemo, useState } from "react";
import { Check, ChevronRight, Search, X } from "lucide-react";
import { useBackHandler } from "../utils/backStack";

export interface PickerOption {
  value: string;
  label: string;
  subtitle?: string;
  rightText?: string;
  rightTone?: "inc" | "exp" | "muted";
  group?: string;
  icon?: React.ReactNode;
}

interface PickerSheetProps {
  title: string;
  options: PickerOption[];
  value: string;
  onSelect: (value: string) => void;
  onClose: () => void;
  searchable?: boolean;
  layout?: "list" | "grid";
  headerAction?: { label: string; onClick: () => void };
  allowClear?: { label: string };
}

export function PickerSheet({
  title,
  options,
  value,
  onSelect,
  onClose,
  searchable,
  layout = "list",
  headerAction,
  allowClear,
}: PickerSheetProps) {
  useBackHandler(onClose);
  const [query, setQuery] = useState("");
  const showSearch = searchable ?? options.length > 8;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) =>
      [o.label, o.subtitle, o.group].filter(Boolean).join(" ").toLowerCase().includes(q),
    );
  }, [options, query]);

  const grouped = useMemo(() => {
    const hasGroups = filtered.some((o) => o.group);
    if (!hasGroups) return [{ group: "", items: filtered }];
    const map = new Map<string, PickerOption[]>();
    for (const o of filtered) {
      const g = o.group || "Other";
      const list = map.get(g) ?? [];
      list.push(o);
      map.set(g, list);
    }
    return [...map.entries()].map(([group, items]) => ({ group, items }));
  }, [filtered]);

  return (
    <div
      className="modal-backdrop picker-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet picker-sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-handle-wrap">
          <span className="sheet-handle" />
        </div>
        <div className="modal-header">
          <h3>{title}</h3>
          <div className="modal-header-actions">
            {headerAction && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={headerAction.onClick}>
                {headerAction.label}
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={20} />
            </button>
          </div>
        </div>

        {showSearch && (
          <div className="picker-search-wrap">
            <div className="search-box">
              <Search size={15} />
              <input
                type="search"
                placeholder={`Search ${title.toLowerCase()}…`}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
        )}

        <div className="modal-body picker-body">
          {allowClear && (
            <button
              type="button"
              className={`picker-row ${value === "" ? "selected" : ""}`}
              onClick={() => {
                onSelect("");
                onClose();
              }}
            >
              <span className="picker-row-main">
                <span className="picker-row-label muted-text">{allowClear.label}</span>
              </span>
              {value === "" && <Check size={17} className="picker-check" />}
            </button>
          )}

          {filtered.length === 0 ? (
            <p className="muted-sm" style={{ textAlign: "center", padding: "18px 0" }}>
              No matching options.
            </p>
          ) : (
            grouped.map(({ group, items }) => (
              <div key={group || "__flat"} className="picker-group">
                {group && <div className="picker-group-label">{group}</div>}
                <div className={layout === "grid" ? "picker-tile-grid" : "picker-list"}>
                  {items.map((opt) => {
                    const active = opt.value === value;
                    if (layout === "grid") {
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          className={`picker-tile ${active ? "selected" : ""}`}
                          onClick={() => {
                            onSelect(opt.value);
                            onClose();
                          }}
                        >
                          {opt.icon && <span className="picker-tile-icon">{opt.icon}</span>}
                          <span className="picker-tile-label">{opt.label}</span>
                          {opt.subtitle && <span className="picker-tile-sub">{opt.subtitle}</span>}
                        </button>
                      );
                    }
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        className={`picker-row ${active ? "selected" : ""}`}
                        onClick={() => {
                          onSelect(opt.value);
                          onClose();
                        }}
                      >
                        {opt.icon && <span className="picker-row-icon">{opt.icon}</span>}
                        <span className="picker-row-main">
                          <span className="picker-row-label">{opt.label}</span>
                          {opt.subtitle && <span className="picker-row-sub">{opt.subtitle}</span>}
                        </span>
                        {opt.rightText && (
                          <span
                            className={`picker-row-right mono ${
                              opt.rightTone === "inc"
                                ? "amt-inc"
                                : opt.rightTone === "exp"
                                  ? "amt-exp"
                                  : "muted-sm"
                            }`}
                          >
                            {opt.rightText}
                          </span>
                        )}
                        {active && <Check size={17} className="picker-check" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

interface PickerFieldProps {
  label?: string;
  valueLabel: string;
  placeholder?: string;
  subLabel?: string;
  icon?: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}

export function PickerField({
  label,
  valueLabel,
  placeholder = "Select…",
  subLabel,
  icon,
  onClick,
  disabled,
}: PickerFieldProps) {
  return (
    <div className="field-row">
      {label && <label>{label}</label>}
      <button type="button" className="picker-trigger" onClick={onClick} disabled={disabled}>
        {icon && <span className="picker-trigger-icon">{icon}</span>}
        <span className="picker-trigger-text">
          <span className={valueLabel ? "picker-trigger-val" : "picker-trigger-placeholder"}>
            {valueLabel || placeholder}
          </span>
          {subLabel && <span className="picker-trigger-sub">{subLabel}</span>}
        </span>
        <ChevronRight size={17} className="picker-trigger-chev" />
      </button>
    </div>
  );
}

interface PillSelectorProps<T extends string> {
  options: Array<{ value: T; label: string; icon?: React.ReactNode }>;
  value: T;
  onChange: (value: T) => void;
  wrap?: boolean;
}

export function PillSelector<T extends string>({
  options,
  value,
  onChange,
  wrap = true,
}: PillSelectorProps<T>) {
  return (
    <div className={`pill-selector ${wrap ? "wrap" : "scroll"}`}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          className={`pill-choice ${value === opt.value ? "active" : ""}`}
          onClick={() => onChange(opt.value)}
        >
          {opt.icon && <span className="pill-choice-icon">{opt.icon}</span>}
          <span>{opt.label}</span>
        </button>
      ))}
    </div>
  );
}
