import { useState, type ReactNode } from "react";
import { useBackHandler } from "../utils/backStack";

interface SubTabsProps {
  label: string;
  tabs: ReadonlyArray<{ id: string; label: string; content: ReactNode }>;
}

/** Two or more full screens under one bottom tab. Android back returns to the first. */
export function SubTabs({ label, tabs }: SubTabsProps) {
  const [active, setActive] = useState(tabs[0].id);
  useBackHandler(() => setActive(tabs[0].id), active !== tabs[0].id);
  return (
    <>
      <div className="screen-subtabs">
        <div className="seg-tabs full-width-2" role="tablist" aria-label={label}>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active === t.id}
              className={active === t.id ? "active" : ""}
              onClick={() => setActive(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {tabs.find((t) => t.id === active)?.content}
    </>
  );
}
