import { renderOpenSavingsPanel } from "./render-open-savings-panel";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { annualElectricity, compareElectricityOffer } from "@/lib/electricity-offer";
import { ElectricityOffer, VerivoxComparison } from "@/components/electricity-offer";
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({}) }));
vi.mock("@/lib/site-comparison-data", () => ({ loadComparisonReadings: vi.fn() }));

afterEach(cleanup);
const offer = {
  usage: "24.000",
  oldRate: "30",
  oldBase: "120",
  newRate: "27",
  newBase: "180",
  bonus: "150",
};
it("trennt laufende Kosten, Bonus und den Vorteil im ersten Jahr", () => {
  expect(compareElectricityOffer(offer)).toEqual({ annual: 660, bonus: 150, firstYear: 810 });
  expect(compareElectricityOffer({ ...offer, newRate: "31", bonus: "350" })).toEqual({
    annual: -300,
    bonus: 350,
    firstYear: 50,
  });
  expect(compareElectricityOffer({ ...offer, bonus: "" })?.bonus).toBe(0);
  expect(compareElectricityOffer({ ...offer, oldBase: "" })).toBeNull();
  expect(compareElectricityOffer({ ...offer, bonus: "-1" })).toBeNull();
  expect(compareElectricityOffer({ ...offer, usage: "0" })?.annual).toBe(-60);
});

const site = "nord";
const today = "2026-12-18";
const point = (day: string, value: number, branch_id = site) => ({
  id: day,
  recorded_at: day + "T12:00:00Z",
  branch_id,
  value,
  unit: "kWh",
});
const first = point("2026-12-08", 1500);
const last = point(today, 1600);
it("schätzt den Jahresverbrauch aus den aktuellen, plausiblen Zählerständen des gewählten Standorts", () => {
  expect(annualElectricity([last, point(today, 4000, "west"), first], site, today)?.kWh).toBe(3650);
  expect(annualElectricity([point("2025-12-18", 100), last], site, today)).toMatchObject({
    kWh: 1500,
    estimated: false,
  });
  expect(annualElectricity([point("2024-12-18", 0), last], site, today)).toBeNull();
  expect(annualElectricity([first, point("2026-12-11", 1000), last], site, today)).toBeNull();
  expect(annualElectricity([first, last, point(today, 1650)], site, today)).toBeNull();
  expect(annualElectricity([first, { ...last, unit: "m³" }], site, today)).toBeNull();
});

it("berechnet das Angebot neu, wenn eine Ablesung korrigiert wird", () => {
  const props = {
    company: "c",
    user: "u",
    sites: [{ id: site, name: "Nord", postalCode: "04109" }],
    today,
    prices: { strom: { standard: "0,32", branches: { nord: "0,30" } } },
  };
  const page = renderOpenSavingsPanel(<ElectricityOffer {...props} currentReadings={[first, last]} />);
  const resultLink = (kWh: number) =>
    "https://www.verivox.de/stromvergleich/vergleich/#/?plz=04109&usage=" +
    kWh +
    "&profile=G0&product=electricity&sorting=TotalCostRecommendations&direction=Ascending";
  expect(screen.getByRole("link", { name: /Verivox öffnen/ })).toHaveAttribute(
    "href",
    resultLink(3650),
  );
  fireEvent.click(screen.getByRole("button", { name: "Eigenes Angebot berechnen" }));
  expect(screen.getByLabelText("Bisheriger Arbeitspreis (ct/kWh)")).toHaveValue("30");
  const enter = (label: RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  enter(/Bisheriger Grundpreis/, "100");
  enter(/Neuer Grundpreis/, "100");
  enter(/Neuer Arbeitspreis/, "20");
  enter(/Zugesagter Wechselbonus/, "100");
  const outcome = (label: string, value: string) =>
    expect(within(screen.getByText(label).parentElement!).getByText(value)).toBeTruthy();
  outcome("Jährliche Ersparnis", "365,00 €");
  outcome("Einmaliger Wechselbonus", "100,00 €");
  page.rerender(<ElectricityOffer {...props} currentReadings={[first, point(today, 1700)]} />);
  expect(screen.getByRole("link", { name: /Verivox öffnen/ })).toHaveAttribute(
    "href",
    resultLink(7300),
  );
  outcome("Jährliche Ersparnis", "730,00 €");
  outcome("Vorteil im ersten Jahr", "830,00 €");
  enter(/Jahresverbrauch \(kWh\)/, "24.000");
  expect(screen.getByRole("link", { name: /Verivox öffnen/ })).toHaveAttribute(
    "href",
    resultLink(24000),
  );
  outcome("Jährliche Ersparnis", "2.400,00 €");
});

it("lädt das freigegebene Werbemittel erst auf Wunsch und kennzeichnet den Partnerlink", () => {
  const link = "https://partner.example/angebot";
  const frame = "https://partner.example/rechner";
  const page = render(<VerivoxComparison partnerLink="" iframeSrc="" />);
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByRole("button", { name: "Verivox öffnen" })).toBeDisabled();
  expect(screen.queryByTitle("Verivox-Gewerbestromvergleich")).toBeNull();
  page.rerender(<VerivoxComparison partnerLink={link} iframeSrc={frame} />);
  expect(screen.getByRole("link")).toHaveAttribute("href", link);
  expect(screen.getByRole("link").getAttribute("rel")).toContain("sponsored");
  expect(screen.queryByTitle("Verivox-Gewerbestromvergleich")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Verivox-Rechner hier laden" }));
  expect(screen.getByTitle("Verivox-Gewerbestromvergleich")).toHaveAttribute("src", frame);
  fireEvent.click(screen.getByRole("button", { name: "Verivox-Rechner schließen" }));
  expect(screen.queryByTitle("Verivox-Gewerbestromvergleich")).toBeNull();
});

it("lässt fehlende Angaben ergänzen und übernimmt keine Vergleichsdaten der vorherigen Filiale", () => {
  const props = { company: "c", user: "u", today, prices: undefined, currentReadings: [] };
  const page = renderOpenSavingsPanel(
    <ElectricityOffer {...props} sites={[{ id: "a", city: "Berlin", name: "Mitte" }]} />,
  );
  const link = () => screen.getByRole("link", { name: /Verivox öffnen/ });
  const postcode = screen.getByLabelText("PLZ für den Vergleich");
  const usage = screen.getByLabelText("Jahresverbrauch (kWh)");
  const unavailable = () => {
    expect(screen.queryByRole("link", { name: /Verivox öffnen/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Verivox öffnen/ })).toBeDisabled();
  };
  unavailable();
  fireEvent.change(usage, { target: { value: "21.357,4" } });
  fireEvent.change(postcode, { target: { value: "123" } });
  unavailable();
  fireEvent.change(postcode, { target: { value: "10115" } });
  expect(link().getAttribute("href")).toContain("plz=10115&usage=21357&profile=G0");
  fireEvent.change(usage, { target: { value: "0" } });
  unavailable();
  fireEvent.change(usage, { target: { value: "40.000" } });
  page.rerender(
    <ElectricityOffer {...props} sites={[{ id: "b", name: "West", postalCode: "06502" }]} />,
  );
  expect(screen.getByLabelText("Jahresverbrauch (kWh)")).toHaveValue("");
  unavailable();
  fireEvent.change(screen.getByLabelText("Jahresverbrauch (kWh)"), { target: { value: "12.345" } });
  unavailable();
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Ort / Ortsteil" }), { key: "Enter" });
  fireEvent.click(screen.getByRole("option", { name: "Thale / Allrode" }));
  expect(link().getAttribute("href")).toContain(
    "plz=06502&usage=12345&profile=G0&product=electricity&plocation=82144",
  );
});

it("füllt bei nachgeladenen Ablesungen PLZ und Verbrauch sichtbar vor dem Öffnen aus", () => {
  const props = {
    company: "c",
    user: "u",
    today,
    prices: undefined,
    sites: [{ id: site, city: "Thale", name: "Innenstadt" }],
    districts: {
      [site]: { sitePostalCode: "06502", postalCode: "06502", name: "Thale", id: "63415" },
    },
  };
  const page = renderOpenSavingsPanel(<ElectricityOffer {...props} currentReadings={undefined} />);
  expect(screen.getByLabelText("PLZ für den Vergleich")).toHaveValue("06502");
  expect(screen.getByRole("button", { name: "Verivox öffnen" })).toBeDisabled();
  page.rerender(<ElectricityOffer {...props} currentReadings={[first, last]} />);
  const usage = screen.getByLabelText("Jahresverbrauch (kWh)");
  expect(usage).toBeVisible();
  expect(usage).toHaveValue("3650");
  const link = () => screen.getByRole("link", { name: /Verivox öffnen/ });
  expect(link()).toHaveAttribute(
    "href",
    "https://www.verivox.de/stromvergleich/vergleich/#/?plz=06502&usage=3650&profile=G0&product=electricity&plocation=63415&sorting=TotalCostRecommendations&direction=Ascending",
  );
  fireEvent.change(usage, { target: { value: "0" } });
  expect(screen.queryByRole("link", { name: /Verivox öffnen/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Verbrauch aus Ablesungen übernehmen" }));
  expect(usage).toHaveValue("3650");
  expect(link().getAttribute("href")).toContain("plz=06502&usage=3650");
});

it("speichert die Auswahl für die richtige Filiale und verwirft die Kennung bei einer anderen PLZ", async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  const props = {
    company: "c",
    user: "u",
    today,
    prices: undefined,
    sites: [{ id: site, name: "Nord", city: "Thale" }],
    currentReadings: [first, last],
  };
  renderOpenSavingsPanel(<ElectricityOffer {...props} onSaveDistrict={save} />);
  const place = screen.getByRole("combobox", { name: "Ort / Ortsteil" });
  expect(place).toHaveAccessibleDescription("Bitte auswählen");
  const postcode = screen.getByLabelText("PLZ für den Vergleich");
  const usage = screen.getByLabelText("Jahresverbrauch (kWh)");
  expect(postcode.compareDocumentPosition(place) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(place.compareDocumentPosition(usage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.keyDown(place, { key: "Enter" });
  fireEvent.click(screen.getByRole("option", { name: "Thale / Warnstedt" }));
  expect(screen.queryByRole("button", { name: "Ortsteil speichern" })).toBeNull();
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      site,
      { postalCode: "06502", sitePostalCode: "06502", id: "63416", name: "Thale / Warnstedt" },
      undefined,
    ),
  );
  expect(await screen.findByText("Ortsteil für diesen Standort gespeichert.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("PLZ für den Vergleich"), { target: { value: "10115" } });
  expect(screen.getByRole("link", { name: /Verivox öffnen/ }).getAttribute("href")).not.toContain(
    "plocation",
  );
});

const districtProps = {
  company: "c",
  user: "u",
  today,
  prices: undefined,
  currentReadings: [first, last],
  sites: [{ id: site, name: "West", city: "Halberstadt" }],
};
const districtSelect = () => screen.getByRole("combobox", { name: "Ort / Ortsteil" });
function pickDistrict(name: string) {
  fireEvent.keyDown(districtSelect(), { key: "Enter" });
  fireEvent.click(screen.getByRole("option", { name }));
}

it("bietet für Halberstadt ein einziges Feld mit allen vier Vergleichsorten und speichert direkt", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error("Bitte erneut auswählen."))
    .mockResolvedValue(undefined);
  renderOpenSavingsPanel(<ElectricityOffer {...districtProps} onSaveDistrict={save} />);
  const field = districtSelect().closest(".tariff-district")!;
  expect(field.querySelectorAll("button")).toHaveLength(1);
  expect(field.querySelector("input")).toBeNull();
  fireEvent.keyDown(districtSelect(), { key: "Enter" });
  expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
    "Halberstadt",
    "Halberstadt / Klussiedlung",
    "Halberstadt / Sargstedter Siedlung",
    "Halberstadt / Wehrstedt",
  ]);
  fireEvent.click(screen.getByRole("option", { name: "Halberstadt / Wehrstedt" }));
  expect(await screen.findByText("Bitte erneut auswählen.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Verivox öffnen" })).toBeDisabled();
  pickDistrict("Halberstadt / Wehrstedt");
  expect(await screen.findByText("Ortsteil für diesen Standort gespeichert.")).toBeVisible();
  expect(save).toHaveBeenLastCalledWith(
    site,
    {
      postalCode: "38820",
      sitePostalCode: "38820",
      name: "Halberstadt / Wehrstedt",
      id: "23805",
    },
    undefined,
  );
  expect(screen.getByRole("link", { name: /Verivox öffnen/ }).getAttribute("href")).toContain(
    "plocation=23805",
  );
  expect(screen.getByRole("button", { name: "Eigenes Angebot berechnen" })).toBeVisible();
});

it("zeigt früher gespeicherte Vergleichsorte auch außerhalb der fest hinterlegten Ortsliste", () => {
  const saved = {
    name: "Heidelberg / Bergheim",
    id: "22127",
    postalCode: "69115",
    sitePostalCode: "69115",
  };
  renderOpenSavingsPanel(
    <ElectricityOffer
      {...districtProps}
      sites={[{ id: site, name: "Mitte", postalCode: "69115" }]}
      districts={{ [site]: saved }}
    />,
  );
  expect(districtSelect()).toHaveTextContent(saved.name);
  expect(screen.getByRole("link", { name: /Verivox öffnen/ }).getAttribute("href")).toContain(
    "plocation=22127",
  );
});

it("speichert Orte aus dem PLZ-Verzeichnis und übergibt nur bestätigte Verivox-Kennungen", async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  renderOpenSavingsPanel(
    <ElectricityOffer
      {...districtProps}
      sites={[{ id: site, name: "Mitte", postalCode: "10115" }]}
      onSaveDistrict={save}
    />,
  );
  pickDistrict("Berlin");
  expect(await screen.findByText("Ortsteil für diesen Standort gespeichert.")).toBeVisible();
  expect(save).toHaveBeenCalledWith(
    site,
    { postalCode: "10115", sitePostalCode: "10115", name: "Berlin", id: "" },
    undefined,
  );
  expect(screen.getByRole("link", { name: /Verivox öffnen/ }).getAttribute("href")).not.toContain(
    "plocation",
  );
  expect(screen.getByText(/Verivox kann den Ortsteil nochmals abfragen/)).toBeVisible();
});
