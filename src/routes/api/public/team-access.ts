import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { sessionIdFromAccessToken } from "@/lib/reader-session";

const requestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    branchId: z.string().uuid(),
    alias: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]{3,128}$/),
  }),
  z.object({ action: z.literal("reset"), userId: z.string().uuid() }),
  z.object({ action: z.literal("prepare-password-change") }),
  z.object({ action: z.literal("complete-password-change") }),
]);

type TeamRequest = z.infer<typeof requestSchema>;

function allowedOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (
    origin === "https://tnc-insights.de" ||
    origin === "https://www.tnc-insights.de" ||
    origin === "https://thenumberscheck.lovable.app" ||
    origin === "https://id-preview--460486db-5d9a-49bc-a510-9903fdc9bbf2.lovable.app" ||
    /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)
  )
    return origin;
  return null;
}

function corsHeaders(request: Request): HeadersInit {
  const origin = allowedOrigin(request.headers.get("origin"));
  return {
    ...(origin ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "no-store",
  };
}

function json(request: Request, body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status, headers: corsHeaders(request) });
}

function createPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!$%&*+-=?";
  const required = ["A", "g", "7", "!"];
  const values = new Uint32Array(16);
  crypto.getRandomValues(values);
  const chars = required.concat(Array.from(values, (value) => alphabet[value % alphabet.length]!));
  const shuffle = new Uint32Array(chars.length);
  crypto.getRandomValues(shuffle);
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const other = shuffle[index]! % (index + 1);
    [chars[index], chars[other]] = [chars[other]!, chars[index]!];
  }
  return chars.join("");
}

function createPublishableFetch(publishableKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    if (
      publishableKey.startsWith("sb_") &&
      headers.get("Authorization") === `Bearer ${publishableKey}`
    ) {
      headers.delete("Authorization");
    }
    headers.set("apikey", publishableKey);
    return fetch(input, { ...init, headers });
  };
}

function errorStatus(message: string): { status: number; text: string } {
  const normalized = message.toLowerCase();
  if (normalized.includes("alias unavailable") || normalized.includes("login_aliases_lower")) {
    return {
      status: 409,
      text: "Dieser Benutzername ist bereits vergeben. Bitte wählen Sie einen anderen.",
    };
  }
  if (normalized.includes("invalid alias")) {
    return {
      status: 400,
      text: "Bitte 3 bis 128 zulässige Zeichen für den Benutzernamen verwenden.",
    };
  }
  if (normalized.includes("reader not found")) {
    return { status: 404, text: "Dieser aktive Ablesezugang gehört nicht zu Ihrem Unternehmen." };
  }
  if (normalized.includes("forbidden")) {
    return { status: 403, text: "Nur die Unternehmensleitung kann eigene Ablesezugänge verwalten." };
  }
  if (normalized.includes("newer login required")) {
    return {
      status: 409,
      text: "Bitte melden Sie sich nach dem Reset neu mit dem Startkennwort an und setzen Sie danach Ihr eigenes Kennwort.",
    };
  }
  if (normalized.includes("password change not proven")) {
    return {
      status: 409,
      text: "Der Kennwortwechsel konnte nicht nachgewiesen werden. Bitte setzen Sie jetzt ein neues eigenes Kennwort.",
    };
  }
  if (normalized.includes("password reset generation invalid")) {
    return {
      status: 409,
      text: "Dieser Reset ist nicht mehr aktuell. Bitte verwenden Sie das zuletzt übergebene Startkennwort.",
    };
  }
  if (normalized.includes("reader access revoked")) {
    return { status: 403, text: "Ihr Standortzugriff wurde entzogen." };
  }
  return {
    status: 400,
    text: "Der Zugang konnte nicht vorbereitet werden. Bitte prüfen Sie Standort und Benutzername.",
  };
}

export async function handlePost(request: Request): Promise<Response> {
  try {
    const authorization = request.headers.get("authorization");
    if (!authorization?.startsWith("Bearer "))
      return json(request, { error: "Anmeldung erforderlich." }, 401);
    const token = authorization.slice(7).trim();
    if (!token || token.split(".").length !== 3)
      return json(request, { error: "Ungültige Sitzung." }, 401);

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return json(request, { error: "Ungültige Anfrage." }, 400);
    }
    const parsed = requestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return json(
        request,
        { error: "Bitte einen eigenen Standort, einen gültigen Benutzernamen oder Ablesezugang angeben." },
        400,
      );
    }
    const input: TeamRequest = parsed.data;

    const supabaseUrl = process.env["SUPABASE_URL"];
    const publishableKey =
      process.env["SUPABASE_PUBLISHABLE_KEY"] ?? process.env["SUPABASE_ANON_KEY"];
    if (!supabaseUrl || !publishableKey)
      return json(request, { error: "Die Zugangskonfiguration ist nicht vollständig." }, 500);

    const caller = createClient<Database>(supabaseUrl, publishableKey, {
      global: {
        fetch: createPublishableFetch(publishableKey),
        headers: { Authorization: `Bearer ${token}` },
      },
      auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
    });
    const { data: userData, error: userError } = await caller.auth.getUser(token);
    if (userError || !userData.user)
      return json(request, { error: "Ungültige oder abgelaufene Sitzung." }, 401);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    if (input.action === "prepare-password-change" || input.action === "complete-password-change") {
      const sessionId = sessionIdFromAccessToken(token);
      if (!sessionId) {
        return json(
          request,
          { error: "Bitte melden Sie sich erneut an, um den Kennwortwechsel abzuschließen." },
          401,
        );
      }
      const { error: completeError } = await supabaseAdmin.rpc(
        input.action === "prepare-password-change"
          ? "tnc_reader_assert_password_change_session"
          : "tnc_reader_complete_password_change",
        { p_user_id: userData.user.id, p_session_id: sessionId },
      );
      if (completeError) {
        const failure = errorStatus(completeError.message);
        return json(request, { error: failure.text }, failure.status);
      }
      return json(request, { ok: true });
    }

    const startPassword = createPassword();

    if (input.action === "create") {
      const { error: prepareError } = await caller.rpc("tnc_team_prepare_create", {
        p_branch_id: input.branchId,
        p_alias: input.alias,
      });
      if (prepareError) {
        const failure = errorStatus(prepareError.message);
        return json(request, { error: failure.text }, failure.status);
      }

      const internalEmail = `reader-${crypto.randomUUID()}@readers.tnc.invalid`;
      const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
        email: internalEmail,
        email_confirm: true,
        password: startPassword,
        user_metadata: { tnc_reader_account: true },
      });
      if (createError || !created.user) {
        return json(
          request,
          { error: "Der persönliche Zugang konnte nicht erstellt werden. Bitte erneut versuchen." },
          502,
        );
      }

      const { error: finalizeError } = await supabaseAdmin.rpc("tnc_team_finalize_create", {
        p_leader_user_id: userData.user.id,
        p_user_id: created.user.id,
        p_branch_id: input.branchId,
        p_alias: input.alias,
      });
      if (finalizeError) {
        await supabaseAdmin.auth.admin.deleteUser(created.user.id);
        const failure = errorStatus(finalizeError.message);
        return json(request, { error: failure.text }, failure.status);
      }

      return json(request, {
        ok: true,
        userId: created.user.id,
        alias: input.alias,
        startPassword,
      });
    }

    const { error: prepareResetError } = await caller.rpc("tnc_team_prepare_password_reset", {
      p_user_id: input.userId,
    });
    if (prepareResetError) {
      const failure = errorStatus(prepareResetError.message);
      return json(request, { error: failure.text }, failure.status);
    }

    const { error: resetError } = await supabaseAdmin.auth.admin.updateUserById(input.userId, {
      password: startPassword,
    });
    if (resetError) {
      return json(
        request,
        {
          error:
            "Das Startkennwort konnte nicht neu gesetzt werden. Beim nächsten Anmelden ist ein eigenes Kennwort erforderlich.",
        },
        502,
      );
    }

    return json(request, { ok: true, userId: input.userId, startPassword });
  } catch {
    return json(
      request,
      { error: "Der Zugang konnte nicht verarbeitet werden. Bitte versuchen Sie es erneut." },
      500,
    );
  }
}

export const Route = createFileRoute("/api/public/team-access")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) =>
        new Response(null, { status: 204, headers: corsHeaders(request) }),
      POST: async ({ request }) => handlePost(request),
    },
  },
});
