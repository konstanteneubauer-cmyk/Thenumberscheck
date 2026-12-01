import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

type Branch = { id: string; name: string };
type Workspace = { companyId: string; name: string; manager: boolean; branches: Branch[] };

export function CompanyWorkspace() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [message, setMessage] = useState("Unternehmen wird geladen …");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) throw new Error("Bitte erneut anmelden.");
      const { data: memberships, error } = await supabase.from("company_members")
        .select("company_id, role").eq("user_id", user.id);
      if (error) throw new Error("Die Unternehmenszuordnung konnte nicht geladen werden.");
      let membership = memberships[0];
      if (!membership && typeof user.user_metadata.tnc_signup_company === "string") {
        const { data, error: createError } = await supabase.rpc("tnc_create_company", {
          company_name: user.user_metadata.tnc_signup_company,
        });
        if (createError) throw new Error("Das Unternehmen konnte nicht eingerichtet werden. Bitte erneut anmelden.");
        membership = { company_id: data, role: "leitung" };
      }
      if (!membership) throw new Error("Für dieses Konto ist kein Unternehmen hinterlegt.");
      const companyId = membership.company_id;
      const [company, branches] = await Promise.all([
        supabase.from("companies").select("name").eq("id", companyId).single(),
        supabase.from("branches").select("id, name").eq("company_id", companyId).order("name"),
      ]);
      if (company.error || branches.error) throw new Error("Unternehmen oder Filialen konnten nicht geladen werden.");
      if (active) {
        setWorkspace({ companyId, name: company.data.name, manager: membership.role === "leitung", branches: branches.data });
        setMessage("");
      }
    }
    void load().catch(error => { if (active) setMessage(error.message); });
    return () => { active = false; };
  }, []);

  async function addBranch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspace?.manager || saving) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const name = String(values.get("name") ?? "").trim();
    const city = String(values.get("city") ?? "").trim();
    const area = String(values.get("area") ?? "");
    if (name.length < 2) { setMessage("Bitte einen Filialnamen eingeben."); return; }
    setSaving(true);
    setMessage("");
    const { data, error } = await supabase.from("branches").insert({
      company_id: workspace.companyId, name, city: city || null, area_sqm: area ? Number(area) : null,
    }).select("id, name").single();
    setSaving(false);
    if (error) { setMessage("Die Filiale konnte nicht gespeichert werden."); return; }
    setWorkspace(current => current && ({ ...current, branches: [...current.branches, data] }));
    form.reset();
    setMessage("Filiale gespeichert.");
  }

  return <section>
    {workspace && <>
      <h2>{workspace.name}</h2>
      <h3>{workspace.manager ? "Filialübersicht" : "Zugewiesene Filialen"}</h3>
      {workspace.branches.length ? <ul>{workspace.branches.map(branch => <li key={branch.id}>{branch.name}</li>)}</ul> : <p>Es sind noch keine Filialen verfügbar.</p>}
      {workspace.manager && <form className="setup-field" onSubmit={addBranch}>
        <label>Filialname <input name="name" required minLength={2} maxLength={80}/></label>
        <label>Ort <input name="city" maxLength={80}/></label>
        <label>Fläche in m² <input name="area" type="number" min="0.01" step="any"/></label>
        <Button type="submit" variant="gold" disabled={saving}>Filiale anlegen</Button>
      </form>}
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
