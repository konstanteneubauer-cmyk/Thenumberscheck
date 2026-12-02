<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Application architecture
- Authentication email requests use the existing browser Supabase client and shared error classification; synchronous in-flight guards prevent duplicate user submissions without automatic retries.
- Keep prototype setup drafts in browser storage only and use an independent typed demo dataset; no backend or authentication is implied.
- Derive dashboard counts and review states from the same demo records so incomplete reports cannot appear healthy.
- Use shared shell and semantic CSS tokens for all pages, with dedicated routes for prepared navigation destinations.

- Admin access is decided only by the `tnc_is_platform_admin` RPC (src/lib/admin-auth.ts); errors count as non-admin, so no client-side role can grant access.
- /anmelden, /passwort-neu, and /administrator use `ssr: false` because the session lives in browser storage and must also work on the static GitHub Pages build.
- Company self-registration creates a server-side pending row in `public.registration_requests`; only platform admins can approve/reject via transactional RPCs (`tnc_approve_registration_request`, `tnc_reject_registration_request`), and `tnc_create_company` is restricted to platform admins. Account access (src/lib/account-auth.ts) is resolved strictly from database rows/RPCs, never user_metadata.
- Admin company workspaces use caller-authenticated Supabase database RPCs, with admin validation on every operation, so the same screens work on static Pages without a server runtime. Corrections run in private transactional helpers with immutable audit rows; they never edit identities, roles or credentials.
- Key admin company views and queries by company ID and reject mixed-company responses to prevent cross-company state reuse; never reuse local/demo forms for privileged customer editing.
- Render central customer and admin-company dashboards through the same CompanyDashboard component; admin reads use the existing invoker RPC with full branches/setup/materials and a database-wide company reading count, never infer monthly submissions from its limited reading excerpt or trigger customer onboarding.
- The registration e-mail confirmation dialog is component-local state opened only in the signUp branch that has no session, so reloads, logins, failed registrations and password resets never reshow it.
- Approved company leadership (`role === 'leitung'`) setup is decided at `/dashboard` from per-company Supabase state (`public.company_setup`, `public.branches`, `public.materials`), never global localStorage or demo data; incomplete companies enter the 3-step TNC wizard directly and resume their saved step, while existing branch/material identities stay protected.
- Platform admins have a fixed DB-protected `owner` and revocable `deputy` rows in `tnc_private.platform_admins`; deputies come only from pre-authorised `tnc_private.admin_invitations` bound to `invited_user_id` and confirmed e-mail (with alias permanently reserved on `invited_user_id` and non-revivable after revoke). Only the owner can list pending/active/revoked deputies, revoke, rename alias, or delete deputy auth accounts via `/api/owner-delete-deputy`.
- Login aliases resolve to an e-mail only via `tnc_resolve_login_alias` with the correct password (throttled, uniform null), so aliases never enumerate accounts and the static Pages build needs no server. Any authenticated account may read/set only its own case-insensitive alias via `tnc_get_own_login_alias` / `tnc_set_own_login_alias`; optional registration aliases are assigned server-side only after e-mail confirmation (`tnc_apply_verified_registration_alias`) without failing e-mail login on collision.
- Company leaders manage only personal `filialleiter` readers for their own branches through checked RPC wrappers and `/api/public/team-access`; the static Pages client calls the published API with its bearer token. Generated start passwords exist only in the server response and one-time dialog, never in storage or URLs. Active `branch_members` rows enforce branch isolation and mandatory password changes on every read/write; revocation preserves readings and immediately blocks existing sessions.

- Use the Team page’s location filter as the visual reference for dropdown menus: cream-and-gold surface, dark blue text, highlighted option and check mark. Reuse `BranchSelect` wherever a location is selected or filtered.
