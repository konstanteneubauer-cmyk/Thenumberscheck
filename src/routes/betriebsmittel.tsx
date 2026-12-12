import { createFileRoute, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowRightLeft, ChartNoAxesColumnIncreasing, Package } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { BranchSelect } from "@/components/branch-select";
import { CompanySignature } from "@/components/company-signature";
import { SignOutButton } from "@/components/sign-out-button";
import { Button } from "@/components/ui/button";
import { checkAccountAccess } from "@/lib/account-auth";
import {
  loadReadingSites,
  loadSiteReadings,
  type SiteReading,
  type HistoryCursor,
} from "@/lib/company-readings";
import { loadComparisonSettings } from "@/lib/site-comparison-data";
import type { ComparisonMetric } from "@/lib/site-comparison";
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
const dateTime = new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short" });
function quantity(r: SiteReading) {
  const n = Number(r.value);
  return n.toLocaleString("de-DE", { maximumFractionDigits: 6 }) + " " + countedUnit(n, r.unit);
}

// Estimate from the latest uninterrupted counting period, stopping at a restock or unit change.
function estimatedDays(readings: SiteReading[]) {
  const newest = readings[0];
  if (!newest) return null;
  let previous = newest;
  let declines = 0;
  for (const older of readings.slice(1, 7)) {
    if (
      older.unit !== newest.unit ||
      Number(older.value) < Number(previous.value) ||
      Date.parse(older.recorded_at) >= Date.parse(previous.recorded_at)
    )
      break;
    if (Number(older.value) > Number(previous.value)) declines++;
    previous = older;
  }
  if (declines < 2) return null;
  const elapsedDays =
    (Date.parse(newest.recorded_at) - Date.parse(previous.recorded_at)) / 86400000;
  return (Number(newest.value) * elapsedDays) / (Number(previous.value) - Number(newest.value));
}

function InventoryPage() {
  const { access } = Route.useRouteContext();
  const [picked, setPicked] = useState("");
  const sites = useQuery({
    queryKey: ["reading-sites", access.userId, access.companyId],
    queryFn: () => loadReadingSites(access.companyId),
    refetchInterval: 15000,
  });
  const settings = useQuery({
    queryKey: ["comparison-settings", access.userId, access.companyId],
    queryFn: () => loadComparisonSettings(access.companyId, access.companyName),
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
            metrics={settings.data.metrics}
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
  metrics,
  userId,
  companyId,
}: {
  otherSites: { id: string; name: string }[];
  site: { id: string; name: string };
  materials: Material[];
  metrics: ComparisonMetric[];
  userId: string;
  companyId: string;
}) {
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
  const latest = new Map<string, SiteReading>();
  const counts = new Map<string, SiteReading[]>();
  for (const reading of history.data) {
    if (!reading.material_id) continue;
    if (!latest.has(reading.material_id)) latest.set(reading.material_id, reading);
    const list = counts.get(reading.material_id) ?? [];
    list.push(reading);
    counts.set(reading.material_id, list);
  }
  const rows = materials.map((item) => {
    const reading = latest.get(item.id);
    const metric = metrics.find((m) => m.id === item.id);
    const tariff =
      reading?.unit === metric?.unit ? metric?.tariff : metric?.pastPrices?.[reading?.unit ?? ""];
    const price = priceNumber(branchPrice(tariff, site.id));
    const cents = !reading
      ? null
      : Number(reading.value) === 0
        ? 0
        : price === null
          ? null
          : Math.round(Number(reading.value) * price * 100);
    return { item, reading, cents };
  });
  const valued = rows.filter((row) => row.cents !== null);
  const total = valued.reduce((sum, row) => sum + (row.cents ?? 0), 0);
  const missing = rows.filter((row) => row.reading && Number(row.reading.value) === 0);
  const low = rows
    .flatMap(({ item, reading }) => {
      if (!reading) return [];
      const amount = Number(reading.value);
      return amount > 0 && amount < 10
        ? [{ item, reading, amount, days: estimatedDays(counts.get(item.id) ?? []) }]
        : [];
    })
    .sort((a, b) => a.amount - b.amount || a.item.name.localeCompare(b.item.name, "de"));
  return (
    <div className="inventory-layout">
      <section className="inventory-stock">
        <div className="inventory-value">
          <div>
            <strong>
              {valued.length < rows.length ? "Bekannter Warenwert netto" : "Gesamtwert netto"}
            </strong>
            <b>{valued.length ? money.format(total / 100) : "–"}</b>
          </div>
          {history.data[0] && (
            <small>Letzte Zählung · {dateTime.format(new Date(history.data[0].recorded_at))}</small>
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
              {rows.map(({ item, reading, cents }) => (
                <tr key={item.id}>
                  <th scope="row">
                    {item.name}
                    {reading && (
                      <small>Gezählt am {dateTime.format(new Date(reading.recorded_at))}</small>
                    )}
                  </th>
                  <td>{reading ? quantity(reading) : "Noch nicht gezählt"}</td>
                  <td>
                    {cents !== null ? money.format(cents / 100) : reading ? "Preis fehlt" : "–"}
                  </td>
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
              <p>
                {latest.size
                  ? "Kein Nullbestand bei den zuletzt gezählten Artikeln."
                  : "Noch keine Zählung vorhanden."}
              </p>
            )}
          </div>
        </div>
        <div className="inventory-question">
          <ChartNoAxesColumnIncreasing aria-hidden="true" />
          <div>
            <h3>Was wird als Nächstes knapp?</h3>
            {low.length ? (
              low.map(({ item, reading, days }) => (
                <div key={item.id}>
                  <strong>
                    {item.name} · {quantity(reading)}
                  </strong>
                  {days !== null && (
                    <p>
                      Geschätzte Reichweite ab der Zählung am{" "}
                      {dateTime.format(new Date(reading.recorded_at))}:{" "}
                      {days < 1
                        ? "unter einem Tag"
                        : "ca. " + Math.round(days) + (Math.round(days) === 1 ? " Tag" : " Tage")}
                      .
                    </p>
                  )}
                </div>
              ))
            ) : (
              <p>
                {latest.size
                  ? "Kein gezählter Restbestand unter 10 Einheiten."
                  : "Noch keine Zählung vorhanden."}
              </p>
            )}
          </div>
        </div>
        <div className="inventory-question">
          <ArrowRightLeft aria-hidden="true" />
          <div>
            <h3>Kann ich umlagern?</h3>
            <TransferStocks
              sites={otherSites}
              needs={[...missing, ...low].map(({ item, reading }) => ({
                id: item.id,
                name: item.name,
                unit: reading!.unit,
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
  sites,
  needs,
  userId,
  companyId,
}: {
  sites: { id: string; name: string }[];
  needs: { id: string; name: string; unit: string }[];
  userId: string;
  companyId: string;
}) {
  const ids = needs.map((item) => item.id).sort();
  const stocks = useQuery({
    queryKey: ["transfer-stocks", userId, companyId, sites.map((site) => site.id), ids],
    enabled: sites.length > 0 && ids.length > 0,
    refetchInterval: 15000,
    queryFn: ({ signal }) =>
      Promise.all(
        sites.map(async (site) => {
          const remaining = new Set(ids);
          const readings: Record<string, SiteReading> = {};
          let cursor: HistoryCursor | null = null;
          do {
            signal.throwIfAborted();
            const page = await loadSiteReadings(site.id, cursor, "betriebsmittel");
            for (const reading of page.readings) {
              if (reading.material_id && remaining.delete(reading.material_id))
                readings[reading.material_id] = reading;
            }
            cursor = page.next;
          } while (cursor && remaining.size);
          return { id: site.id, readings };
        }),
      ),
  });
  if (!sites.length) return <p>Kein weiterer Standort vorhanden.</p>;
  if (!ids.length) return <p>Kein Umlagerungsbedarf ermittelt.</p>;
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
    const matches = stocks.data.flatMap(({ id, readings }) => {
      const reading = readings[item.id];
      return reading && countedUnit(1, reading.unit) === countedUnit(1, item.unit)
        ? [{ id, reading }]
        : [];
    });
    const highest = Math.max(...matches.map((match) => Number(match.reading.value)));
    if (!(highest > 0)) {
      unavailable.push({
        ...item,
        detail: matches.length ? "Kein positiver Bestand" : "Kein vergleichbarer Bestand erfasst",
      });
      continue;
    }
    for (const { id, reading } of matches) {
      if (Number(reading.value) !== highest) continue;
      const articles = groups.get(id) ?? [];
      articles.push({ ...item, detail: quantity(reading) });
      groups.set(id, articles);
    }
  }
  const sections = [...sites]
    .sort((a, b) => a.name.localeCompare(b.name, "de"))
    .flatMap((site) => {
      const articles = groups.get(site.id);
      return articles ? [{ ...site, articles }] : [];
    });
  if (unavailable.length)
    sections.push({
      id: "unavailable",
      name: "Ohne Umlagerungsmöglichkeit",
      articles: unavailable,
    });
  return sections.map(({ id, name, articles }) => (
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
  ));
}
