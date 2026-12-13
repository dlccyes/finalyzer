import { useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { todayIso } from "@finalyzer/core";
import { useBackHandler } from "../utils/backStack";

interface MonthYearPickerModalProps {
  value: string; // YYYY-MM
  onSelect: (ym: string) => void;
  onClose: () => void;
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export function MonthYearPickerModal({ value, onSelect, onClose }: MonthYearPickerModalProps) {
  useBackHandler(onClose);

  const [selectedYear, selectedMonth] = value.split("-").map(Number);
  const [pickerYear, setPickerYear] = useState<number>(selectedYear || Number(todayIso().slice(0, 4)));

  const handleThisMonth = () => {
    onSelect(todayIso().slice(0, 7));
    onClose();
  };

  return (
    <div
      className="modal-backdrop mm-ym-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="mm-ym-dialog" role="dialog" aria-modal="true" aria-label="Select month and year">
        <div className="mm-ym-header">
          <span className="mm-ym-title">Date</span>
          <div className="mm-ym-header-right">
            <button type="button" className="mm-ym-today-btn" onClick={handleThisMonth}>
              THIS MONTH
            </button>
            <button type="button" className="icon-btn mm-ym-close" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="mm-ym-year-bar">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setPickerYear((y) => y - 1)}
            aria-label="Previous year"
          >
            <ChevronLeft size={18} />
          </button>
          <span className="mm-ym-year-val">{pickerYear}</span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setPickerYear((y) => y + 1)}
            aria-label="Next year"
          >
            <ChevronRight size={18} />
          </button>
        </div>

        <div className="mm-ym-grid">
          {MONTHS.map((label, idx) => {
            const mNum = idx + 1;
            const isSelected = pickerYear === selectedYear && mNum === selectedMonth;
            return (
              <button
                key={label}
                type="button"
                className={`mm-ym-cell ${isSelected ? "active" : ""}`}
                onClick={() => {
                  onSelect(`${pickerYear}-${String(mNum).padStart(2, "0")}`);
                  onClose();
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
