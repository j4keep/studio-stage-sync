import { useState } from "react";
import { LifeBuoy, Send, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

/** Support must be accessible inside safety gates: ordinary routes are blocked here. */
export default function AccountAgeSupport() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  const sendRequest = async () => {
    if (!user || !message.trim() || busy) return;
    setBusy(true);
    setError("");
    const { error: ticketError } = await (supabase as any).from("support_tickets").insert({
      user_id: user.id,
      subject: "Account access — age verification review",
      message: message.trim().slice(0, 2000),
    });
    setBusy(false);
    if (ticketError) {
      setError("We couldn't submit your request. Please try again.");
      return;
    }
    setSubmitted(true);
    setMessage("");
  };

  return (
    <div className="w-full">
      <button type="button" onClick={() => setOpen(true)}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 py-2 text-sm font-semibold text-foreground">
        <LifeBuoy className="h-4 w-4" aria-hidden="true" />
        Contact customer support
      </button>
      {open && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center overflow-y-auto bg-black/60 px-4 py-8"
          role="dialog" aria-modal="true" aria-labelledby="age-support-title">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="age-support-title" className="text-lg font-bold text-foreground">Account access support</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Tell our support team why your account age needs review. This request won't automatically unlock your account.
                </p>
              </div>
              <button type="button" aria-label="Close support" onClick={() => setOpen(false)}
                className="rounded-lg p-2 text-muted-foreground"><X className="h-5 w-5" /></button>
            </div>
            {submitted ? (
              <div className="mt-5 space-y-3" role="status">
                <p className="text-sm font-medium text-foreground">Your support request was sent.</p>
                <p className="text-sm text-muted-foreground">
                  The YAJ support team can review the account issue. You can check replies in Help Desk after your access is restored.
                </p>
                <button type="button" onClick={() => setOpen(false)}
                  className="min-h-11 w-full rounded-xl bg-primary text-sm font-semibold text-primary-foreground">Close</button>
              </div>
            ) : (
              <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void sendRequest(); }}>
                <label htmlFor="age-support-message" className="block text-sm font-semibold text-foreground">Describe your account issue</label>
                <textarea id="age-support-message" rows={5} maxLength={2000} required value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="For example: My older account is showing an incorrect age and I can't sign in."
                  className="w-full resize-y rounded-xl border border-border bg-background p-3 text-sm text-foreground" />
                <p className="text-xs text-muted-foreground">Don't include your password, ID documents, or other sensitive information. Support may request verification through a secure process.</p>
                {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
                <button type="submit" disabled={busy || !message.trim() || !user}
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                  <Send className="h-4 w-4" aria-hidden="true" />{busy ? "Sending…" : "Send support request"}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
