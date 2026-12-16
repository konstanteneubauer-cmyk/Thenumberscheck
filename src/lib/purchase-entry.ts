import { supabase } from "@/integrations/supabase/client";
import type { MeasureData } from "./savings-measure-data";
import { parseReadingValue, formatReadingValue } from "./reading-value";
import { savingsDay } from "./savings";
import { uncertainResponse } from "./reading-write";
import { unitKey } from "./savings-measures";

export type EntryKind = "purchase" | "plan" | "quote";
type Quote = MeasureData["quotes"][number];
type Plan = MeasureData["plans"][number];

function field(form: FormData, name: string, limit = 120) {
  const value = String(form.get(name) ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (!value || value.length > limit) throw new Error("Bitte alle Felder vollständig ausfüllen.");
  return value;
}

function amount(form: FormData, name: string, positive = false) {
  const raw = field(form, name);
  const number = parseReadingValue(raw);
  if (!Number.isFinite(number) || number < 0 || (positive && !number))
    throw new Error("Bitte positive Mengen und gültige Preise eingeben, z. B. 1.675,33.");
  // A rounded JS number would silently replace the user's actual price or quantity.
  const digits = (s: string) => s.replace(/[.,]/g, "").replace(/^0+|0+$/g, "");
  if (digits(raw) !== digits(formatReadingValue(number)))
    throw new Error("Bitte die Anzahl der Stellen prüfen. Der Wert würde gerundet.");
  return number;
}

function day(form: FormData, name: string) {
  const value = field(form, name);
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value)
    throw new Error("Bitte ein gültiges Datum eingeben.");
  return value;
}

export function purchaseEntry(
  kind: EntryKind,
  form: FormData,
  data: MeasureData,
  allowed: (item: { article: string }) => boolean,
  today = savingsDay(new Date()),
) {
  const supplier = field(form, "supplier");
  const unit = field(form, "unit", 30);
  if (kind === "quote") {
    const key = (v: string) => v.trim().toLocaleLowerCase("de-DE").replace(/\s+/g, " ");
    if (
      data.quotes.some(
        (q) => key(q.supplier) === key(supplier) && unitKey(q.unit) === unitKey(unit),
      )
    )
      throw new Error(
        "Für diesen Lieferanten und diese Einheit gibt es bereits ein Angebot. Bitte unten ändern.",
      );
    return {
      table: "supplier_shipping_quotes" as const,
      values: { supplier, unit, ...quoteAmounts(form) },
    };
  }
  const branch_id = String(form.get("branch") ?? "");
  if (!data.sites.some((site) => site.id === branch_id))
    throw new Error("Bitte einen Standort auswählen.");
  const article = field(form, "article");
  if (!allowed({ article }))
    throw new Error("Dieser Artikel ist deaktiviert. Bitte die Kennzahlen prüfen.");
  const item = { supplier, article, branch_id };
  if (kind === "plan") {
    const window_start = day(form, "start"),
      window_end = day(form, "end");
    if (window_start < today || window_start > window_end)
      throw new Error("Bitte ein Lieferfenster ab heute mit gültigem Enddatum wählen.");
    return {
      table: "order_plans" as const,
      values: {
        ...item,
        unit,
        window_start,
        window_end,
        status: "offen",
        quantity: amount(form, "quantity", true),
        separate_shipping_cost: amount(form, "shipping"),
        distribution_cost: amount(form, "distribution"),
      },
    };
  }
  const purchased_on = day(form, "purchased");
  if (purchased_on > today || purchased_on.slice(0, 7) !== today.slice(0, 7))
    throw new Error("Einkäufe können vom Monatsanfang bis heute erfasst werden.");
  const price_basis = field(form, "basis");
  const vat_rate = price_basis === "brutto" ? amount(form, "vat") : 0;
  if (vat_rate >= 100 || !["brutto", "netto"].includes(price_basis))
    throw new Error("Bitte Preisbasis und Umsatzsteuer unter 100 % prüfen.");
  return {
    table: "purchases" as const,
    values: {
      ...item,
      base_unit: unit,
      purchased_on,
      price_basis,
      vat_rate,
      pack_count: amount(form, "packs", true),
      units_per_pack: amount(form, "contents", true),
      price_total: amount(form, "price"),
      delivery_cost: amount(form, "shipping"),
    },
  };
}

function quoteAmounts(form: FormData) {
  return {
    max_quantity: amount(form, "maximum", true),
    shared_shipping_cost: amount(form, "shipping"),
  };
}

export class PreviouslySavedEntry extends Error {}

const changed = "Die Daten haben sich geändert. Bitte die aktuellen Angaben prüfen.";
const uncertain = "Speicherung nicht bestätigt. Bitte die Verbindung prüfen und erneut versuchen.";

export async function insertPurchaseEntry(
  entry: ReturnType<typeof purchaseEntry>,
  companyId: string,
  userId: string,
  id: string,
) {
  const meta = { company_id: companyId, created_by: userId, id };
  const insert = () => {
    switch (entry.table) {
      case "purchases":
        return supabase.from(entry.table).insert({ ...entry.values, ...meta });
      case "order_plans":
        return supabase.from(entry.table).insert({ ...entry.values, ...meta });
      case "supplier_shipping_quotes":
        return supabase.from(entry.table).insert({ ...entry.values, ...meta });
    }
  };
  const submit = async () => insert().select("id").single();
  const response = await submit().catch(() => null);
  if (response?.data?.id === id && !response.error) return;
  if (response?.error && !uncertainResponse(response.status) && response.error.code !== "23505")
    throw new Error("Speicherung abgelehnt. Bitte Eingaben und Berechtigung prüfen.");
  // The same insert ID survives transport errors. Never acknowledge a different payload.
  const verify = async () =>
    supabase.from(entry.table).select("*").eq("company_id", companyId).eq("id", id).maybeSingle();
  const saved = await verify().catch(() => null);
  if (saved?.data) {
    const actual: Record<string, unknown> = saved.data;
    if (Object.entries({ ...entry.values, ...meta }).every(([key, v]) => actual[key] === v)) return;
    throw new PreviouslySavedEntry(
      "Eine frühere Eingabe wurde bereits gespeichert. Bitte die Liste prüfen.",
    );
  }
  throw new Error(response?.error?.code === "23505" ? changed : uncertain);
}

export async function updateQuote(company: string, old: Quote, form: FormData) {
  const response = await supabase
    .from("supplier_shipping_quotes")
    .update(quoteAmounts(form))
    .eq("company_id", company)
    .eq("id", old.id)
    .eq("updated_at", old.updated_at)
    .eq("max_quantity", old.max_quantity)
    .eq("shared_shipping_cost", old.shared_shipping_cost)
    .select("id")
    .maybeSingle();
  if (response.error) throw new Error(uncertain);
  if (response.data?.id !== old.id) throw new Error(changed);
}

export async function completeOrder(company: string, plan: Plan) {
  const response = await supabase
    .from("order_plans")
    .update({ status: "erledigt" })
    .eq("company_id", company)
    .eq("id", plan.id)
    .eq("status", "offen")
    .eq("updated_at", plan.updated_at)
    .select("id")
    .maybeSingle();
  if (response.error) throw new Error(uncertain);
  if (response.data?.id !== plan.id) throw new Error(changed);
}
