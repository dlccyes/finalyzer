import { deterministicId } from "../id";
import type { FinDb, Portfolio, TrackedAsset, TrackedAssetKind, Valuation } from "../model";

interface RawTmsValuation {
  Date?: string;
  Quantity?: number;
  Debt?: number;
  Note?: string;
}

interface RawTmsAsset {
  Name?: string;
  IsDeleted?: boolean;
  Valuations?: RawTmsValuation[];
}

interface RawTmsPortfolio {
  Name?: string;
  Ownership?: number;
  IsDeleted?: boolean;
  Assets?: RawTmsAsset[];
}

interface RawTmsBackup {
  portfolios?: RawTmsPortfolio[];
}

const RETIREMENT_RE = /\b(IRA|401k|HSA)\b/i;
const STOCK_RE = /\bstock$/i;
const CASH_RE = /\b(HYSA|savings|checking|cash)\b/i;
const CRYPTO_RE = /\b(crypto|coinbase|btc|eth|bitcoin)\b/i;

function inferKind(name: string): { kind: TrackedAssetKind; isCash: boolean } {
  if (CASH_RE.test(name)) return { kind: "cash", isCash: true };
  if (RETIREMENT_RE.test(name)) return { kind: "retirement", isCash: false };
  if (STOCK_RE.test(name)) return { kind: "stock", isCash: false };
  if (CRYPTO_RE.test(name)) return { kind: "crypto", isCash: false };
  return { kind: "brokerage", isCash: false };
}

/**
 * Match a TrackMyStats brokerage asset to an existing Money Manager account if possible,
 * e.g. "Robinhood Individual" (me) -> "🪶 Robinhood", "Fidelity Individual" (dad) -> "Fidelity dad 482".
 */
function autoMatchMmAccount(
  portfolioName: string,
  assetName: string,
  db: FinDb,
): string | null {
  const pf = portfolioName.toLowerCase();
  const nm = assetName.toLowerCase();
  if (CASH_RE.test(assetName) || RETIREMENT_RE.test(assetName) || STOCK_RE.test(assetName)) {
    return null;
  }
  const activeAccounts = db.accounts.filter((a) => !a.deletedAt && a.status !== "deleted");
  const isDadAccount = (name: string) => {
    const l = name.toLowerCase();
    return l.includes("dad") || l.includes("爸") || l.includes("父親");
  };

  const firstWord = nm.split(/\s+/)[0];
  if (!firstWord || firstWord.length < 3) return null;

  const candidates = activeAccounts.filter((a) => {
    const l = a.name.toLowerCase();
    if (!l.includes(firstWord)) return false;
    return pf === "dad" ? isDadAccount(a.name) : !isDadAccount(a.name);
  });

  if (candidates.length === 1) return candidates[0].id;
  return null;
}

export interface TmsImportResult {
  portfolios: Portfolio[];
  trackedAssets: TrackedAsset[];
  valuations: Valuation[];
  stats: { portfolios: number; assets: number; valuations: number };
}

export function parseTrackMyStatsJson(
  jsonText: string,
  existingDb?: FinDb,
  now = Date.now(),
): TmsImportResult {
  const raw = JSON.parse(jsonText) as RawTmsBackup;
  if (!raw || !Array.isArray(raw.portfolios)) {
    throw new Error("Invalid TrackMyStats backup JSON (missing portfolios array)");
  }

  const portfolios: Portfolio[] = [];
  const trackedAssets: TrackedAsset[] = [];
  const valuations: Valuation[] = [];

  const existingById = new Map((existingDb?.trackedAssets ?? []).map((a) => [a.id, a]));

  raw.portfolios.forEach((p, pi) => {
    if (p.IsDeleted || !p.Name) return;
    const pfName = p.Name.trim();
    const pfId =
      pfName.toLowerCase() === "me"
        ? "pf_me"
        : pfName.toLowerCase() === "dad"
          ? "pf_dad"
          : deterministicId("pf", pfName);

    portfolios.push({
      id: pfId,
      name: pfName,
      ownership: typeof p.Ownership === "number" ? p.Ownership : 100,
      order: pi,
      updatedAt: now,
    });

    (p.Assets ?? []).forEach((asset, ai) => {
      if (asset.IsDeleted || !asset.Name) return;
      const assetName = asset.Name.trim();
      const assetId = deterministicId("tms", pfName, assetName);
      const inferred = inferKind(assetName);
      const prev = existingById.get(assetId);
      const mmAccountId =
        prev?.mmAccountId !== undefined
          ? prev.mmAccountId
          : existingDb
            ? autoMatchMmAccount(pfName, assetName, existingDb)
            : null;

      trackedAssets.push({
        id: assetId,
        portfolioId: pfId,
        name: assetName,
        kind: prev?.kind ?? inferred.kind,
        isCash: prev?.isCash ?? inferred.isCash,
        mmAccountId,
        order: ai,
        updatedAt: now,
      });

      for (const v of asset.Valuations ?? []) {
        if (!v.Date) continue;
        const date = String(v.Date).slice(0, 10);
        const valId = deterministicId("val", pfName, assetName, date);
        valuations.push({
          id: valId,
          assetId,
          date,
          quantity: Number(v.Quantity ?? 0),
          debt: Number(v.Debt ?? 0),
          note: v.Note ? String(v.Note) : undefined,
          updatedAt: now,
        });
      }
    });
  });

  return {
    portfolios,
    trackedAssets,
    valuations,
    stats: {
      portfolios: portfolios.length,
      assets: trackedAssets.length,
      valuations: valuations.length,
    },
  };
}
