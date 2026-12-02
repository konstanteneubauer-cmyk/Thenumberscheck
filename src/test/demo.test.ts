import { describe, it, expect } from "vitest";
import { companySchema, getSummary, reviewStatus, demoBranches } from "@/lib/demo";
describe("Demo-Statuslogik", () => {
  it("hat genau drei Standorte", () => expect(getSummary().total).toBe(3));
  it("hat zwei vollständige Meldungen", () => expect(getSummary().complete).toBe(2));
  it("hat eine fehlende Meldung", () => expect(getSummary().missing).toBe(1));
  it("hat einen auffälligen Standort", () => expect(getSummary().flagged).toBe(1));
  it("bewertet ohne Meldung nicht als unauffällig", () => { const missing = demoBranches.find(b => !b.complete); if (!missing) throw new Error("Fehlende Demostandort"); expect(reviewStatus(missing)).toBe("Noch nicht möglich"); });
});
const valid = { name: "Testunternehmen", industry: "Fitnessstudio", branches: 3, regional: false };
describe("Einrichtung", () => {
  it("erlaubt sonstige Branchen", () => expect(companySchema.safeParse({ ...valid, industry: "Sonstige Branche" }).success).toBe(true));
  it("verlangt mindestens einen Standort", () => { expect(companySchema.safeParse({ ...valid, branches: 0 }).success).toBe(false); expect(companySchema.safeParse({ ...valid, branches: 1 }).success).toBe(true); });
  it("verlangt ganze Standortzahlen", () => expect(companySchema.safeParse({ ...valid, branches: 1.5 }).success).toBe(false));
  it("verlangt Unternehmensnamen", () => expect(companySchema.safeParse({ ...valid, name: " " }).success).toBe(false));
  it("erlaubt eine optionale Regionalleitung", () => { expect(companySchema.safeParse({ ...valid, regional: true }).success).toBe(true); expect(companySchema.safeParse(valid).success).toBe(true); });
});