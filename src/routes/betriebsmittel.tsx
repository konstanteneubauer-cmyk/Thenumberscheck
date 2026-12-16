import { useReadingRefresh } from "@/hooks/use-reading-refresh";
import { formatReadingValue } from "@/lib/reading-value";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowRightLeft, ChartNoAxesColumnIncreasing, Package } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { BranchSelect } from "@/components/branch-select";
import { CompanySignature } from "@/components/company-signature";
import { SignOutButton } from "@/components/sign-out-button";
import { Button } from "@/components/ui/button";
import { useBerlinDay } from "@/hooks/use-history-month";
import { checkAccountAccess } from "@/lib/account-auth";
import {
  loadReadingSites,
  loadSiteReadings,
  type SiteReading,
  type HistoryCursor,
} from "@/lib/company-readings";
import { latestStock } from "@/lib/latest-stock";
import {
  coverageLabel,
  isRecentCount,
  reviewDays,
  stockSummary,
  transferOptions,
} from "@/lib/stock-advice";
import { savingsDay } from "@/lib/savings";
import { inventoryValue, sumKnown } from "@/lib/savings-overview";
import { inHistoryWindow } from "@/lib/history-window";
import { loadComparisonSettings } from "@/lib/site-comparison-data";
import { settingsForMonth } from "@/lib/month-archive";
import { branchPrice, priceNumber } from "@/lib/utility-prices";
import { countedUnit } from "@/lib/material-unit";
import "@/components/inventory.css";

export const Route = createFileRoute("/betriebsmittel")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Betriebsmittel · TheNumbersCheck" }, { name: "robots", content: "noindex" }],
  }),
  beforeLoad: async () => {
    const access = await checkAccountAccess();
    if (access.kind === "admin")
      throw redirect({ to: "/administrator/registrierungsantraege", replace: true });
    if (access.kind !== "company_member") throw redirect({ to: "/anmelden", replace: true });
    if (access.role !== "leitung") throw redirect({ to: "/ablesung", replace: true });
    return { access };
  },
  component: InventoryPage,
});

type Material = Awaited<ReturnType<typeof loadReadingSites>>["materials"][number];
const money = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const dateTime = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Europe/Berlin",
});
function quantity(r: SiteReading) {
  const n = Number(r.value);
  return formatReadingValue(r.value) + " " + countedUnit(n, r.unit);
}

function InventoryPage() {
  const { access } = Route.useRouteContext();
  useReadingRefresh(access.userId, access.companyId);
  const [picked, setPicked] = useState("");
  const today = useBerlinDay();
  const sites = useQuery({
    queryKey: ["reading-sites", access.userId, access.companyId],
    queryFn: () => loadReadingSites(access.companyId),
    refetchInterval: 15000,
  });
  const settings = useQuery({
    queryKey: ["comparison-settings", access.userId, access.companyId, today.slice(0, 7)],
    queryFn: (context) => loadComparisonSettings(access.companyId, access.companyName, context),
    refetchInterval: 60000,
  });
  const branches = sites.data?.branches ?? [];
  const site = branches.find((b) => b.id === picked) ?? branches[0];
  return (
    <AppShell>
      <header className="dashboard-header">
        <div className="page-heading">
          <h1>Betriebsmittel</h1>
          <CompanySignature name={access.companyName} />
        </div>
        <SignOutButton />
      </header>
      {sites.isError || settings.isError ? (
        <p role="alert">
          Die Standortdaten konnten nicht geladen werden.
          <Button
            onClick={() => {
              void sites.refetch();
              void settings.refetch();
            }}
          >
            Erneut versuchen
          </Button>
        </p>
      ) : !sites.data || !settings.data ? (
        <p role="status">Standortdaten werden geladen …</p>
      ) : !site ? (
        <p>Es sind noch keine Standorte angelegt.</p>
      ) : (
        <>
          <div className="setup-field company-reading-site">
            <label htmlFor="inventory-site">Standort</label>
            <BranchSelect
              id="inventory-site"
              branches={branches}
              value={site.id}
              onValueChange={setPicked}
            />
          </div>
          <Inventory
            key={site.id}
            site={site}
            materials={sites.data.materials}
            settings={settings.data}
            today={today}
            otherSites={branches.filter((branch) => branch.id !== site.id)}
            userId={access.userId}
            companyId={access.companyId}
          />
        </>
      )}
    </AppShell>
  );
}

function Inventory({
  otherSites,
  site,
  materials,
  settings,
  today,
  userId,
  companyId,
}: {
  otherSites: { id: string; name: string }[];
  site: { id: string; name: string };
  materials: Material[];
  settings: Awaited<ReturnType<typeof loadComparisonSettings>>;
  today: string;
  userId: string;
  companyId: string;
}) {
  const month = today.slice(0, 7);
  const history = useQuery({
    queryKey: ["site-readings", userId, companyId, site.id, "betriebsmittel"],
    queryFn: async ({ signal }) => {
      const result: SiteReading[] = [];
      let cursor: HistoryCursor | null = null;
      do {
        signal.throwIfAborted();
        const page = await loadSiteReadings(site.id, cursor, "betriebsmittel");
        result.push(...page.readings);
        cursor = page.next;
      } while (cursor);
      return result;
    },
    // Keep opening balances in the shared history cache, never as current inventory.
    select: (rows) =>
      rows.filter(
        (r) =>
          inHistoryWindow(r.recorded_at, month) && savingsDay(new Date(r.recorded_at)) <= today,
      ),
    refetchInterval: 15000,
  });
  if (history.isError)
    return (
      <p role="alert">
        Bestände konnten nicht geladen werden.
        <Button onClick={() => void history.refetch()}>Erneut versuchen</Button>
      </p>
    );
  if (!history.data) return <p role="status">Bestände werden geladen …</p>;
  const summary = stockSummary<SiteReading>(today);
  history.data.forEach(summary.add);
  const latest = summary.snapshot();
  const rows = materials.map((item) => {
    const reading = latest.get(item.id)?.reading;
    if (!reading) return { item, reading, value: null, unitChanged: false };
    // Value a carried count at its own month's price, in its original unit.
    const countedMonth = savingsDay(new Date(reading.recorded_at)).slice(0, 7);
    const metric = settingsForMonth(settings, countedMonth).metrics.find((m) => m.id === item.id);
    const tariff =
      reading.unit === metric?.unit ? metric.tariff : metric?.pastPrices?.[reading.unit];
    const price = priceNumber(branchPrice(tariff, site.id));
    const value = inventoryValue(Number(reading.value), price);
    const unitChanged = countedUnit(1, item.unit) !== countedUnit(1, reading.unit);
    return { item, reading, value, unitChanged };
  });
  // The shared history also contains archived articles. A count of a retired
  // item gives no information about the active inventory or its freshness.
  let lastCount: number | undefined;
  for (const { reading } of rows) {
    if (reading) lastCount = Math.max(lastCount ?? 0, Date.parse(reading.recorded_at));
  }
  let reviewNote: string | undefined;
  if (rows.some((row) => row.reading === null)) reviewNote = "Widersprüchliche Zählungen prüfen.";
  else if (lastCount === undefined) reviewNote = "Noch keine Zählung vorhanden.";
  else if (rows.some((row) => row.unitChanged))
    reviewNote = "Nach dem Einheitenwechsel erneut zählen.";
  else if (
    rows.some(
      ({ reading }) => !reading || !isRecentCount(savingsDay(new Date(reading.recorded_at)), today),
    )
  )
    reviewNote = "Aktuelle Zählungen fehlen.";
  const total = sumKnown(rows.map((row) => row.value));
  const currentUnits = rows.filter((row) => !row.unitChanged);
  const missing = currentUnits.filter((row) => row.reading && Number(row.reading.value) === 0);
  const reachUnknown = currentUnits.some(
    ({ item, reading }) =>
      reading && Number(reading.value) > 0 && latest.get(item.id)?.coverage === null,
  );
  const low = currentUnits
    .flatMap(({ item, reading }) => {
      if (!reading || !(Number(reading.value) > 0)) return [];
      const coverage = latest.get(item.id)?.coverage ?? null;
      // Fallback for a first count or a delivery. Show that the rate is unknown.
      if (coverage === null ? Number(reading.value) >= 10 : coverage > reviewDays) return [];
      return [{ item, reading, coverage }];
    })
    .sort(
      (a, b) =>
        (a.coverage ?? Infinity) - (b.coverage ?? Infinity) ||
        a.item.name.localeCompare(b.item.name, "de"),
    );
  return (
    <div className="inventory-layout">
      <section className="inventory-stock">
        <div className="inventory-value">
          <div>
            <strong>
              {rows.some((row) => row.value === null)
                ? "Bekannter Warenwert netto"
                : "Gesamtwert netto"}
            </strong>
            <b>{total !== null ? money.format(total) : "–"}</b>
          </div>
          {lastCount !== undefined && (
            <small>Letzte Zählung · {dateTime.format(new Date(lastCount))}</small>
          )}
        </div>
        <div className="inventory-table">
          <h2>
            <Package aria-hidden="true" /> Bestand · {site.name}
          </h2>
          <table>
            <thead>
              <tr>
                <th>Betriebsmittel</th>
                <th>Bestand</th>
                <th>Warenwert netto</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ item, reading, value, unitChanged }) => (
                <tr key={item.id}>
                  <th scope="row">
                    {item.name}
                    {reading && (
                      <small>Gezählt am {dateTime.format(new Date(reading.recorded_at))}</small>
                    )}
                    {unitChanged && <small>Einheit geändert · In {item.unit} erneut zählen</small>}
                  </th>
                  <td>
                    {reading === null
                      ? "Widersprüchliche Zählungen · Bitte prüfen"
                      : reading
                        ? quantity(reading)
                        : "Noch nicht gezählt"}
                  </td>
                  <td>{value !== null ? money.format(value) : reading ? "Preis fehlt" : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <p>Keine Betriebsmittel eingerichtet.</p>}
        </div>
      </section>
      <section className="inventory-needs">
        <h2>Was braucht dieser Standort?</h2>
        <div className="inventory-question">
          <Package aria-hidden="true" />
          <div>
            <h3>Was fehlt?</h3>
            {missing.length ? (
              missing.map(({ item, reading }) => (
                <div key={item.id}>
                  <strong>
                    {item.name} · {quantity(reading!)}
                  </strong>
                  <p>Zuletzt gezählt am {dateTime.format(new Date(reading!.recorded_at))}.</p>
                </div>
              ))
            ) : (
              <p>{reviewNote ?? "Kein Nullbestand bei den zuletzt gezählten Artikeln."}</p>
            )}
          </div>
        </div>
        <div className="inventory-question">
          <ChartNoAxesColumnIncreasing aria-hidden="true" />
          <div>
            <h3>Was wird als Nächstes knapp?</h3>
            {low.length ? (
              low.map(({ item, reading, coverage }) => (
                <div key={item.id}>
                  <strong>
                    {item.name} · {quantity(reading)}
                  </strong>
                  <p>
                    {!isRecentCount(savingsDay(new Date(reading.recorded_at)), today)
                      ? "Bestand veraltet · Neu zählen"
                      : coverage === null
                        ? "Unter 10 Einheiten · Reichweite unbekannt"
                        : coverageLabel(coverage)}
                  </p>
                </div>
              ))
            ) : (
              <p>
                {reviewNote ??
                  (reachUnknown
                    ? "Die Reichweite lässt sich noch nicht für alle Artikel berechnen."
                    : "Kein Engpass für die nächsten sieben Tage berechnet.")}
              </p>
            )}
          </div>
        </div>
        <div className="inventory-question">
          <ArrowRightLeft aria-hidden="true" />
          <div>
            <h3>Kann ich umlagern?</h3>
            <TransferStocks
              today={today}
              reviewNote={reviewNote}
              sites={otherSites}
              needs={[...missing, ...low].map(({ item, reading }) => ({
                id: item.id,
                name: item.name,
                reading: reading!,
              }))}
              userId={userId}
              companyId={companyId}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

function TransferStocks({
  today,
  reviewNote,
  sites,
  needs,
  userId,
  companyId,
}: {
  today: string;
  reviewNote: string | undefined;
  sites: { id: string; name: string }[];
  needs: { id: string; name: string; reading: SiteReading }[];
  userId: string;
  companyId: string;
}) {
  const ids = needs.map((item) => item.id).sort();
  const stocks = useQuery({
    queryKey: ["transfer-stocks", userId, companyId, sites.map((site) => site.id), ids, today],
    enabled: sites.length > 0 && ids.length > 0,
    refetchInterval: 15000,
    queryFn: ({ signal }) =>
      Promise.all(
        sites.map(async (site) => ({
          site,
          readings: await latestStock(site.id, ids, today, signal),
        })),
      ),
  });
  if (!sites.length) return <p>Kein weiterer Standort vorhanden.</p>;
  if (!ids.length) return <p>{reviewNote ?? "Kein Umlagerungsbedarf ermittelt."}</p>;
  if (stocks.isError)
    return (
      <p role="alert">
        Bestände anderer Standorte konnten nicht geladen werden.{" "}
        <Button onClick={() => void stocks.refetch()}>Erneut versuchen</Button>
      </p>
    );
  if (!stocks.data) return <p role="status">Bestände werden verglichen …</p>;
  const groups = new Map<string, { id: string; name: string; detail: string }[]>();
  const unavailable: { id: string; name: string; detail: string }[] = [];
  for (const item of [...needs].sort((a, b) => a.name.localeCompare(b.name, "de"))) {
    const { donors, note } = transferOptions(stocks.data, item.id, item.reading, today);
    if (!donors.length) {
      unavailable.push({ ...item, detail: note });
      continue;
    }
    for (const { site, reading } of donors) {
      const articles = groups.get(site.id) ?? [];
      articles.push({
        ...item,
        detail:
          quantity(reading) + " · Gezählt am " + dateTime.format(new Date(reading.recorded_at)),
      });
      groups.set(site.id, articles);
    }
  }
  const sections = [...sites]
    .sort((a, b) => a.name.localeCompare(b.name, "de"))
    .flatMap((site) => {
      const articles = groups.get(site.id);
      return articles
        ? [{ id: site.id, name: `Gesamtbestand Standort ${site.name}`, articles }]
        : [];
    });
  if (unavailable.length)
    sections.push({
      id: "unavailable",
      name: "Ohne Umlagerungsmöglichkeit",
      articles: unavailable,
    });
  return (
    <>
      {groups.size > 0 && (
        <p>Bei einer Umlagerung den Eigenbedarf des abgebenden Standorts berücksichtigen.</p>
      )}
      {sections.map(({ id, name, articles }) => (
        <section key={id} className="mt-3">
          <h4 className="font-bold">{name}</h4>
          <ul>
            {articles.map((article) => (
              <li key={article.id}>
                {article.name} · {article.detail}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
