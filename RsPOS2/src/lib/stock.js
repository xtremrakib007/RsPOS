// stock.js — per-branch stock.
//
// Every product (and every variant) keeps a count per branch:
//   product.branchStock = { [branchId]: qty }
//   product.variants[i].branchStock = { [branchId]: qty }
// alongside the long-standing company totals `stockQty` /
// `variants[i].stockQty`, which are always the SUM of the branch counts and
// are rewritten in the same update. Screens that only need a total keep
// reading stockQty; anything about "can this branch sell / how much is on
// this shelf" reads branchQty().
//
// Products from before per-branch stock have no branchStock yet: their
// whole stockQty counts as sitting in the company's HOME branch — the
// companies/{id}.stockHomeBranchId the owner chose, else the oldest active
// branch — and the first stock change (or migrateLegacyStock) writes that
// down as a real branch count. A company with no branches at all uses the
// "main" bucket.

export const NO_BRANCH = "main";

const round3 = (n) => +Number(n).toFixed(3);

/** Home branch for legacy stock: the saved choice, else the oldest active
 * branch (by createdAt, then id — the same answer on every device), else
 * "main" when the company has no branches. */
export function resolveHomeBranchId(company, branches = []) {
  if (company?.stockHomeBranchId) return company.stockHomeBranchId;
  const active = branches.filter((b) => b.isActive !== false);
  if (!active.length) return NO_BRANCH;
  const ms = (b) => (b.createdAt?.toMillis ? b.createdAt.toMillis() : b.createdAt ? new Date(b.createdAt).getTime() : 0);
  return [...active].sort((a, b) => ms(a) - ms(b) || String(a.id).localeCompare(String(b.id)))[0].id;
}

/** The stock bucket a sale/receipt at `branchId` uses. */
export function bucketFor(branchId) {
  return branchId || NO_BRANCH;
}

function mapFor(holder, homeId) {
  if (holder.branchStock && typeof holder.branchStock === "object") return holder.branchStock;
  const legacy = Number(holder.stockQty || 0);
  return legacy ? { [homeId]: legacy } : {};
}

const sumMap = (m) => round3(Object.values(m || {}).reduce((s, v) => s + Number(v || 0), 0));

/** Quantity of a product (or one of its variants) at a branch. */
export function branchQty(product, branchId, homeId, variantId = null) {
  if (!product) return 0;
  const holder = variantId ? (product.variants || []).find((v) => v.id === variantId) : product;
  if (!holder) return 0;
  return Number(mapFor(holder, homeId)[bucketFor(branchId)] || 0);
}

/** Total at a branch across all variants (or the product itself). */
export function branchTotal(product, branchId, homeId) {
  if (product?.variants?.length) return product.variants.reduce((s, v) => s + branchQty(product, branchId, homeId, v.id), 0);
  return branchQty(product, branchId, homeId);
}

/** Company-wide total across branches and variants. */
export function companyTotal(product) {
  if (product?.variants?.length) return product.variants.reduce((s, v) => s + Number(v.stockQty || 0), 0);
  return Number(product?.stockQty || 0);
}

/** Every branch that holds (or held) some of this product. */
export function branchesHolding(product, homeId) {
  const ids = new Set(Object.keys(mapFor(product || {}, homeId)));
  (product?.variants || []).forEach((v) => Object.keys(mapFor(v, homeId)).forEach((k) => ids.add(k)));
  return [...ids];
}

/**
 * Starts a mutable working copy of a product's stock (materialising legacy
 * stock into the home branch), to which deltas are applied and from which
 * one Firestore patch is produced.
 */
export function workingCopy(data, homeId) {
  return {
    branchStock: { ...mapFor(data, homeId) },
    variants: (data.variants || []).map((v) => ({ ...v, branchStock: { ...mapFor(v, homeId) } })),
    touchedTop: false,
    touchedVariants: false,
  };
}

/** Qty available in the working copy at a branch (optionally a variant). */
export function workingQty(w, branchId, variantId = null) {
  const b = bucketFor(branchId);
  if (variantId) {
    const v = w.variants.find((x) => x.id === variantId);
    return v ? Number(v.branchStock[b] || 0) : null;
  }
  return Number(w.branchStock[b] || 0);
}

/** Applies `delta` at a branch; returns the new branch qty (null if the
 * variant no longer exists). */
export function applyDelta(w, branchId, delta, variantId = null) {
  const b = bucketFor(branchId);
  if (variantId) {
    const v = w.variants.find((x) => x.id === variantId);
    if (!v) return null;
    v.branchStock[b] = round3(Number(v.branchStock[b] || 0) + delta);
    v.stockQty = sumMap(v.branchStock);
    w.touchedVariants = true;
    return v.branchStock[b];
  }
  w.branchStock[b] = round3(Number(w.branchStock[b] || 0) + delta);
  w.touchedTop = true;
  return w.branchStock[b];
}

/** The Firestore fields to write for a working copy (totals included). */
export function patchFor(w) {
  const patch = {};
  if (w.touchedTop) {
    patch.branchStock = w.branchStock;
    patch.stockQty = sumMap(w.branchStock);
  }
  if (w.touchedVariants) patch.variants = w.variants;
  return patch;
}

/** Patch that writes legacy stock down as the home branch's count, or
 * null if the product already has branch counts everywhere. */
export function legacyMigrationPatch(data, homeId) {
  const topLegacy = !data.branchStock;
  const variantsLegacy = (data.variants || []).some((v) => !v.branchStock);
  if (!topLegacy && !variantsLegacy) return null;
  const patch = {};
  if (topLegacy) patch.branchStock = mapFor(data, homeId);
  if (variantsLegacy) patch.variants = (data.variants || []).map((v) => ({ ...v, branchStock: mapFor(v, homeId) }));
  return patch;
}

/** Low-stock alerts per branch: one entry per (product, branch) where the
 * branch holds no more than the product's minimum. With no branches set
 * up, one company-wide entry per product. */
export function lowStockByBranch(products, branches, homeId) {
  const active = (branches || []).filter((b) => b.isActive !== false);
  const out = [];
  for (const p of products) {
    const min = Number(p.reorderLevel ?? 0);
    if (!active.length) {
      const qty = companyTotal(p);
      if (qty <= min) out.push({ product: p, branchId: null, branchName: null, qty });
      continue;
    }
    for (const b of active) {
      const qty = branchTotal(p, b.id, homeId);
      if (qty <= min) out.push({ product: p, branchId: b.id, branchName: b.name, qty });
    }
  }
  return out;
}

// ── ERP link ──
// A company linked to an ERP (companies/{id}.erpLinked, set by the ERP) gets
// products from it, marked erpLinked. Their stock is the ERP's: it is
// received, adjusted and counted in the ERP, which sends the count here;
// till sales and refunds go to the ERP by themselves (functions/erpLink.js).
// The outlet's own products (not from the ERP) keep their stock here.
export const ERP_STOCK_MESSAGE = "is managed in the ERP — receive, adjust and count its stock there.";

/** True when the product's stock belongs to the linked ERP. */
export function erpManaged(product) {
  return !!product?.erpLinked;
}

/** Throws when any of the products' stock belongs to the ERP. */
export function assertNotErpManaged(products) {
  const hit = (products || []).find(erpManaged);
  if (hit) throw new Error(`${hit.name || "This product"} ${ERP_STOCK_MESSAGE}`);
}
