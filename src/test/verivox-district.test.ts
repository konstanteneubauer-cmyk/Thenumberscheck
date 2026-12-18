import { describe, expect, it, vi } from "vitest";
import { districtIdFromResult, readDistricts } from "@/lib/verivox-district";
import { saveTariffDistrict } from "@/lib/tariff-district-data";

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from } }));
const link =
  "https://www.verivox.de/stromvergleich/vergleich/#/?plz=06502&usage=30044&profile=G0&product=electricity";
const district = {
  id: "82144",
  name: "Thale / Allrode",
  postalCode: "06502",
  sitePostalCode: "06502",
};
const main = { ...district, id: "63415", name: "Thale" };

it("übernimmt den aktuell ausgewählten Ort aus dem Ergebnislink, auch nach einem Ortswechsel", () => {
  const q = btoa(
    JSON.stringify([8, 1, 0, 1, 0, 0, 0, 1, -1, 0, 1, 1072894, "82144", 1, 12, 12, 30044]),
  );
  expect(districtIdFromResult(link + "&plocation=63415&q=" + encodeURIComponent(q), "06502")).toBe(
    "82144",
  );
  expect(districtIdFromResult(link + "&plocation=63415", "06502")).toBe("63415");
  for (const bad of [
    link,
    link + "&plocation=0",
    link + "&q=ungültig",
    link.replace("06502", "06504") + "&plocation=82144",
    link.replace("G0", "H0") + "&plocation=82144",
    link.replace("www.verivox.de", "example.org") + "&plocation=82144",
  ])
    expect(districtIdFromResult(bad, "06502")).toBeNull();
  expect(readDistricts({ west: district, nord: { ...district, id: "xxx" } })).toEqual({
    west: district,
  });
});

describe("zentrale Ortsteil-Speicherung", () => {
  function db(existing: Record<string, typeof district>, ok = true) {
    const row = {
      metric_config: {
        prices: { strom: { standard: "0,3", branches: {} } },
        tariffDistricts: existing,
      },
      updated_at: "v1",
    };
    const builder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: row, error: null }),
      maybeSingle: vi
        .fn()
        .mockResolvedValue({ data: ok ? { updated_at: "v2" } : null, error: null }),
    };
    from.mockReturnValue(builder);
    return builder;
  }
  it("ändert ausschließlich den ausgewählten Standort und prüft die Revision im Schreibvorgang", async () => {
    const builder = db({ west: main });
    await saveTariffDistrict("firma", "nord", district);
    expect(builder.update).toHaveBeenCalledWith({
      metric_config: {
        prices: { strom: { standard: "0,3", branches: {} } },
        tariffDistricts: { west: main, nord: district },
      },
    });
    expect(builder.eq).toHaveBeenCalledWith("company_id", "firma");
    expect(builder.eq).toHaveBeenCalledWith("updated_at", "v1");
  });
  it("behandelt eine wiederholte Speicherung als Erfolg und meldet gleichzeitige Änderungen", async () => {
    const existing = db({ nord: district });
    await saveTariffDistrict("firma", "nord", district);
    expect(existing.update).not.toHaveBeenCalled();
    await expect(saveTariffDistrict("firma", "nord", main)).rejects.toThrow("inzwischen geändert");
    expect(existing.update).not.toHaveBeenCalled();
    db({}, false);
    await expect(saveTariffDistrict("firma", "nord", district)).rejects.toThrow(
      "inzwischen geändert",
    );
  });
});
