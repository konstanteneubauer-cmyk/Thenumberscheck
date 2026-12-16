import { decimalProduct, decimalSum } from "./decimal-quantity";
import { money } from "./savings-overview";

// Pure calculations for the four data-based savings measures on /sparpotential.
export type Purchase = {
  id: string;
  branch_id: string;
  article: string;
  supplier: string;
  purchased_on: string;
  created_at?: string;
  pack_count: number;
  units_per_pack: number;
  base_unit: string;
  price_total: number;
  delivery_cost: number;
  price_basis: string;
  vat_rate: number;
};
export type OrderPlan = {
  id: string;
  branch_id: string;
  supplier: string;
  article: string;
  quantity: number;
  unit: string;
  window_start: string;
  window_end: string;
  separate_shipping_cost: number | null;
  distribution_cost: number | null;
  status: string;
};
export type ShippingQuote = {
  supplier: string;
  unit: string;
  shared_shipping_cost: number | null;
  max_quantity: number | null;
};
export type ClosureReading = {
  id: string;
  branch_id: string;
  reading_type: string;
  unit: string;
  value: number;
  recorded_at: string;
};
export type Closure = {
  id: string;
  branch_id: string;
  reading_type: string;
  closed: ClosureReading | undefined;
  reopened: ClosureReading | undefined;
};

const key = (text: string) => text.trim().toLocaleLowerCase("de-DE").replace(/\s+/g, " ");
// Purchases and order plans reference a name, not a material ID. Retain
// unlinked items and names still in use by another active packaging unit.
export function currentArticles(articles: string[], active: string[]) {
  const retired = new Set(articles.map(key));
  for (const name of active) retired.delete(key(name));
  return (entry: { article: string }) => !retired.has(key(entry.article));
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

function pricedPurchase(p: Purchase) {
  if (![p.pack_count, p.units_per_pack, p.price_total, p.delivery_cost, p.vat_rate].every(finite))
    return null;
  if (
    p.pack_count <= 0 ||
    p.units_per_pack <= 0 ||
    p.price_total < 0 ||
    p.delivery_cost < 0 ||
    p.vat_rate < 0
  )
    return null;
  const factor =
    p.price_basis === "brutto"
      ? decimalSum([1, p.vat_rate / 100])
      : p.price_basis === "netto"
        ? 1
        : NaN;
  const quantity = decimalProduct(p.pack_count, p.units_per_pack);
  const amount = decimalSum([p.price_total, p.delivery_cost]);
  const denominator = decimalProduct(factor, quantity);
  const unitPrice = amount / denominator;
  if (!finite(unitPrice) || !finite(denominator)) return null;
  return { ...p, factor, quantity, amount, denominator, unitPrice };
}

type PricedPurchase = NonNullable<ReturnType<typeof pricedPurchase>>;

/** Net price incl. delivery per base unit; null when inputs are missing or invalid. */
export function netUnitPrice(p: Purchase): number | null {
  return pricedPurchase(p)?.unitPrice ?? null;
}

// Subtract before dividing by the pack sizes. A half-cent difference such
// as 0.18 minus 1.05 / 6 can otherwise disappear in a floating-point tie.
function priceGap(row: PricedPurchase, reference: PricedPurchase) {
  const difference = decimalSum([
    decimalProduct(row.amount, reference.denominator),
    -decimalProduct(reference.amount, row.denominator),
  ]);
  return {
    diff: difference / decimalProduct(row.denominator, reference.denominator),
    lastSaving: difference / decimalProduct(row.factor, reference.denominator),
  };
}

// A purchase date has day precision. Within a day use the last recorded
// purchase consistently in both price comparisons, independent of fetch order.
function laterPurchase(a: Purchase, b: Purchase) {
  const created = (p: Purchase) => Date.parse(p.created_at ?? "") || 0;
  return (
    a.purchased_on.localeCompare(b.purchased_on) ||
    created(a) - created(b) ||
    b.id.localeCompare(a.id)
  );
}

/** (1) Cheapest latest unit price of the same article between own sites. */
export function comparePurchasePrices(purchases: Purchase[]) {
  const latest = new Map<string, PricedPurchase>();
  for (const p of purchases) {
    const priced = pricedPurchase(p);
    if (!priced) continue;
    const k = JSON.stringify([key(p.article), key(p.base_unit), p.branch_id]);
    const prev = latest.get(k);
    if (!prev || laterPurchase(p, prev) > 0) latest.set(k, priced);
  }
  const groups = new Map<string, PricedPurchase[]>();
  for (const p of latest.values()) {
    const k = JSON.stringify([key(p.article), key(p.base_unit)]);
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  const results = [];
  for (const rows of groups.values()) {
    if (rows.length < 2) continue;
    const best = rows.reduce((a, b) => (b.unitPrice < a.unitPrice ? b : a));
    for (const row of rows) {
      const { diff, lastSaving } = priceGap(row, best);
      // A tiny unit price gap can add up to whole euros for bulk purchases.
      if (money(lastSaving) <= 0) continue;
      results.push({
        article: row.article,
        unit: row.base_unit,
        site: row.branch_id,
        unitPrice: row.unitPrice,
        bestSite: best.branch_id,
        bestSupplier: best.supplier,
        bestUnitPrice: best.unitPrice,
        diffPerUnit: diff,
        percent: best.unitPrice > 0 ? (diff / best.unitPrice) * 100 : null,
        lastQuantity: row.quantity,
        lastSaving,
      });
    }
  }
  return results.sort((a, b) => b.lastSaving - a.lastSaving);
}

/** (2) Unit price increase between consecutive purchases, same site, supplier and article. */
export function detectHiddenIncreases(purchases: Purchase[]) {
  const groups = new Map<string, PricedPurchase[]>();
  for (const p of purchases) {
    const priced = pricedPurchase(p);
    if (!priced) continue;
    const k = JSON.stringify([p.branch_id, key(p.supplier), key(p.article), key(p.base_unit)]);
    groups.set(k, [...(groups.get(k) ?? []), priced]);
  }
  const results = [];
  for (const rows of groups.values()) {
    const days = [
      ...new Map(rows.sort(laterPurchase).map((row) => [row.purchased_on, row])).values(),
    ];
    for (let i = 1; i < days.length; i++) {
      const before = days[i - 1]!,
        after = days[i]!;
      if (before.unitPrice <= 0) continue;
      const { diff, lastSaving } = priceGap(after, before);
      if (diff < 0.00005 && money(lastSaving) <= 0) continue;
      results.push({
        site: after.branch_id,
        supplier: after.supplier,
        article: after.article,
        unit: after.base_unit,
        from: before.purchased_on,
        to: after.purchased_on,
        before: before.unitPrice,
        after: after.unitPrice,
        diffPerUnit: diff,
        percent: (diff / before.unitPrice) * 100,
        packChanged: before.units_per_pack !== after.units_per_pack,
        packBefore: before.units_per_pack,
        packAfter: after.units_per_pack,
      });
    }
  }
  return results.sort((a, b) => b.percent - a.percent);
}

/** (3) Bundle open orders of different sites with the same supplier and overlapping windows. */
export function suggestBundles(orders: OrderPlan[], quotes: ShippingQuote[]) {
  const groups = new Map<string, OrderPlan[]>();
  for (const o of orders) {
    if (
      o.status !== "offen" ||
      !finite(o.quantity) ||
      o.quantity <= 0 ||
      o.window_end < o.window_start
    )
      continue;
    const k = JSON.stringify([key(o.supplier), key(o.unit)]);
    groups.set(k, [...(groups.get(k) ?? []), o]);
  }
  const results = [];
  for (const [k, rows] of groups) {
    const [supplier, unit] = JSON.parse(k) as [string, string];
    const quote = quotes.find((q) => key(q.supplier) === supplier && key(q.unit) === unit);
    rows.sort((a, b) => a.window_start.localeCompare(b.window_start));
    let cluster: OrderPlan[] = [];
    let end = "";
    const clusters: OrderPlan[][] = [];
    for (const o of rows) {
      const start = cluster.reduce(
        (m, c) => (c.window_start > m ? c.window_start : m),
        o.window_start,
      );
      if (cluster.length && start <= (o.window_end < end ? o.window_end : end)) {
        cluster.push(o);
        if (o.window_end < end) end = o.window_end;
      } else {
        if (cluster.length) clusters.push(cluster);
        cluster = [o];
        end = o.window_end;
      }
    }
    if (cluster.length) clusters.push(cluster);
    for (const c of clusters) {
      if (new Set(c.map((o) => o.branch_id)).size < 2) continue;
      const missing =
        !quote ||
        !finite(quote.shared_shipping_cost) ||
        quote.shared_shipping_cost < 0 ||
        !finite(quote.max_quantity) ||
        c.some(
          (o) =>
            !finite(o.separate_shipping_cost) ||
            o.separate_shipping_cost < 0 ||
            !finite(o.distribution_cost) ||
            o.distribution_cost < 0,
        );
      const quantity = decimalSum(c.map((o) => o.quantity));
      const windowStart = c.reduce(
        (m, o) => (o.window_start > m ? o.window_start : m),
        c[0]!.window_start,
      );
      const windowEnd = c.reduce((m, o) => (o.window_end < m ? o.window_end : m), c[0]!.window_end);
      if (missing) {
        results.push({
          status: "incomplete" as const,
          orders: c,
          quantity,
          windowStart,
          windowEnd,
        });
        continue;
      }
      if (quantity > quote!.max_quantity!) continue;
      const separate = decimalSum(c.map((o) => o.separate_shipping_cost!));
      // The entire receiving site is exempt, including its other orders.
      const bySite = new Map<string, number>();
      for (const order of c) {
        bySite.set(
          order.branch_id,
          decimalSum([bySite.get(order.branch_id) ?? 0, order.distribution_cost!]),
        );
      }
      const [hub] = [...bySite].reduce((a, b) => (b[1] > a[1] ? b : a));
      const distribution = decimalSum(
        c.filter((o) => o.branch_id !== hub).map((o) => o.distribution_cost!),
      );
      const saving = decimalSum([separate, -quote!.shared_shipping_cost!, -distribution]);
      if (money(saving) > 0)
        results.push({
          status: "saving" as const,
          orders: c,
          quantity,
          windowStart,
          windowEnd,
          hub,
          separate,
          shared: quote!.shared_shipping_cost!,
          distribution,
          saving,
        });
    }
  }
  return results;
}

/** (4) Consumption between closing and reopening readings of the same meter and site. */
export function closureConsumption(closure: Closure) {
  const { closed, reopened } = closure;
  if (!closed || !reopened) return { status: "missing" as const };
  if (
    closed.branch_id !== closure.branch_id ||
    reopened.branch_id !== closure.branch_id ||
    closed.reading_type !== closure.reading_type ||
    reopened.reading_type !== closure.reading_type ||
    closed.unit !== reopened.unit
  )
    return { status: "mismatch" as const };
  const start = Date.parse(closed.recorded_at);
  const end = Date.parse(reopened.recorded_at);
  if (![start, end, closed.value, reopened.value].every(finite))
    return { status: "missing" as const };
  if (start >= end) return { status: "order" as const };
  const amount = decimalSum([reopened.value, -closed.value]);
  if (amount < 0) return { status: "implausible" as const, amount };
  const hours = (end - start) / 3_600_000;
  return {
    status: amount > 0 ? ("consumption" as const) : ("none" as const),
    amount,
    unit: closed.unit,
    hours,
    liters: closed.unit === "m³" ? decimalProduct(amount, 1000) : undefined,
  };
}
