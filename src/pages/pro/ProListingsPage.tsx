import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { AlertCircle, ArrowLeft, Crown, Eye, EyeOff, Loader2, Lock, Package } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { listMarketplaceListings, type MarketplaceListing } from "@/lib/marketplace-api";
import { formatPrice } from "@/lib/marketplace";
import { bulkSetListingStatus, getProToolsAccess, proToolsErrorMessage, type BulkListingAction } from "@/lib/pro-tools";

const MAX_BATCH = 100;
type Tab = "active" | "draft";

/** A draft can be published in bulk only when it has a title and stock. */
const readyToPublish = (l: MarketplaceListing) => l.title.trim().length > 0 && Number(l.quantity) >= 1;

export default function ProListingsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("active");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [working, setWorking] = useState(false);

  const access = useQuery({
    queryKey: ["pro-tools-access", user?.id],
    enabled: !!user,
    queryFn: getProToolsAccess,
  });
  const allowed = access.data?.allowed === true;

  const listings = useQuery({
    queryKey: ["pro-bulk-listings", user?.id],
    enabled: !!user && allowed,
    queryFn: () =>
      listMarketplaceListings({ sellerId: user!.id, viewerId: user!.id, status: ["active", "draft"], limit: 200 }),
  });

  const rows = useMemo(() => (listings.data ?? []).filter((l) => l.status === tab), [listings.data, tab]);
  const selectable = useMemo(() => rows.filter((l) => tab === "active" || readyToPublish(l)), [rows, tab]);
  const counts = useMemo(() => {
    const all = listings.data ?? [];
    return { active: all.filter((l) => l.status === "active").length, draft: all.filter((l) => l.status === "draft").length };
  }, [listings.data]);
  const allSelected = selectable.length > 0 && selectable.every((l) => selected.has(l.id));

  const switchTab = (next: Tab) => {
    setTab(next);
    setSelected(new Set());
  };
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_BATCH) next.add(id);
      else toast.error(`You can change up to ${MAX_BATCH} listings at a time.`);
      return next;
    });
  const toggleAll = () =>
    setSelected(allSelected ? new Set() : new Set(selectable.slice(0, MAX_BATCH).map((l) => l.id)));

  const apply = async () => {
    if (!selected.size || working) return;
    const action: BulkListingAction = tab === "active" ? "deactivate" : "activate";
    setWorking(true);
    try {
      const res = await bulkSetListingStatus(Array.from(selected), action);
      if (res.allowed === false) {
        toast.error("This tool is part of YAJ Pro. Nothing was changed.");
        await queryClient.invalidateQueries({ queryKey: ["pro-tools-access"] });
        return;
      }
      const n = res.updated ?? 0;
      toast.success(
        action === "deactivate"
          ? `${n} ${n === 1 ? "listing" : "listings"} moved to drafts`
          : `${n} ${n === 1 ? "listing" : "listings"} published`,
      );
      setSelected(new Set());
    } catch (err) {
      toast.error(proToolsErrorMessage(err));
    } finally {
      setWorking(false);
      await listings.refetch();
    }
  };

  return (
    <div className="min-h-screen bg-background pb-40 text-foreground">
      <header className="sticky top-0 z-20 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-2">
          <button type="button" onClick={() => navigate("/pro")} aria-label="Back" className="flex h-9 w-9 items-center justify-center rounded-full bg-muted">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-black tracking-tight">Bulk listing manager</h1>
            <p className="text-[11px] font-medium text-muted-foreground">Publish or hide many of your listings at once</p>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-3xl space-y-4 px-3 pt-3">
        {(access.isPending || (allowed && listings.isPending)) && (
          <div className="flex justify-center py-16" role="status" aria-label="Loading listings">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        )}

        {(access.isError || listings.isError) && (
          <div className="rounded-2xl border border-border bg-card p-5 text-center" role="alert">
            <AlertCircle className="mx-auto h-8 w-8 text-destructive" />
            <p className="mt-2 text-sm font-bold">Your listings could not be loaded</p>
            <p className="mt-1 text-xs text-muted-foreground">Nothing was changed. Check your connection and try again.</p>
            <button
              type="button"
              onClick={() => (access.isError ? access.refetch() : listings.refetch())}
              className="mt-3 rounded-full bg-primary px-4 py-2 text-xs font-bold text-primary-foreground"
            >
              Try again
            </button>
          </div>
        )}

        {access.data && access.data.allowed === false && (
          <div className="rounded-2xl border border-border bg-card p-6 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              <Lock className="h-5 w-5 text-foreground" />
            </span>
            <p className="mt-3 text-base font-black">Bulk listing manager is part of YAJ Pro</p>
            <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">
              Pro is not on sale yet. You can still publish, edit or save each listing as a draft one at a time, exactly as before.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button type="button" onClick={() => navigate("/marketplace/account")} className="rounded-full bg-muted px-4 py-2 text-xs font-bold">
                My listings
              </button>
              <button type="button" onClick={() => navigate("/settings/membership")} className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-bold text-primary-foreground">
                <Crown className="h-3.5 w-3.5" /> View membership plans
              </button>
            </div>
          </div>
        )}

        {allowed && listings.data && (
          <>
            {access.data?.allowed && access.data.access === "admin_preview" && (
              <p className="rounded-xl border border-border bg-muted/50 p-3 text-xs text-muted-foreground" role="status">
                Admin preview. This works on your own listings only, so the tool can be reviewed before Pro goes on sale.
              </p>
            )}

            <div className="flex gap-1 rounded-xl bg-muted p-1" role="tablist" aria-label="Listing status">
              {(["active", "draft"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => switchTab(t)}
                  className={`flex-1 rounded-lg px-3 py-2 text-xs font-bold ${tab === t ? "bg-background shadow-sm" : "text-muted-foreground"}`}
                >
                  {t === "active" ? "Published" : "Drafts"} <span translate="no">({counts[t]})</span>
                </button>
              ))}
            </div>

            {rows.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border p-8 text-center">
                <Package className="mx-auto h-8 w-8 text-muted-foreground" />
                <p className="mt-2 text-sm font-bold">{tab === "active" ? "No published listings" : "No drafts"}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {tab === "active" ? "Listings buyers can see show up here." : "Listings you hid or have not published yet show up here."}
                </p>
              </div>
            ) : (
              <>
                <label className="flex items-center gap-2 px-1 text-xs font-bold">
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={allSelected} onChange={toggleAll} disabled={selectable.length === 0} />
                  Select all
                </label>
                <ul className="space-y-2">
                  {rows.map((l) => {
                    const canPick = tab === "active" || readyToPublish(l);
                    return (
                      <li key={l.id}>
                        <label className={`flex items-center gap-3 rounded-2xl border border-border bg-card p-2.5 ${canPick ? "cursor-pointer" : "opacity-70"}`}>
                          <input
                            type="checkbox"
                            className="h-4 w-4 shrink-0 accent-primary"
                            checked={selected.has(l.id)}
                            disabled={!canPick}
                            onChange={() => toggle(l.id)}
                            aria-label={`Select ${l.title || "untitled listing"}`}
                          />
                          <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted">
                            {l.cover_url ? <img src={l.cover_url} alt="" className="h-full w-full object-cover" loading="lazy" /> : <Package className="h-5 w-5 text-muted-foreground" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-bold" translate="no">{l.title || "Untitled"}</span>
                            <span className="block text-[11px] text-muted-foreground">
                              <span translate="no">{formatPrice(l.price, l.listing_type)}</span>
                              {!canPick && <span className="ml-2 font-bold text-destructive">Add a title and stock before publishing</span>}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </>
        )}
      </div>

      {allowed && selected.size > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 px-3">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 rounded-2xl border border-border bg-background p-3 shadow-lg">
            <p className="text-xs font-bold"><span translate="no">{selected.size}</span> selected</p>
            <button
              type="button"
              onClick={apply}
              disabled={working}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-bold text-primary-foreground disabled:opacity-60"
            >
              {working ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : tab === "active" ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {tab === "active" ? "Move to drafts" : "Publish"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
