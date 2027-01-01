import { useQuery } from "@tanstack/react-query";
import { staffCapacityData } from "@/lib/staff-capacity-data";

export function useStaffCapacity(company: string, user: string, month: string) {
  const queryKey = ["staff-capacity", user, company, month] as const;
  const query = useQuery({
    queryKey,
    queryFn: () => staffCapacityData(company, month),
    gcTime: 0,
    retry: false,
    refetchInterval: 30_000,
  });
  return { query, queryKey };
}
