# Finalyzer

A local-first personal finance Android & Web app combining **Money Manager** (transactions, accounts, multi-currency, debit-card roll-ups, categories), **equity accounts** (cash plus shares, monthly market-value snapshots, gain, margin as negative cash), the **Accounting & Net Worth Dashboard** (drill-down bar charts, spending/income explorers, multi-year comparisons, net worth curves), and the **FIRE Simulator** (US & Taiwan tax brackets), backed by a private **GitHub repository** with swipe-down **git pull** sync.

## Features

- **Ledger (Money Manager)**: Daily, Calendar, and Search views; fast transaction entry (Expense, Income, Transfer, Balance Adjustment, Refund) with built-in arithmetic calculator keypad and multi-currency conversion. Expenses can record card points or airline miles used and the cash price, and show cents per point on travel expenses; the **Cards** tab totals them under **Points**.
- **Accounts & Equity**:
  - Asset groups, active/hidden accounts, linked debit card roll-ups, quick balance adjustment, exchange rates, and hierarchical categories.
  - Equity accounts (brokerage, retirement, stock, crypto) hold a **cash** side and an **equity** side. Transactions pick a side: buying is cash to equity, selling is equity to cash, a rollover or brokerage transfer is equity to equity, and 401k contributions or stock compensation are income on the equity side.
  - Market value is the latest snapshot and nothing else (one account, or all of them with **Month-End Update**). Equity is what is left after the cash held at that time. Transactions never change the market value; they only serve to work out the gain, and later ones wait for the next snapshot. Gain = equity - net invested (buys, stock income and transfers in, less sells and transfers out), so it includes shares already sold.
  - Owners (`me`, `dad`, custom ownership %) apply to every account. Old TrackMyStats assets are converted to equity accounts automatically on load, sync and import.
- **Accounting Dashboard**: Period presets (`1M`, `6M`, `YTD`, `1Y`, `ALL`, `CUSTOM`), Year -> Month -> Week (Mon-Sun) -> Day drill-down bar charts, Spending & Income Pie/List explorers by category or subcategory, searchable/sortable transaction drill-down modal (tap any row to edit), multi-year **Compare Years** matrix + CDF/Monthly chart, Investment Deposits, configurable expense smoothing rules, and Personal / Investing / Dad groups.
- **Net Worth Dashboard**: Portfolio switcher, stock-chart period selector, green/red area curve, Pie/List allocation by Group or Account with period change and carried-forward `as of` badges, tap-to-chart any single group or account, and monthly history table.
- **FIRE Simulator** (under Net Worth): Auto-prefilled from live personal Net Worth and trailing 365-day spending; US (federal + all states + FICA + 401k match) and Taiwan tax brackets; multi-phase income/spending; Stop-at-FIRE mode; Nominal vs Real curve and year-by-year table.
- **GitHub Sync & Pull-to-Refresh (`git pull`)**:
  - Private repo backup (`dlccyes/finalyzer-data`) via fine-grained PAT (`Contents: Read and write`), stored per-device only.
  - Sharded layout (`meta.json`, `accounts.json`, `categories.json`, `snapshots.json`, `transactions/YYYY.json`) so edits upload only modified blobs.
  - **Swipe down to pull**: fetches remote HEAD, merges concurrent edits deterministically by record ID and `updatedAt` (with soft-delete tombstones), updates local state immediately, and pushes merged local edits back.
  - Automatic debounced push 8 seconds after edits.
- **On-Device Importers**: Import Realbyte Money Manager `.mmbak` SQLite backups (via `sql.js` WASM) and TrackMyStats `trackmystack-backup-*.json` directly in the app.

## Development

```bash
npm install
npm run dev          # Web app on http://localhost:5173
npm run typecheck    # TypeScript check across all workspaces
npm test             # Core unit tests
npm run build:web    # Static bundle in apps/web/dist/
npm run build:mobile # Capacitor mobile bundle in apps/mobile/dist/
```
