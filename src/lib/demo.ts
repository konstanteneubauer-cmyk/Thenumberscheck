import { z } from "zod";

export const industries = ["Fitnessstudio", "Restaurant / Gastronomie", "Kindergarten / Kita", "Pflege / Altenheim", "Hotel / Pension", "Bäckerei / Café", "Physiotherapie / Reha", "Reinigung / Gebäudereinigung", "Sonstige Branche"];
export const companySchema = z.object({
  name: z.string().trim().min(2, "Bitte geben Sie einen Unternehmensnamen ein.").max(100, "Bitte verwenden Sie höchstens 100 Zeichen."),
  industry: z.string().refine(value => industries.includes(value), "Bitte wählen Sie eine Branche aus."),
  branches: z.coerce.number().int("Bitte geben Sie eine ganze Zahl ein.").min(1, "Bitte geben Sie mindestens 1 Standort an."),
  regional: z.boolean(),
});
export type Company = z.infer<typeof companySchema>;
export const draftKey = "filialkompass-setup-draft";
export const demoBranches = [
  { id: "thale", name: "Studio Thale", city: "Thale", complete: true, flagged: true, area: 850, members: 720 },
  { id: "quedlinburg", name: "Studio Quedlinburg", city: "Quedlinburg", complete: true, flagged: false, area: 1100, members: 940 },
  { id: "halberstadt", name: "Studio Halberstadt", city: "Halberstadt", complete: false, flagged: false, area: 960, members: 810 },
];
export function getSummary(branches = demoBranches) {
  return { total: branches.length, complete: branches.filter(b => b.complete).length, missing: branches.filter(b => !b.complete).length, flagged: branches.filter(b => b.complete && b.flagged).length };
}
export function reviewStatus(branch: { complete: boolean; flagged: boolean }) {
  if (!branch.complete) return "Noch nicht möglich";
  return branch.flagged ? "Auffällig" : "Unauffällig";
}