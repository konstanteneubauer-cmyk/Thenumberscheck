import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

export function SignOutButton() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");

  async function signOut() {
    setSigningOut(true);
    setSignOutError("");
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      queryClient.clear();
      await navigate({ to: "/anmelden", replace: true });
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
