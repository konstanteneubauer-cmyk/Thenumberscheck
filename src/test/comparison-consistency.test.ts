import { expect, it } from "vitest";
import { regionalMeter } from "@/lib/regional-comparison";
import { meterMonth, readingDetails } from "@/lib/site-history";
import { overview, savingsReports, type SavingsReading } from "@/lib/savings-overview";

const sites = ["Innenstadt", "Nord", "West"].map((id, i) => ({
  id,
  name: id,
  area: String([100, 250, 200][i]),
  counts: { seats: String([20, 60, 40][i]) },
}));
const regions = [
  { name: "A", sites: sites.slice(0, 2) },
  { name: "B", sites: sites.slice(2) },
];
const basis = { key: "seats", label: "Sitzplatz" };
const power = { id: "strom", label: "Strom", unit: "kWh", basis: { key: "area", label: "m²" } };
const water = { id: "wasser", label: "Wasser", unit: "Liter", basis };
const soap = {
  id: "seife",
  label: "Handseife",
  unit: "Flaschen",
  basis,
  tariff: { standard: "4,99", branches: { Innenstadt: "9,99" } },
};
const prices = {
  strom: { standard: "0,39", branches: {} },
  wasser: { standard: "1,30", branches: {} },
};
const settings = { sites, metrics: [power, water, soap], prices };
const month = "2026-11";
const next = "2026-12";
const today = "2026-12-15";

function record(
  date: string,
  values: number[],
  metric = power,
  hours = [6, 6, 6],
): SavingsReading[] {
  return values.map((value, i) => ({
    id: date + metric.id + i,
    branch_id: sites[i]!.id,
    reading_type: metric === soap ? "betriebsmittel" : metric.id,
    material_id: metric === soap ? metric.id : null,
    recorded_at: date + "T" + String(hours[i]).padStart(2, "0") + ":00:00+01:00",
    value,
    unit: metric === water ? "m³" : metric.unit,
  }));
}

it.each(["22", "30"])(
  "closes November with Dec 1 even if the previous reading was Nov %s",
  (day) => {
    const readings = [
      ...record("2026-11-01", [0, 0, 0]),
      ...record("2026-11-" + day, [200, 250, 200]),
      ...record("2026-12-01", [500, 500, 400]),
      ...record("2026-12-11", [600, 750, 600]),
    ].reverse();
    const reports = savingsReports(settings, readings, [month, next], today);
    const own = meterMonth(sites, readings, month, power).get("Innenstadt")!;
    const region = regionalMeter(regions, "", power, month, readings, prices);
    expect(own.measured).toEqual(reports[0]!.strom.rows[0]!.measured);
    expect(region.period?.to).toBe("2026-12-01");
    expect(region.potential).toBe(117);
    expect(reports[0]!.strom.total).toBe(117);
    expect(reports.map((r) => r.strom.rows[0]!.amount)).toEqual([500, 100]);
    expect(reports[1]!.total).toBe(0);
    expect(overview(reports)).toMatchObject({ annualCount: 2, annual: 702 });
  },
);

it("carries a missing first forward using the actual last reading across New Year", () => {
  const readings = [
    ...record("2026-12-05", [10, 10, 10], water),
    ...record("2026-12-28", [30, 40, 30], water),
    ...record("2027-01-04", [37, 46, 34], water),
    ...record("2027-01-11", [50, 55, 40], water),
  ];
  const reports = savingsReports(settings, readings, [next, "2027-01"], "2027-01-12");
  expect(reports.map((r) => r.wasser.rows[0]!.amount)).toEqual([20, 20]);
  expect(reports[1]!.wasser.rows[0]!.measured?.from).toBe("2026-12-28");
  expect(overview(reports)).toMatchObject({ annualCount: 2, annualBase: 32.5, annual: 195 });
});

it("keeps an empty month out of the annual base while preserving an actual zero month", () => {
  const readings = [...record("2026-11-01", [0, 0, 0]), ...record("2026-11-30", [200, 250, 200])];
  const empty = savingsReports(settings, readings, [month, next], "2027-01-02");
  expect(overview(empty)).toMatchObject({ total: 39, annual: 468, annualCount: 1 });
  const full = savingsReports(
    settings,
    [
      ...readings,
      ...record("2026-12-01", [200, 250, 200]),
      ...record("2026-12-31", [300, 500, 400]),
    ],
    [month, next],
    "2027-01-02",
  );
  expect(overview(full)).toMatchObject({ total: 39, annual: 234, annualCount: 2 });
  const partial = savingsReports(
    settings,
    [...readings, ...record("2026-12-09", [400, 500, 400])],
    [month, next],
    today,
  );
  expect(overview(partial)).toMatchObject({
    total: 78,
    annualBase: 78,
    annual: 468,
    annualCount: 2,
  });
});

it("excludes a 36-hour period from 24-hour site, regional and interval comparisons", () => {
  const readings = [
    ...record("2026-11-01", [0, 0, 0]),
    ...record("2026-11-02", [36, 60, 48], power, [18, 6, 6]),
  ];
  const report = savingsReports(settings, readings, [month], today)[0]!;
  expect(report.strom.rows[0]).toMatchObject({ amount: 36, comparable: false, saving: null });
  expect(meterMonth(sites, readings, month, power).get("Innenstadt")?.costPeers).toBeNull();
  expect(regionalMeter(regions, "", power, month, readings, prices).selected?.count).toBe(1);
  expect(
    readingDetails(sites, readings, power, false).get("Innenstadt")?.at(-1)?.reference,
  ).toBeNull();
  const history = [0, 24, 48, 72, 108].map(
    (v, i) => record("2026-11-0" + (i + 1), [v], power, [i === 4 ? 18 : 6])[0]!,
  );
  expect(
    readingDetails(sites, history, power, false).get("Innenstadt")?.at(-1)?.highUsageDifference,
  ).toBeNull();
});

it.each([12, 10, 8])(
  "does not use a delivery or flat count as an efficiency target (last count %i)",
  (last) => {
    const readings = [
      ...record("2026-11-01", [10, 10, 10], soap),
      ...record("2026-11-15", [8, last === 8 ? 12 : 10, 9], soap),
      ...record("2026-11-30", [5, last, 7], soap),
    ];
    const report = savingsReports(settings, readings, [month], today)[0]!.materials[0]!;
    expect(report.rows[1]).toMatchObject({ amount: null, stock: { value: last }, saving: null });
    expect(report.leader?.site.name).toBe("West");
    expect(report.rows[0]).toMatchObject({ expected: 1.5, remaining: 1.5, purchase: 7.5 });
    expect(report.rows[0]!.best?.site.name).toBe("Nord");
    expect(meterMonth(sites, readings, month, soap).get("Nord")?.difference).toBeNull();
  },
);

it("retains a stock decline between consecutive months only once", () => {
  const readings = [
    ...record("2026-11-01", [12, 13, 14], soap),
    ...record("2026-11-30", [8, 10, 10], soap),
    ...record("2026-12-01", [7, 9, 9], soap),
    ...record("2026-12-12", [5, 6, 7], soap),
  ];
  const reports = savingsReports(settings, readings, [month, next], today);
  expect(reports.map((r) => r.materials[0]!.rows[0]!.amount)).toEqual([4, 3]);
});

it("keeps unknown tariffs out of totals, distinguishing a genuine zero tariff", () => {
  const readings = [...record("2026-11-01", [0, 0, 0]), ...record("2026-11-30", [200, 250, 200])];
  const tariff = (standard: string) => ({
    ...settings,
    prices: { strom: { standard, branches: { Nord: "0,39" } } },
  });
  const data = savingsReports(tariff(""), readings, [month], today);
  expect(data[0]!.strom).toMatchObject({ missingPrice: true, total: null });
  expect(overview(data)).toMatchObject({ total: null, annual: null });
  expect(overview(savingsReports(tariff("0"), readings, [month], today))).toMatchObject({
    total: 0,
    annual: 0,
  });
  const inventory = [
    ...record("2026-11-01", [10, 10, 10], soap),
    ...record("2026-11-30", [6, 9, 8], soap),
  ];
  const unpriced = { ...soap, tariff: { standard: "", branches: { Nord: "5", West: "5" } } };
  const items = savingsReports(
    { ...settings, metrics: [power, water, unpriced] },
    inventory,
    [month],
    today,
  );
  expect(items[0]!.materials[0]!.total).toBeNull();
  expect(overview(items).total).toBeNull();
});

it("keeps a flat meter as an observation without assuming all usage can be saved", () => {
  const readings = [...record("2026-11-01", [10, 10, 10]), ...record("2026-11-30", [210, 10, 210])];
  const result = savingsReports(settings, readings, [month], today)[0]!;
  expect(result.strom.rows[1]!.amount).toBe(0);
  expect(result.strom.total).toBeNull();
  expect(meterMonth(sites, readings, month, power).get("Innenstadt")?.costPeers).toBeNull();
});

it("does not turn a missing category tariff into zero when another month has no excess", () => {
  const data = savingsReports(
    { ...settings, prices: { strom: { standard: "", branches: { Nord: "0,39" } } } },
    [
      ...record("2026-11-01", [0, 0, 0]),
      ...record("2026-12-01", [100, 250, 200]),
      ...record("2026-12-14", [300, 500, 400]),
    ],
    [month, next],
    today,
  );
  expect(data.map((r) => r.strom.total)).toEqual([0, null]);
  expect(overview(data)).toMatchObject({
    totals: [null, null, null],
    total: null,
    annual: 0,
    annualCount: 1,
  });
});

it("uses elapsed hours for a stock warning and stock reach", () => {
  const stock = [30, 26, 22, 18, 12].map(
    (value, i) =>
      record("2026-11-" + String(1 + i * 4).padStart(2, "0"), [value], soap, [
        i === 4 ? 18 : 6,
      ])[0]!,
  );
  // Six in 4.5 days is only 33.3% above the usual one per day.
  expect(
    readingDetails(sites, stock, soap, true).get("Innenstadt")!.at(-1)?.stockWarning,
  ).toBeUndefined();
  const report = savingsReports(settings, stock, [month], today)[0]!.materials[0]!;
  expect(report.rows[0]!.reach).toBe(11);
});

it.each([
  { metric: power, values: [200, 250, 200], saving: 39 },
  { metric: water, values: [40, 60, 40], saving: 26 },
])("keeps a minute of jitter in all $metric.id comparisons", ({ metric, values, saving }) => {
  const end = record("2026-11-30", values, metric);
  end[0]!.recorded_at = "2026-11-30T06:01:00+01:00";
  const points = [...record("2026-11-01", [0, 0, 0], metric), ...end].reverse();
  const reports = savingsReports(settings, points, [month], today);
  expect(overview(reports)).toMatchObject({ total: saving, annual: saving * 12 });
  const result = meterMonth(sites, points, month, metric).get("Innenstadt")!;
  expect(result.costPeers).toHaveLength(3);
  expect(result.difference).toBeGreaterThan(0);
  expect(regionalMeter(regions, "A", metric, month, points, prices).potential).toBe(saving);
  expect(
    readingDetails(sites, points, metric, false).get("Innenstadt")![1]!.reference,
  ).not.toBeNull();
});

it("limits the whole group's time variation, even across a rounding boundary", () => {
  const start = record("2026-11-01", [0, 0, 0]);
  const end = record("2026-11-30", [200, 250, 200]);
  const compare = (times: string[], day = "30") => {
    const points = end.map((point, i) => ({
      ...point,
      recorded_at: "2026-11-" + day + "T" + times[i] + ":00+01:00",
    }));
    return meterMonth(sites, [...points, ...start].reverse(), month, power).get("Nord")!.peers;
  };
  expect(compare(["05:59", "06:00", "06:01"])).toBe(3);
  expect(compare(["05:30", "06:00", "06:30"])).toBe(3);
  expect(compare(["05:29", "06:00", "06:31"])).toBe(2);
  expect(compare(["06:00", "06:07", "06:14"], "02")).toBe(3);
  expect(compare(["06:00", "06:07", "06:15"], "02")).toBe(2);
});

it("uses the first instant of the first day once, then includes later usage in the new month", () => {
  const opening = record("2026-12-01", [500, 500, 400]);
  const duplicate = { ...opening[0]!, id: "duplicate" };
  const later = { ...opening[0]!, id: "later", recorded_at: "2026-12-01T11:00:00Z", value: 510 };
  const points = [
    ...record("2026-11-01", [0, 0, 0]),
    ...record("2026-11-30", [200, 250, 200]),
    ...opening,
    duplicate,
    later,
    ...record("2026-12-14", [700, 750, 600]),
    ...record("2027-01-01", [800, 1000, 800]),
  ].reverse();
  const reports = savingsReports(settings, points, [month, next], "2027-01-02");
  expect(reports.map((r) => r.strom.rows[0]!.amount)).toEqual([500, 300]);
  expect(reports.map((r) => r.strom.total)).toEqual([117, 39]);
  expect(overview(reports)).toMatchObject({ total: 156, annual: 936 });
  expect(meterMonth(sites, points, month, power).get("Innenstadt")!.measured?.last.value).toBe(500);
  expect(regionalMeter(regions, "A", power, month, points, prices).potential).toBe(117);
  const current = savingsReports(settings, points, [month, next], today);
  expect(current.map((r) => r.strom.rows[0]!.amount)).toEqual([500, 200]);
});

it("still rejects contradictory boundary values in both months and marks the affected rows", () => {
  const close = record("2026-12-01", [500]);
  const points = [
    ...record("2026-11-01", [0]),
    ...close,
    { ...close[0]!, id: "conflict", value: 501, recorded_at: "2026-12-01T05:00:00Z" },
  ];
  for (const period of [month, next]) {
    expect(meterMonth(sites, points, period, power).get("Innenstadt")).toMatchObject({
      measured: null,
      reason: "Widersprüchliche Zählerstände",
    });
  }
  const rows = readingDetails(sites, points, power, false).get("Innenstadt")!;
  expect(rows.filter((row) => row.meterWarning)).toHaveLength(2);
  const decrease = [...close, ...record("2026-12-14", [2])];
  expect(
    readingDetails(sites, decrease, power, false).get("Innenstadt")![1]!.meterWarning,
  ).toContain("gesunken");
});
