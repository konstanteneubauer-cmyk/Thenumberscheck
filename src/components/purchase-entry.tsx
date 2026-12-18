import { useAdminCompanyView } from "@/components/admin-company-view";
import { useId, useRef, useState, type FormEvent } from "react";
import { ChevronRight, ShoppingCart } from "lucide-react";
import { BranchSelect } from "./branch-select";
import { Button } from "./ui/button";
import type { MeasureData } from "@/lib/savings-measure-data";
import {
  completeOrder,
  PreviouslySavedEntry,
  insertPurchaseEntry,
  purchaseEntry,
  updateQuote,
  type EntryKind,
} from "@/lib/purchase-entry";
import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { formatReadingValue as number, readingValueHint } from "@/lib/reading-value";
import { dateLabel, unitPrice } from "@/lib/calculation-format";
import { netUnitPrice } from "@/lib/savings-measures";

const tabs = { purchase: "Einkauf", plan: "Bestellplan", quote: "Versandangebot" } as const;
type Props = {
  data: MeasureData;
  today: string;
  company: string;
  userId: string;
  articles: string[];
  units: string[];
  allowed: (item: { article: string }) => boolean;
  refresh: () => Promise<unknown>;
};

function Amount({
  label,
  name,
  value,
  unit = "",
}: {
  label: string;
  name: string;
  value?: number | undefined;
  unit?: string;
}) {
  const [hint, setHint] = useState("");
  return (
    <label className="setup-field">
      {label}
      <input
        required
        name={name}
        inputMode="decimal"
        defaultValue={value === undefined ? "" : number(value)}
        onChange={(event) => setHint(readingValueHint(event.target.value, unit))}
      />
      {hint && <small>{hint}</small>}
    </label>
  );
}

function QuoteAmounts({ quote }: { quote?: MeasureData["quotes"][number] }) {
  return (
    <>
      <Amount label="Höchstmenge je Sendung" name="maximum" value={quote?.max_quantity} />
      <Amount
        label="Sammelversand netto (€)"
        name="shipping"
        unit="€"
        value={quote?.shared_shipping_cost}
      />
    </>
  );
}

function Suggestions({ id, items }: { id: string; items: string[] }) {
  return (
    <datalist id={id}>
      {[...new Set(items)].map((value) => (
        <option key={value} value={value} />
      ))}
    </datalist>
  );
}

function Entry({
  kind,
  data,
  today,
  company,
  userId,
  articles,
  units,
  allowed,
  refresh,
}: Props & { kind: EntryKind }) {
  const readOnly = !!useAdminCompanyView();
  const id = useId();
  const [branch, setBranch] = useState(data.sites.length === 1 ? data.sites[0]!.id : "");
  const [gross, setGross] = useState(false);
  const [purchasedOn, setPurchasedOn] = useState(today);
  const [edit, setEdit] = useState<MeasureData["quotes"][number]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reset, setReset] = useState(0);
  const saving = useRef(false);
  const insertId = useRef("");
  const site = (branchId: string) =>
    data.sites.find((row) => row.id === branchId)?.name ?? "Standort";
  const isPurchase = kind === "purchase";
  const quotes = kind === "quote";
  const rows = isPurchase ? data.purchases : quotes ? data.quotes : data.plans;
  const [limit, setLimit] = useState(10);
  const suppliers = [...data.plans, ...data.quotes, ...data.purchases].map((p) => p.supplier);
  async function save(write: () => Promise<void>) {
    if (readOnly || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    clearSaveNotice();
    try {
      await write();
      showSaved();
    } catch (reason) {
      if (reason instanceof PreviouslySavedEntry) insertId.current = "";
      setError(
        reason instanceof Error
          ? reason.message
          : "Speicherung nicht bestätigt. Bitte die Liste prüfen.",
      );
    } finally {
      try {
        await refresh();
      } finally {
        saving.current = false;
        setBusy(false);
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    fields.set("branch", branch);
    void save(async () => {
      if (edit) {
        await updateQuote(company, edit, fields);
        setEdit(undefined);
        return;
      }
      const entry = purchaseEntry(kind, fields, data, allowed);
      insertId.current ||= crypto.randomUUID();
      await insertPurchaseEntry(entry, company, userId, insertId.current);
      insertId.current = "";
      setReset((r) => r + 1);
      setGross(false);
      setPurchasedOn(today);
    });
  }

  return (
    <fieldset disabled={busy} className="min-w-0 [&_label]:font-semibold [&_input]:font-normal">
      <form onSubmit={submit} hidden={!!edit}>
        <div className="setup-grid" key={reset}>
          {!quotes && (
            <>
              <div className="setup-field">
                <label htmlFor={id + "branch"}>Standort</label>
                <BranchSelect
                  branches={data.sites}
                  id={id + "branch"}
                  value={branch}
                  onValueChange={setBranch}
                  disabled={busy}
                  ariaLabel="Standort"
                />
              </div>
              <label className="setup-field">
                Artikel
                <input name="article" list={id + "articles"} maxLength={120} required />
              </label>
            </>
          )}
          <label className="setup-field">
            Lieferant
            <input name="supplier" list={id + "suppliers"} maxLength={120} required />
          </label>
          <label className="setup-field">
            {isPurchase ? "Basiseinheit" : "Versandeinheit"}
            <input
              name="unit"
              placeholder={isPurchase ? "z. B. Liter" : "z. B. Kartons"}
              list={id + "units"}
              maxLength={30}
              required
            />
          </label>
          {isPurchase && (
            <>
              <label className="setup-field">
                Kaufdatum
                <input
                  name="purchased"
                  type="date"
                  min={today.slice(0, 7) + "-01"}
                  max={today}
                  value={purchasedOn}
                  onChange={(event) => setPurchasedOn(event.target.value)}
                  required
                />
              </label>
              <label className="setup-field">
                Preisbasis für Ware und Versand
                <select
                  name="basis"
                  value={gross ? "brutto" : "netto"}
                  onChange={(e) => setGross(e.target.value === "brutto")}
                >
                  <option value="netto">Netto</option>
                  <option value="brutto">Brutto</option>
                </select>
              </label>
              <Amount name="packs" label="Anzahl Packungen" />
              <Amount name="contents" label="Basiseinheiten je Packung" />
              <Amount name="price" label="Warenwert gesamt ohne Versand (€)" unit="€" />
              <Amount name="shipping" label="Versandkosten (€)" unit="€" />
              {gross && <Amount name="vat" label="Umsatzsteuer (%)" unit="%" />}
            </>
          )}
          {kind === "plan" && (
            <>
              <label className="setup-field">
                Lieferung frühestens
                <input name="start" type="date" min={today} required />
              </label>
              <label className="setup-field">
                Lieferung spätestens
                <input name="end" type="date" min={today} required />
              </label>
              <Amount name="quantity" label="Menge in Versandeinheiten" />
              <Amount name="shipping" label="Einzelversand netto (€)" unit="€" />
              <Amount name="distribution" label="Weitertransport zum Standort netto (€)" unit="€" />
            </>
          )}
          {quotes && <QuoteAmounts />}
        </div>
        <Suggestions id={id + "articles"} items={articles} />
        <Suggestions id={id + "suppliers"} items={suppliers} />
        <Suggestions
          id={id + "units"}
          items={[...units, ...data.quotes.map((q) => q.unit), ...data.plans.map((p) => p.unit)]}
        />
        <Button type="submit" variant="gold" disabled={readOnly} className="my-4">
          Speichern
        </Button>
      </form>
      {edit && (
        <form onSubmit={submit}>
          <h3 className="mb-3">
            {edit.supplier} · {edit.unit}
          </h3>
          <div className="setup-grid">
            <QuoteAmounts quote={edit} />
          </div>
          <div className="my-4 flex flex-wrap items-center gap-3">
            <Button type="submit" variant="gold" disabled={readOnly}>
              Änderungen speichern
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setEdit(undefined);
                setError("");
              }}
            >
              Abbrechen
            </Button>
          </div>
        </form>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {!!rows.length && (
        <h3>
          {isPurchase ? "Erfasste Einkäufe" : quotes ? "Versandangebote" : "Offene Bestellpläne"}
        </h3>
      )}
      <ul className="divide-border divide-y">
        {rows.slice(0, limit).map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-center justify-between gap-2 py-2 [overflow-wrap:anywhere]"
          >
            {"purchased_on" in row ? (
              <>
                <span>
                  {site(row.branch_id)} · {row.article} · {row.supplier} ·{" "}
                  {dateLabel(row.purchased_on)}
                  <small>
                    {number(row.pack_count)} × {number(row.units_per_pack)} {row.base_unit} ·{" "}
                    {unitPrice(row.price_total)} + {unitPrice(row.delivery_cost)} Versand (
                    {row.price_basis})
                  </small>
                </span>
                <b>
                  {unitPrice(netUnitPrice(row))} netto je {row.base_unit}
                </b>
              </>
            ) : "window_start" in row ? (
              <>
                <span>
                  {site(row.branch_id)} · {row.article} · {number(row.quantity)} {row.unit} ·{" "}
                  {row.supplier}
                  <small>
                    {dateLabel(row.window_start)} – {dateLabel(row.window_end)} · Versand{" "}
                    {unitPrice(row.separate_shipping_cost)} · Weitertransport{" "}
                    {unitPrice(row.distribution_cost)} netto
                  </small>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  disabled={readOnly}
                  onClick={() => void save(() => completeOrder(company, row))}
                >
                  Als erledigt markieren
                </Button>
              </>
            ) : (
              <>
                <span>
                  {row.supplier} · bis {number(row.max_quantity)} {row.unit} ·{" "}
                  {unitPrice(row.shared_shipping_cost)} netto
                </span>
                <Button
                  type="button"
                  variant="outline"
                  disabled={readOnly || !!edit}
                  onClick={() => {
                    setEdit(row);
                    setError("");
                  }}
                >
                  Angebot ändern
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      {rows.length > limit && (
        <Button type="button" variant="outline" onClick={() => setLimit(limit + 10)}>
          Weitere anzeigen
        </Button>
      )}
    </fieldset>
  );
}

export function PurchaseEntry(props: Props) {
  const [tab, setTab] = useState<EntryKind>("purchase");
  const [opened, setOpened] = useState(false);
  return (
    <details className="sp-advice tnc-purchase-entry">
      <summary onClick={() => setOpened(true)}>
        <ShoppingCart />
        <span>
          <b>Einkäufe, Bestellpläne und Versandangebote erfassen</b>
        </span>
        <ChevronRight className="ml-auto" size={20} />
      </summary>
      <div>
        <div className="sp-tabs mb-4 w-fit">
          {(Object.keys(tabs) as EntryKind[]).map((key) => (
            <button type="button" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
              {tabs[key]}
            </button>
          ))}
        </div>
        {opened &&
          (Object.keys(tabs) as EntryKind[]).map((kind) => (
            <div key={kind} hidden={kind !== tab}>
              <Entry {...props} kind={kind} />
            </div>
          ))}
      </div>
    </details>
  );
}
