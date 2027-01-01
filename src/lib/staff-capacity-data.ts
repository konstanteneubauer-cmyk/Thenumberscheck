import { supabase } from "@/integrations/supabase/client";
import type { CapacityData } from "./staff-utilization";

export type CapacityChange = {
  employeeId: string;
  version: string | null;
  hours: number | null;
  fixedCost: number | null;
};

export async function staffCapacityData(
  company: string,
  month: string,
  change: CapacityChange | null = null,
): Promise<CapacityData> {
  const client = supabase as unknown as {
    rpc(
      name: "tnc_staff_capacity",
      args: { p_company_id: string; p_month: string; p_change: CapacityChange | null },
    ): PromiseLike<{ data: CapacityData | null; error: { code: string; message: string } | null }>;
  };
  const { data, error } = await client.rpc("tnc_staff_capacity", {
    p_company_id: company,
    p_month: month,
    p_change: change,
  });
  if (error?.code === "P0001") throw new Error(error.message);
  if (error?.code === "42501") throw new Error("Keine Berechtigung für Personaldaten.");
  if (
    error ||
    data?.companyId !== company ||
    data.month !== month ||
    !Array.isArray(data.values) ||
    !Array.isArray(data.nationalHolidays)
  )
    throw new Error("Die Planwerte konnten nicht geladen werden.");
  return data;
}
