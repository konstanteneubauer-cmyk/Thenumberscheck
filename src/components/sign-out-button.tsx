import { useState } from "react";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

export function SignOutButton() {
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");

  async function signOut() {
    setSigningOut(true);
    setSignOutError("");
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      window.location.replace(import.meta.env.BASE_URL + "anmelden");
    } catch {
      setSignOutError("Abmelden fehlgeschlagen. Bitte versuchen Sie es erneut.");
    } finally {
      setSigningOut(false);
    }
  }

  return <div className="flex flex-col items-end">
    <Button type="button" variant="gold" disabled={signingOut} onClick={signOut}>
      <LogOut aria-hidden="true" /> Abmelden
    </Button>
    {signOutError && <p role="alert" className="field-error">{signOutError}</p>}
  </div>;
}
