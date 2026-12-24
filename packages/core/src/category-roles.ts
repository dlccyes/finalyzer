import type { Category, CategoryRole } from "./model";

/** Roles also apply to subcategories of the category that holds them */
const INHERITED: ReadonlySet<CategoryRole> = new Set<CategoryRole>(["travel"]);

const isCardParent = (parent: string) => /credit card|cashback|reward/.test(parent);

/** Name rules, used only to find a role's category before the role is stored on it. */
const MATCHES_NAME: Record<CategoryRole, (c: Category, name: string, parent: string) => boolean> = {
  card_credit: (c, name, parent) =>
    c.type === "income" &&
    ((isCardParent(parent) && /^credits?$/.test(name)) ||
      (`${parent} ${name}`.includes("cashback") && name.includes("credit"))),
  card_benefits: (c, name, parent) => c.type === "income" && isCardParent(parent) && /^benefits?$/.test(name),
  card_fee: (c, name, parent) =>
    c.type === "income"
      ? isCardParent(parent) && /^(fees?|af|annual fee)$/.test(name)
      : name === "cc af" || name === "annual fee",
  travel: (c, name, parent) => c.type === "expense" && !parent && /\btravel\b/.test(name),
  investing: (c, name, parent) => c.type === "income" && !parent && name.includes("invest"),
};

const ROLES = Object.keys(MATCHES_NAME) as CategoryRole[];

function holders(categories: Category[], role: CategoryRole): Category[] {
  const live = categories.filter((c) => !c.deletedAt);
  const stored = live.filter((c) => c.role === role);
  if (stored.length > 0) return stored;
  const nameById = new Map(categories.map((c) => [c.id, c.name.trim().toLowerCase()]));
  return live.filter(
    (c) => !c.role && MATCHES_NAME[role](c, nameById.get(c.id)!, (c.parentId && nameById.get(c.parentId)) || ""),
  );
}

/** Live categories that behave as `role`. */
export function categoryIdsWithRole(categories: Category[], role: CategoryRole): Set<string> {
  const ids = new Set(holders(categories, role).map((c) => c.id));
  if (INHERITED.has(role)) {
    for (const c of categories) if (!c.deletedAt && c.parentId && ids.has(c.parentId)) ids.add(c.id);
  }
  return ids;
}

/** Store roles that were only matched by name, so the next rename or move keeps them. */
export function pinCategoryRoles(categories: Category[], now: number): void {
  const found = ROLES.flatMap((role) => holders(categories, role).map((c) => ({ c, role })));
  for (const { c, role } of found) {
    if (c.role) continue;
    c.role = role;
    c.updatedAt = now;
  }
}
