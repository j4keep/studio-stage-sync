import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import AccountAgeSupport from "@/components/safety/AccountAgeSupport";
import { supabase } from "@/integrations/supabase/client";
import { ageFromDob } from "@/lib/safety-balance";
import { signupAgeDecision, SUPPORTED_SIGNUP_COUNTRIES } from "@/lib/youth-jurisdiction";

type Props = {
  existingCountry?: string | null;
  onSaved: () => Promise<unknown>;
  onSignOut: () => Promise<void>;
};

const fieldClassName = "block h-11 w-full min-w-0 max-w-full rounded-lg border border-border bg-background px-3 py-0 text-sm text-foreground";

/** Recovery is only offered for pre-rollout, email-verified legacy accounts.
 * The database independently verifies eligibility and enforces a single use.
 */
export default function LegacyAgeCorrectionGate({ existingCountry, onSaved, onSignOut }: Props) {
  const [dob, setDob] = useState("");
  const [country, setCountry] = useState(existingCountry || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);

  const submit = async () => {
    setError("");
    const age = ageFromDob(dob);
    const decision = signupAgeDecision(age, existingCountry || country);
    if (!decision.allowed) return setError(decision.message);
    if (!confirmed) return setError("Please confirm that this is your real date of birth.");
    setBusy(true);
    try {
      const { error: rpcError } = await supabase.rpc("confirm_legacy_date_of_birth" as any, {
        p_dob: dob,
        p_country: existingCountry || country,
      });
      if (rpcError) throw rpcError;
      await onSaved();
    } catch (e: any) {
      setError(e?.message || "Unable to confirm your date of birth. Contact YAJ support.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-5 py-10">
      <div className="w-full max-w-sm space-y-5 rounded-2xl border border-border bg-card p-5">
        <ShieldCheck className="h-9 w-9 text-primary" />
        <div>
          <h1 className="text-xl font-bold">Confirm your date of birth</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Your account was created before YAJ updated its age requirements. If the birth date on
            your account is incorrect, you may correct it once. Your account and posts will stay intact.
          </p>
        </div>
        <div className="space-y-2">
          <label htmlFor="legacy-dob" className="text-sm font-semibold">Correct date of birth</label>
          <input id="legacy-dob" aria-label="Correct date of birth" type="date" value={dob}
            max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDob(e.target.value)}
            autoComplete="bday" required className={`${fieldClassName} [appearance:none]`} />
        </div>
        {!existingCountry && (
          <div className="space-y-2">
            <label htmlFor="legacy-country" className="text-sm font-semibold">Country of residence</label>
            <select id="legacy-country" value={country} onChange={(e) => setCountry(e.target.value)}
              required className={fieldClassName}>
              <option value="">Select your country</option>
              {SUPPORTED_SIGNUP_COUNTRIES.map((item) => (
                <option key={item.code} value={item.code}>{item.label}</option>
              ))}
            </select>
          </div>
        )}
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-1" />
          <span>I confirm that this is my actual date of birth. I understand I can only correct it once.</span>
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <button type="button" disabled={busy} onClick={() => void submit()}
          className="h-11 w-full rounded-xl bg-primary font-semibold text-primary-foreground disabled:opacity-50">
          {busy ? "Confirming…" : "Confirm age and continue"}
        </button>
        <AccountAgeSupport />
        <button type="button" onClick={() => void onSignOut() }
          className="w-full py-2 text-sm text-muted-foreground">Sign out</button>
        <p className="text-xs text-muted-foreground">
          Accounts that do not meet the minimum age cannot be unlocked here. For an incorrect birth
          date after using this option, contact YAJ support.
        </p>
      </div>
    </div>
  );
}
