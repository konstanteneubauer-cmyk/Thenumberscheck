import { useInfiniteQuery } from "@tanstack/react-query";
import { useHistoryMonth } from "@/hooks/use-history-month";
import { supabase } from "@/integrations/supabase/client";
import { historyStartIso, inHistoryWindow } from "@/lib/history-window";
import { readingSchema, type ReaderWorkspace } from "@/lib/reader-workspace";
import { ReadingHistory } from "./reading-form";
import { Button } from "./ui/button";

// Keep the frequently refreshed reader workspace small. Its first 200 rows
// are sorted by recorded_at DESC and id ASC, including tied stock counts.
const pageSize = 200;
type Cursor = Pick<ReaderWorkspace["readings"][number], "recorded_at" | "id">;

export async function fetchOlderReadings(
  branchId: string,
  current: string,
  cursor: Cursor,
  signal: AbortSignal,
) {
  const { data, error } = await supabase
    .from("readings")
    .select("id,branch_id,reading_type,recorded_at,value,unit,note,materials(name)")
    .eq("branch_id", branchId)
    .gte("recorded_at", historyStartIso(current))
    .or(
      `recorded_at.lt.${cursor.recorded_at},and(recorded_at.eq.${cursor.recorded_at},id.gt.${cursor.id})`,
    )
    .order("recorded_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(pageSize + 1)
    .abortSignal(signal);
  if (error) throw error;
  const rows = data.slice(0, pageSize).map(({ branch_id, materials, ...reading }) => {
    if (branch_id !== branchId) throw new Error("Standortzuordnung prüfen.");
    return readingSchema.parse({ ...reading, material_name: materials?.name ?? null });
  });
  const last = rows.at(-1);
  return {
    rows,
    next:
      last && data.length > pageSize ? { id: last.id, recorded_at: last.recorded_at } : undefined,
  };
}

type Props = { userId: string; workspace: ReaderWorkspace };

export function ReaderHistoryPages({ userId, workspace }: Props) {
  const current = useHistoryMonth();
  const last = workspace.readings.at(-1);
  if (
    workspace.readings.length < pageSize ||
    !last ||
    !inHistoryWindow(last.recorded_at, current)
  ) {
    return <ReadingHistory branchName={workspace.branch.name} readings={workspace.readings} />;
  }
  return (
    <ExtendedHistory
      userId={userId}
      workspace={workspace}
      current={current}
      cursor={{ id: last.id, recorded_at: last.recorded_at }}
    />
  );
}

function ExtendedHistory({
  userId,
  workspace,
  current,
  cursor,
}: Props & { current: string; cursor: Cursor }) {
  const { branch, company, readings } = workspace;
  const pages = useInfiniteQuery({
    queryKey: ["reader-history", userId, company.id, branch.id, current, cursor],
    initialPageParam: cursor,
    queryFn: ({ pageParam, signal }) => fetchOlderReadings(branch.id, current, pageParam, signal),
    getNextPageParam: (page) => page.next,
    gcTime: 0,
    retry: 1,
    refetchInterval: 30_000,
  });
  const seen = new Set(readings.map((row) => row.id));
  const rows = [...readings];
  for (const page of pages.data?.pages ?? []) {
    for (const row of page.rows) {
      if (!seen.has(row.id)) {
        rows.push(row);
        seen.add(row.id);
      }
    }
  }
  return (
    <>
      <ReadingHistory branchName={branch.name} readings={rows} />
      {pages.isError ? (
        <p role="alert" className="field-error">
          Ältere Ablesungen konnten nicht geladen werden.{" "}
          <Button
            variant="outline"
            disabled={pages.isFetching}
            onClick={() =>
              void (pages.isFetchNextPageError ? pages.fetchNextPage() : pages.refetch())
            }
          >
            Erneut versuchen
          </Button>
        </p>
      ) : pages.isPending ? (
        <p role="status">Ältere Ablesungen werden geladen …</p>
      ) : (
        pages.hasNextPage && (
          <Button
            variant="gold"
            className="mt-4"
            disabled={pages.isFetching}
            onClick={() => void pages.fetchNextPage()}
          >
            {pages.isFetchingNextPage ? "Wird geladen …" : "Ältere Ablesungen laden"}
          </Button>
        )
      )}
    </>
  );
}
