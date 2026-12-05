import { useNavigate } from "react-router-dom";
import { Crown, X } from "lucide-react";

interface ProGateModalProps {
  open: boolean;
  onClose: () => void;
  featureName?: string;
  onSubscribe?: () => void;
}

/** Billing preview only; never grant access locally or collect a payment. */
export default function ProGateModal({ open, onClose, featureName }: ProGateModalProps) {
  const navigate = useNavigate();
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <section role="dialog" aria-modal="true" aria-label="YAJ membership" className="relative w-full max-w-sm space-y-4 rounded-2xl border border-border bg-card p-6 text-center" onClick={e=>e.stopPropagation()}>
        <button type="button" aria-label="Close" onClick={onClose} className="absolute right-3 top-3 rounded-full bg-muted p-2"><X className="h-4 w-4" /></button>
        <Crown className="mx-auto h-9 w-9 text-primary" />
        <h2 className="text-xl font-bold">YAJ Membership</h2>
        <p className="text-sm text-muted-foreground">{featureName ? featureName + " — explore planned membership benefits." : "Explore Free, Plus and Pro membership plans."}</p>
        <button type="button" onClick={()=>{onClose();navigate("/settings/membership");}} className="w-full rounded-xl bg-primary py-3 text-sm font-bold text-primary-foreground">Compare membership plans</button>
        <p className="text-xs text-muted-foreground">Paid subscriptions are not yet available.</p>
      </section>
    </div>
  );
}
