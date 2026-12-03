import { expect, it } from "vitest";
import { postalOptions, resolvedPostalCode, teamLocation } from "@/lib/postal-codes";

it("preserves leading zeros and requires a choice for Berlin", () => {
  expect(postalOptions(" thale ")).toEqual(["06502"]);
  expect(resolvedPostalCode("Berlin")).toBe("");
  expect(resolvedPostalCode("Berlin","06502")).toBe("");
  expect(postalOptions("Berlin")).toContain("10115");
  expect(teamLocation({city:"Berlin",postal_code:"10115",name:"Nord"})).toBe("10115 Berlin · Nord");
  expect(teamLocation({city:"Thale",name:"Innenstadt"})).toBe("06502 Thale · Innenstadt");
});
