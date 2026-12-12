import { createFileRoute, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Calendar, Package } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { BranchSelect } from "@/components/branch-select";
import { CompanySignature } from "@/components/company-signature";
import { PeriodDropdowns } from "@/components/period-dropdowns";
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
import { localDateTimeValue } from "@/lib/reader-workspace";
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
const monthName = new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric" });
const dateTime = new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short" });
function quantity(r: SiteReading) {
  const n = Number(r.value);
  return n.toLocaleString("de-DE", { maximumFractionDigits: 6 }) + " " + countedUnit(n, r.unit);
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
            userId={access.userId}
            companyId={access.companyId}
          />
        </>
      )}
    </AppShell>
  );
}

function Inventory({
  site,
  materials,
  metrics,
  userId,
  companyId,
}: {
  site: { id: string; name: string };
  materials: Material[];
  metrics: ComparisonMetric[];
  userId: string;
  companyId: string;
}) {
  const [month, setMonth] = useState("all");
  const [year, setYear] = useState("all");
  const [limit, setLimit] = useState(20);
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
  const entries = history.data.map((r) => {
    if (r.material_id && !latest.has(r.material_id)) latest.set(r.material_id, r);
    return { r, period: localDateTimeValue(new Date(r.recorded_at)).slice(0, 7) };
  });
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
  const current = entries.filter(
    ({ period }) =>
      (month === "all" || month === period.slice(5)) &&
      (year === "all" || year === period.slice(0, 4)),
  );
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
          {entries[0] && (
            <small>Letzte Zählung · {dateTime.format(new Date(entries[0].r.recorded_at))}</small>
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
      <section className="inventory-history">
        <h2>Erfassungsverlauf</h2>
        <div className="inventory-filters">
          <PeriodDropdowns
            periods={entries.map((e) => e.period)}
            month={month}
            year={year}
            allowAll
            onChange={(m, y) => {
              setMonth(m);
              setYear(y);
              setLimit(20);
            }}
          />
        </div>
        {current.slice(0, limit).map(({ r, period }, i) => (
          <div key={r.id}>
            {current[i - 1]?.period !== period && (
              <h3>
                <Calendar aria-hidden="true" />
                {monthName.format(new Date(r.recorded_at))}
              </h3>
            )}
            <div className="inventory-event">
              <small>{dateTime.format(new Date(r.recorded_at))}</small>
              <strong>
                {r.material_name ?? "Betriebsmittel"} · {quantity(r)}
              </strong>
              {r.note && <span>{r.note}</span>}
            </div>
          </div>
        ))}
        {!current.length && <p>Keine Erfassungen für diese Auswahl.</p>}
        {current.length > limit && (
          <Button variant="outline" onClick={() => setLimit(limit + 20)}>
            Weitere anzeigen
          </Button>
        )}
      </section>
    </div>
  );
}
