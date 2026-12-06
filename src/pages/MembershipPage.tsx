import { useState } from "react";
import { useMembershipUsage, useExtendedMembershipUsage } from "@/hooks/use-membership-usage";
import { useAuth } from "@/contexts/AuthContext";
import { BENEFITS } from "@/lib/membership-contract";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Check, Crown, Users, Zap } from "lucide-react";

const plans = [
  { name: "Free", monthly: 0, annual: 0, icon: Users, description: "Connect, discover and explore.", features: BENEFITS.filter(b=>b.tier==="free").map(b=>b.label) },
  { name: "Plus", monthly: 999, annual: 9999, icon: Zap, description: "More room to create and explore.", features: ["Everything in Free", ...BENEFITS.filter(b=>b.tier==="plus").map(b=>b.label)] },
  { name: "Pro", monthly: 2499, annual: 24999, icon: Crown, description: "Tools for businesses and creators.", features: ["Everything in Plus", ...BENEFITS.filter(b=>b.tier==="pro").map(b=>b.label)] },
] as const;
const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents === 0 ? 0 : 2 }).format(cents / 100);

export default function MembershipPage() {
  const navigate = useNavigate();
  const [annual, setAnnual] = useState(false);
  const { user } = useAuth();
  const usage = useMembershipUsage();
  const extended = useExtendedMembershipUsage();
  return (
    <main className="min-h-[100dvh] bg-background text-foreground pb-32">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
        <button type="button" onClick={() => navigate("/settings")} aria-label="Back to settings" className="h-10 w-10 rounded-full bg-muted flex items-center justify-center"><ArrowLeft className="h-5 w-5" /></button>
        <h1 className="text-lg font-bold">Membership & subscriptions</h1>
      </header>
      <div className="mx-auto max-w-5xl px-4 py-6 space-y-5">
        <div className="text-center space-y-2">
          <p className="text-xs font-bold uppercase tracking-widest text-primary">YAJ Membership</p>
          <h2 className="text-2xl font-black">Choose your YAJ experience</h2>
          <p className="text-sm text-muted-foreground">Connect for free. Unlock more with Plus or Pro.</p>
        </div>
        <div className="rounded-xl border border-border bg-muted/50 p-3 text-sm text-muted-foreground" role="status">Membership preview. Paid plans are not available for purchase yet. Existing access remains unchanged. Prices and benefits are proposed; usage allowances will be confirmed before billing opens.</div>
        {user && <section className="rounded-xl border border-border p-4 space-y-3"><h3 className="font-bold">Your membership & recorded AI usage</h3>{usage.isPending ? <p className="text-sm">Checking account…</p> : usage.isError || !usage.data ? <p className="text-sm text-muted-foreground">Usage is unavailable. No allowance has been assumed.</p> : <><p className="text-sm">Verified plan: <strong className="capitalize">{usage.data.tier}</strong></p><p className="text-xs text-muted-foreground">Preview allowances, not yet fully enforced. Counts include admitted requests that may fail.</p>{usage.data.requests.map(item => <div key={item.feature} className="space-y-1"><p className="text-sm font-medium">{({"ask-yaj":"AI chat","yaj-image":"Image generation","yaj-jobs-ai":"Job and résumé AI","yaj-document":"Document analysis"} as Record<string,string>)[item.feature] || item.feature}</p><p className="text-xs">{item.used} recorded / {item.limit} proposed · {item.remaining} remaining at proposed limit</p><progress className="w-full" max={Math.max(1,item.limit)} value={Math.min(item.used,item.limit)} /><p className="text-xs text-muted-foreground">Period resets {new Date(item.resets_at).toLocaleString()}</p></div>)}</>}<button type="button" className="text-sm underline" onClick={() => void usage.refetch()} disabled={usage.isFetching}>Refresh usage</button></section>}
        {user && <section className="rounded-xl border border-border p-4 space-y-3">
          <h3 className="font-bold">Voice, storage and station usage</h3>
          {extended.isPending ? <p className="text-sm">Checking allowances…</p> : extended.isError || !extended.data ? <p className="text-sm text-muted-foreground">Extended usage unavailable.</p> : <>
            <p className="text-sm">AI voice: {(extended.data.voice.used_seconds/60).toFixed(1)} / {extended.data.voice.limit_seconds/60} minutes recorded</p>
            <p className="text-xs text-muted-foreground">Resets {new Date(extended.data.voice.resets_at).toLocaleString()}</p>
            <p className="text-sm">Storage: {(extended.data.storage.recorded_bytes/1e6).toFixed(1)} / {(extended.data.storage.limit_bytes/1e6).toFixed(0)} MB recorded</p>
            {!extended.data.storage.inventory_complete && <p className="text-xs text-muted-foreground">Partial inventory: older R2 files are not yet reconciled. Not a final storage balance.</p>}
            <p className="text-sm">Radio stations: {extended.data.stations.used} / {extended.data.stations.limit} · {extended.data.stations.enforced?"new creation limited":"preview limit"}</p>
          </>}
          <button type="button" className="text-sm underline" onClick={()=>void extended.refetch()} disabled={extended.isFetching}>Refresh allowances</button>
        </section>}
        <div className="mx-auto flex max-w-xs gap-1 rounded-xl bg-muted p-1" aria-label="Billing period">
          {[false, true].map(value => <button key={String(value)} type="button" aria-pressed={annual === value} onClick={() => setAnnual(value)} className={`flex-1 rounded-lg py-2 text-sm font-semibold ${annual === value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>{value ? "Annual" : "Monthly"}</button>)}
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {plans.map(plan => <section key={plan.name} className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5">
            <div className="flex items-center gap-3"><div className="rounded-xl bg-primary/10 p-3 text-primary"><plan.icon className="h-6 w-6" /></div><div><h3 className="text-lg font-bold">YAJ {plan.name}</h3><p className="text-xs text-muted-foreground">{plan.description}</p></div></div>
            <div><span className="text-3xl font-black">{money(annual ? plan.annual : plan.monthly)}</span><span className="text-sm text-muted-foreground"> {plan.monthly === 0 ? "forever" : annual ? "/ year" : "/ month"}</span>{annual && plan.monthly > 0 && <p className="text-xs text-muted-foreground mt-1">Save {money(plan.monthly * 12 - plan.annual)} compared with monthly billing.</p>}</div>
            <ul className="flex-1 space-y-3 border-t border-border pt-4">{plan.features.map(feature => <li key={feature} className="flex gap-2 text-sm"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{feature}</li>)}</ul>
            {plan.monthly === 0 ? <button type="button" onClick={() => navigate("/explore")} className="rounded-xl border border-border py-3 text-sm font-semibold">Continue exploring</button> : <button type="button" disabled className="rounded-xl bg-primary/10 py-3 text-sm font-bold text-muted-foreground">Coming soon</button>}
          </section>)}
        </div>
        <section className="rounded-xl border border-border p-4 space-y-2"><h3 className="font-bold">Manage subscription</h3><p className="text-sm text-muted-foreground">Billing is not connected. Purchase restoration, subscription changes and cancellation will be available after verified payment integration. No payment is collected on this page.</p></section>
        <p className="text-center text-xs text-muted-foreground">Safety, reporting, blocking and parental controls remain available without a paid membership.</p>
      </div>
    </main>
  );
}
