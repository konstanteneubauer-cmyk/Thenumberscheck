import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createPublishableFetch(publishableKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }
    if (publishableKey.startsWith("sb_") && headers.get("Authorization") === `Bearer ${publishableKey}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", publishableKey);
    return fetch(input, { ...init, headers });
  };
}

export const Route = createFileRoute("/api/owner-delete-deputy")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authHeader = request.headers.get("authorization");
        if (!authHeader || !authHeader.startsWith("Bearer ")) {
          return Response.json({ error: "Anmeldung erforderlich." }, { status: 401 });
        }
        const token = authHeader.slice("Bearer ".length).trim();
        if (!token || token.split(".").length !== 3) {
          return Response.json({ error: "Ungültige Sitzung." }, { status: 401 });
        }

        let targetUserId = "";
        try {
          const body = (await request.json()) as { userId?: unknown };
          targetUserId = typeof body?.userId === "string" ? body.userId.trim() : "";
        } catch {
          return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
        }

        if (!UUID_RE.test(targetUserId)) {
          return Response.json({ error: "Ungültige Benutzer-ID." }, { status: 400 });
        }

        const supabaseUrl = process.env["SUPABASE_URL"];
        const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"] ?? process.env["SUPABASE_ANON_KEY"];
        if (!supabaseUrl || !publishableKey) {
          return Response.json({ error: "Serverkonfiguration unvollständig." }, { status: 500 });
        }

        const callerClient = createClient<Database>(supabaseUrl, publishableKey, {
          global: {
            fetch: createPublishableFetch(publishableKey),
            headers: { Authorization: `Bearer ${token}` },
          },
          auth: {
            storage: undefined,
            persistSession: false,
            autoRefreshToken: false,
          },
        });

        const { data: userData, error: userError } = await callerClient.auth.getUser(token);
        if (userError || !userData?.user) {
          return Response.json({ error: "Ungültige Sitzung." }, { status: 401 });
        }

        if (userData.user.id === targetUserId) {
          return Response.json(
            { error: "Der Hauptadministrator kann nicht entfernt werden." },
            { status: 403 },
          );
        }

        const { data: allowed, error: prepError } = await callerClient.rpc("tnc_owner_prepare_delete_deputy", {
          p_user_id: targetUserId,
        });

        if (prepError || allowed !== true) {
          const msg = prepError?.message?.toLowerCase() ?? "";
          if (msg.includes("owner is protected")) {
            return Response.json(
              { error: "Der Hauptadministrator ist geschützt und kann nicht entfernt werden." },
              { status: 403 },
            );
          }
          if (msg.includes("deputy not found") || msg.includes("not a deputy")) {
            return Response.json(
              { error: "Das ausgewählte Konto ist keine Stellvertretung." },
              { status: 404 },
            );
          }
          return Response.json(
            { error: "Nur der Hauptadministrator kann ein Stellvertreterkonto entfernen." },
            { status: 403 },
          );
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(targetUserId);
        if (deleteError && !deleteError.message.toLowerCase().includes("not found")) {
          return Response.json(
            { error: "Das Benutzerkonto konnte nicht vollständig entfernt werden." },
            { status: 500 },
          );
        }

        return Response.json({ ok: true }, { status: 200 });
      },
    },
  },
});