import type { Tariff } from "./utility-prices";
import { savingsDay, savingsMonthWindow, meterUnit } from "./savings";
import { denominatorsFor, toNumber } from "./setup";
import type { CompanySetupBranch } from "./company-setup";

export type ComparisonSite = Pick<CompanySetupBranch, "id" | "name" | "area" | "counts">;
export type Sample = {
  id: string;
  branch_id: string;
  recorded_at: string;
  value: number;
  unit: string;
};
export type Basis = { key: string; label: string };
export type ComparisonMetric = { pastPrices?: Record<string, Tariff>; tariff?: Tariff; id: string; label: string; unit: string; basis: Basis };
export type Measured = {
  first: Sample;
  last: Sample;
  amount: number;
  from: string;
  to: string;
  whole: boolean;
};
export type SiteResult = {
  site: ComparisonSite;
  size: number;
  measured: Measured | null;
  intensity: number | null;
  difference: number | null;
  excess: number | null;
  reason: string;
};

const singular: Record<string, string> = {
  seats: "Sitzplatz",
  members: "Mitglied",
  children: "Kind",
  residents: "Bewohner",
  rooms: "Zimmer",
  places: "Behandlungsplatz",
};

const plurals = new Map([
  ["Sitzplatz", "Sitzplätze"],
  ["Mitglied", "Mitglieder"],
  ["Kind", "Kinder"],
  ["Behandlungsplatz", "Behandlungsplätze"],
  ["Kindergartenplatz", "Kindergartenplätze"],
  ["Vergleichsgröße", "Vergleichsgrößen"],
]);

export function countedBasis(label: string, count: number) {
  return count === 1 ? label : (plurals.get(label) ?? label);
}

export function capacityBasis(industry: string, custom: string): Basis {
  const basis = denominatorsFor(industry, custom)[0]!;
  return { key: basis.key, label: singular[basis.key] ?? basis.label };
}

export function materialBasis(name: string, capacity: Basis): Basis {
  const product = name.toLocaleLowerCase("de-DE").replace(/[\s-]+/g, "");
  return /bodenreiniger|bodenreinigungsmittel/.test(product) ? { key: "area", label: "m²" } : capacity;
}

export function monthDay(month: string, monthOffset: number, day: number) {
  const date = new Date(month + "-01T12:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + monthOffset, day);
  return date.toISOString().slice(0, 10);
}

const monthFormat = new Intl.DateTimeFormat("de-DE", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
export function monthName(month: string) {
  return monthFormat.format(new Date(month + "-15T12:00:00Z"));
}
export function monthOptions(current: string, earliest: string) {
  const options = [];
  for (let month = current; month >= earliest; month = monthDay(month, -1, 1).slice(0, 7)) {
    options.push({ id: month, label: monthName(month) });
  }
  return options;
}

type DatedSample = { sample: Sample; time: number; day: string };
// Only visible declines can be estimated. A delivery can mask usage between counts.
function stockPeriod(points: DatedSample[], unit: string) {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last || first.time === last.time) {
    return { measured: null, reason: "Mindestens zwei Zählungen erforderlich" };
  }
  let amount = 0;
  let previous = first;
  for (const point of points) {
    const { value } = point.sample;
    if (point.sample.unit !== unit || !Number.isFinite(value) || value < 0 ||
        (point.time === previous.time && previous.sample.value !== value)) {
      return { measured: null, reason: "Bestand oder Einheit prüfen" };
    }
    amount += Math.max(0, previous.sample.value - value);
    previous = point;
  }
  return {
    measured: { first: first.sample, last: last.sample, amount, from: first.day, to: last.day, whole: false },
    reason: "",
  };
}

function meterPeriod(
  points: DatedSample[],
  month: string,
  metric: ComparisonMetric,
  withinCalendarMonth: boolean,
): { measured: Measured | null; reason: string } {
  const { from, to } = savingsMonthWindow(month);
  const starts = points.filter((p) => p.day === from);
  const ends = points.filter((p) => p.day === to);
  if (!withinCalendarMonth && (starts.length > 1 || ends.length > 1)) {
    return { measured: null, reason: "Mehrere Grenzablesungen prüfen" };
  }
  const first = points[0],
    last = points.at(-1);
  if (
    !first ||
    !last ||
    (withinCalendarMonth ? first.time === last.time : first.day === last.day)
  ) {
    return {
      measured: null,
      reason: points.length ? "Zweiter Zählerstand fehlt" : "Ablesungen fehlen",
    };
  }
  if (!withinCalendarMonth && last.time - first.time < 23 * 60 * 60 * 1000) {
    return { measured: null, reason: "Ablesezeitraum zu kurz" };
  }
  const span = points.filter((p) => p.time >= first.time && p.time <= last.time);
  let previous: DatedSample | undefined;
  for (const p of span) {
    if (
      p.sample.unit !== meterUnit[metric.id as "strom" | "wasser"] ||
      !Number.isFinite(p.sample.value) ||
      p.sample.value < 0
    ) {
      return { measured: null, reason: "Wert oder Einheit prüfen" };
    }
    if (previous && p.time === previous.time && p.sample.value !== previous.sample.value) {
      return { measured: null, reason: "Widersprüchliche Zählerstände" };
    }
    if (previous && p.sample.value < previous.sample.value)
      return { measured: null, reason: "Zählerwechsel oder Rückgang prüfen" };
    previous = p;
  }
  return {
    measured: {
      first: first.sample,
      last: last.sample,
      from: first.day,
      to: last.day,
      whole: starts.length === 1 && ends.length === 1,
      amount: (last.sample.value - first.sample.value) * (metric.id === "wasser" ? 1000 : 1),
    },
    reason: "",
  };
}

export const materialDifference = 0.15;
export function isAboveCompanyReference(row: SiteResult) {
  return row.difference !== null && row.difference >= materialDifference - 1e-12;
}

export function compareSites(
  sites: ComparisonSite[],
  samples: Sample[],
  month: string,
  metric: ComparisonMetric,
  { withinCalendarMonth = false }: { withinCalendarMonth?: boolean } = {},
) {
  const groups = new Map<string, DatedSample[]>();
  const { from, to } = savingsMonthWindow(month);
  for (const sample of samples) {
    const time = Date.parse(sample.recorded_at);
    if (!Number.isFinite(time)) continue;
    const day = savingsDay(new Date(time));
    if (day < from || (withinCalendarMonth ? day >= to : day > to)) continue;
    const list = groups.get(sample.branch_id) ?? [];
    list.push({ sample, time, day });
    groups.set(sample.branch_id, list);
  }
  const rows: SiteResult[] = sites.map((site) => {
    const size = toNumber(
      metric.basis.key === "area" ? site.area : (site.counts[metric.basis.key] ?? ""),
    );
    const points = (groups.get(site.id) ?? []).sort(
      (a, b) => a.time - b.time || a.sample.id.localeCompare(b.sample.id),
    );
    const { measured, reason } = withinCalendarMonth && metric.id !== "strom" && metric.id !== "wasser"
      ? stockPeriod(points, metric.unit)
      : meterPeriod(points, month, metric, withinCalendarMonth);
    const validSize = Number.isFinite(size) && size > 0;
    return {
      site,
      measured,
      size,
      intensity: measured && validSize ? measured.amount / size : null,
      reason:
        reason ||
        (validSize ? "" : metric.basis.key === "area" ? "Fläche fehlt" : "Kapazität fehlt"),
      difference: null,
      excess: null,
    };
  });

  // Compare only sites with the same measured dates, not different lengths of data.
  const cohorts = new Map<string, SiteResult[]>();
  for (const row of rows) {
    if (!row.measured || row.intensity === null) continue;
    const { from, to, first, last } = row.measured;
    const key =
      from === to
        ? from + "/" + Date.parse(first.recorded_at) + "/" + Date.parse(last.recorded_at)
        : from + "/" + to;
    const group = cohorts.get(key) ?? [];
    group.push(row);
    cohorts.set(key, group);
  }
  const ordered = [...cohorts.values()].sort(
    (a, b) =>
      Number(b[0]!.measured!.whole && b.length >= 2) -
        Number(a[0]!.measured!.whole && a.length >= 2) ||
      b.length - a.length ||
      Number(b[0]!.measured!.whole) - Number(a[0]!.measured!.whole) ||
      b[0]!.measured!.to.localeCompare(a[0]!.measured!.to) ||
      a[0]!.measured!.from.localeCompare(b[0]!.measured!.from),
  );
  const peers = ordered[0] ?? [];
  const period = peers[0]?.measured ?? null;
  const totalSize = peers.reduce((sum, row) => sum + row.size, 0);
  const reference =
    peers.length >= 3
      ? peers.reduce((sum, row) => sum + row.measured!.amount, 0) / totalSize
      : null;
  const ids = new Set(peers.map((row) => row.site.id));
  for (const row of rows) {
    if (row.intensity === null) continue;
    if (!ids.has(row.site.id)) {
      row.reason = "Anderer Ablesezeitraum";
      continue;
    }
    if (reference !== null && reference > 0) {
      row.difference = row.intensity / reference - 1;
      row.excess = row.measured!.amount - reference * row.size;
    }
  }
  rows.sort(
    (a, b) =>
      Number(!!a.reason) - Number(!!b.reason) ||
      (b.intensity ?? -1) - (a.intensity ?? -1) ||
      a.site.name.localeCompare(b.site.name, "de"),
  );
  const priority =
    rows.filter(isAboveCompanyReference).sort((a, b) => b.excess! - a.excess!)[0] ?? null;
  return { rows, peers: rows.filter((row) => ids.has(row.site.id)), period, reference, priority };
}
