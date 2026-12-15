import { useEffect, useState } from "react";
import { checkAccountAccess, type AccountAccess } from "@/lib/account-auth";
import { loadCompanySetup, type CompanySetupState } from "@/lib/company-setup";

// Only an explicitly signed-out account may initialize the browser-only prototype.
// A pending or failed request must never be treated as an empty company.
export function useSetupAccess() {
  const [access, setAccess] = useState<AccountAccess | null>(null);
  const [companySetup, setCompanySetup] = useState<CompanySetupState | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    async function load() {
      const account = await checkAccountAccess(undefined, { strict: true });
      if (!current) return;
      if (account.kind === "company_member" && account.role === "leitung") {
        const setup = await loadCompanySetup(account.companyId, account.companyName);
        if (!current) return;
        setCompanySetup(setup);
      }
      setAccess(account);
    }
    void load().catch(() => {
      if (current) setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [attempt]);

  function retry() {
    setFailed(false);
    setAttempt((value) => value + 1);
  }
  return { access, companySetup, setCompanySetup, failed, retry };
}
