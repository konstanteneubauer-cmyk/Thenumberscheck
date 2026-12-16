import { readingMillis } from "./reading-time";
import { countedUnit } from "./material-unit";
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
export function unitKey(unit: string) {
  const clean = key(unit);
  return key(countedUnit(1, clean.charAt(0).toLocaleUpperCase("de-DE") + clean.slice(1)));
}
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
  const created = (p: Purchase) => readingMillis(p.created_at ?? "") || 0;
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
    const k = JSON.stringify([key(p.article), unitKey(p.base_unit), p.branch_id]);
    const prev = latest.get(k);
    if (!prev || laterPurchase(p, prev) > 0) latest.set(k, priced);
  }
  const groups = new Map<string, PricedPurchase[]>();
  for (const p of latest.values()) {
    const k = JSON.stringify([key(p.article), unitKey(p.base_unit)]);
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
    const k = JSON.stringify([p.branch_id, key(p.supplier), key(p.article), unitKey(p.base_unit)]);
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

type PricedPlan = OrderPlan & { separate_shipping_cost: number; distribution_cost: number };

function hasCosts(o: OrderPlan): o is PricedPlan {
  return (
    finite(o.separate_shipping_cost) &&
    o.separate_shipping_cost >= 0 &&
    finite(o.distribution_cost) &&
    o.distribution_cost >= 0
  );
}

type Selection = {
  quantity: number;
  benefit: number;
  order?: PricedPlan;
  prior?: Selection;
};

// Retain only trade-offs: a lighter selection with the same or higher net
// benefit can replace a heavier one for any subsequent site. Bound the
// search even for pathological fractional sizes, preserving both extremes.
function frontier(options: Selection[]) {
  options.sort((a, b) => a.quantity - b.quantity || b.benefit - a.benefit);
  const kept: Selection[] = [];
  for (const option of options) {
    if (option.benefit > (kept.at(-1)?.benefit ?? -Infinity)) kept.push(option);
  }
  const limit = 512;
  if (kept.length <= limit) return kept;
  return Array.from(
    { length: limit },
    (_, i) => kept[Math.floor((i * (kept.length - 1)) / (limit - 1))]!,
  );
}

// The subset search adds the same recorded decimals many times. Use exact
// integer ticks for common quantities/prices and fall back for other scales.
function planSum(a: number, b: number) {
  const scale = 10_000;
  const x = Math.round(a * scale);
  const y = Math.round(b * scale);
  return x / scale === a && y / scale === b && Number.isSafeInteger(Math.abs(x) + Math.abs(y))
    ? (x + y) / scale
    : decimalSum([a, b]);
}

// Include at least one plan from the new site. Every order at the receiving
// site is exempt from distribution charges, including additional articles.
function addSite(prior: Selection[], orders: PricedPlan[], hub: boolean, limit: number) {
  let added: Selection[] = [];
  for (const order of orders) {
    const gain = planSum(order.separate_shipping_cost, hub ? 0 : -order.distribution_cost);
    const options = added.slice();
    for (const before of [...prior, ...added]) {
      const quantity = planSum(before.quantity, order.quantity);
      if (quantity <= limit)
        options.push({
          quantity,
          benefit: planSum(before.benefit, gain),
          order,
          prior: before,
        });
    }
    added = frontier(options);
  }
  return added;
}

function shipment(rows: PricedPlan[], limit: number) {
  const sites = new Map<string, PricedPlan[]>();
  for (const order of rows) {
    if (order.quantity > limit) continue;
    const plans = sites.get(order.branch_id) ?? [];
    plans.push(order);
    sites.set(order.branch_id, plans);
  }
  if (sites.size < 2) return [];
  const all = [...sites.values()].flat();
  if (
    decimalSum(all.map((o) => o.quantity)) <= limit &&
    all.every((o) => o.separate_shipping_cost >= o.distribution_cost)
  )
    return all;

  const start = [{ quantity: 0, benefit: 0 }];
  let awaitingHub: Selection[] = [];
  let withHub: Selection[] = [];
  let best: Selection | undefined;
  for (const orders of sites.values()) {
    // Only extensions of an earlier site are eligible for the final result.
    const receive = addSite(awaitingHub, orders, true, limit);
    const deliver = addSite(withHub, orders, false, limit);
    for (const pick of [receive.at(-1), deliver.at(-1)]) {
      if (pick && (!best || pick.benefit > best.benefit)) best = pick;
    }
    withHub = frontier([
      ...withHub,
      ...receive,
      ...deliver,
      ...addSite(start, orders, true, limit),
    ]);
    awaitingHub = frontier([
      ...awaitingHub,
      ...addSite([...start, ...awaitingHub], orders, false, limit),
    ]);
  }
  const selected: PricedPlan[] = [];
  for (let pick = best; pick?.order; pick = pick.prior) selected.push(pick.order);
  return selected.reverse();
}

function delivery(orders: OrderPlan[]) {
  return {
    orders,
    quantity: decimalSum(orders.map((o) => o.quantity)),
    windowStart: orders.reduce(
      (start, o) => (o.window_start > start ? o.window_start : start),
      orders[0]!.window_start,
    ),
    windowEnd: orders.reduce(
      (end, o) => (o.window_end < end ? o.window_end : end),
      orders[0]!.window_end,
    ),
  };
}

function pricedDelivery(orders: PricedPlan[], shared: number) {
  const separate = decimalSum(orders.map((o) => o.separate_shipping_cost));
  const bySite = new Map<string, number>();
  for (const order of orders) {
    bySite.set(
      order.branch_id,
      decimalSum([bySite.get(order.branch_id) ?? 0, order.distribution_cost]),
    );
  }
  const [hub] = [...bySite].reduce((a, b) => (b[1] > a[1] ? b : a));
  const distribution = decimalSum(
    orders.filter((o) => o.branch_id !== hub).map((o) => o.distribution_cost),
  );
  const saving = decimalSum([separate, -shared, -distribution]);
  return {
    ...delivery(orders),
    status: "saving" as const,
    hub,
    separate,
    shared,
    distribution,
    saving,
  };
}

/** (3) Bundle open orders of different sites with the same supplier and overlapping windows. */
export function suggestBundles(orders: OrderPlan[], quotes: ShippingQuote[]) {
  const groups = new Map<string, OrderPlan[]>();
  const shipmentKey = (row: OrderPlan | ShippingQuote) =>
    JSON.stringify([key(row.supplier), unitKey(row.unit)]);
  for (const o of orders) {
    if (
      o.status !== "offen" ||
      !finite(o.quantity) ||
      o.quantity <= 0 ||
      o.window_end < o.window_start
    )
      continue;
    const k = shipmentKey(o);
    const rows = groups.get(k) ?? [];
    rows.push(o);
    groups.set(k, rows);
  }
  const results = [];
  for (const [k, rows] of groups) {
    const terms = quotes.filter(
      (q) =>
        shipmentKey(q) === k &&
        finite(q.shared_shipping_cost) &&
        q.shared_shipping_cost >= 0 &&
        finite(q.max_quantity) &&
        q.max_quantity > 0,
    );
    rows.sort((a, b) => a.window_end.localeCompare(b.window_end) || a.id.localeCompare(b.id));
    const used = new Set<string>();
    const openAt = (end: string) =>
      rows.filter((o) => !used.has(o.id) && o.window_start <= end && o.window_end >= end);
    const deadlines = new Set(rows.map((o) => o.window_end));
    // Every feasible intersection includes its earliest deadline. Leave
    // unselected plans available for later windows; never promise them twice.
    if (terms.length) {
      let previous = "";
      for (const end of deadlines) {
        const open = openAt(end).filter(hasCosts);
        // Fewer choices alone cannot produce a better offer. Revisit the
        // remaining orders when another delivery window has opened.
        if (!open.some((o) => o.window_start > previous)) continue;
        previous = end;
        let remaining = open;
        while (new Set(remaining.map((o) => o.branch_id)).size >= 2) {
          let best: ReturnType<typeof pricedDelivery> | undefined;
          for (const quote of terms) {
            const selected = shipment(remaining, quote.max_quantity!);
            if (!selected.length) continue;
            const offer = pricedDelivery(selected, quote.shared_shipping_cost!);
            if (money(offer.saving) > 0 && (!best || offer.saving > best.saving)) best = offer;
          }
          if (!best) break;
          results.push(best);
          for (const order of best.orders) used.add(order.id);
          remaining = remaining.filter((o) => !used.has(o.id));
        }
      }
      if (rows.every(hasCosts)) continue;
    }
    // A missing price must never reserve a plan ahead of a real saving.
    for (const end of deadlines) {
      const open = openAt(end);
      if (terms.length && open.every(hasCosts)) continue;
      if (new Set(open.map((o) => o.branch_id)).size < 2) continue;
      results.push({ ...delivery(open), status: "incomplete" as const });
      for (const order of open) used.add(order.id);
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
  const start = readingMillis(closed.recorded_at);
  const end = readingMillis(reopened.recorded_at);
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
