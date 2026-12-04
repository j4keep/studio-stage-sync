import { useEffect, useRef, useState } from "react";
import TranslatedText from "@/components/TranslatedText";
import { useParams, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  MapPin,
  Clock,
  MessageCircle,
  CheckCircle2,
  Pencil,
  Trash2,
  Flag,
  Ban,
  Star,
  UserCheck,
  Building2,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { timeAgo, URGENCY_OPTIONS } from "@/lib/jobs";
import { canRateGig, formatGigBudget, gigHelperId, gigStatusLabel, withdrawOpenGig } from "@/lib/gigs";
import { fetchRatingsByUserIds, type DisplayRating } from "@/lib/ratings";
import { approveGigHelper, listGigInterests, type GigInterest } from "@/lib/gig-interests";
import { blockUser } from "@/lib/blocks";
import GigProfileCard, { type GigProfileInfo } from "@/components/jobs/GigProfileCard";
import GigInterestSheet from "@/components/jobs/GigInterestSheet";
import PostGigSheet from "@/components/jobs/PostGigSheet";
import RateGigSheet from "@/components/jobs/RateGigSheet";
import ReportGigSheet from "@/components/jobs/ReportGigSheet";
import BlockConfirmDialog from "@/components/BlockConfirmDialog";
import UserRatingStars from "@/components/UserRatingStars";
import { useMyMarketplaceLocation } from "@/hooks/use-marketplace-location";
import GigDistance from "@/components/jobs/GigDistance";

type Gig = {
  id: string;
  poster_id: string;
  assigned_to?: string | null;
  worker_id?: string | null;
  title: string;
  description: string;
  category: string;
  location: string | null;
  budget_min: number | null;
  budget_max: number | null;
  urgency: string;
  preferred_date: string | null;
  preferred_time: string | null;
  created_at: string;
  status: string;
  hide_yaj_profile?: boolean;
  media?: any;
  poster_completed_at?: string | null;
  worker_completed_at?: string | null;
};

export default function GigDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const { location: localArea } = useMyMarketplaceLocation(user?.id);
  const [gig, setGig] = useState<Gig | null>(null);
  const [poster, setPoster] = useState<GigProfileInfo | null>(null);
  const [worker, setWorker] = useState<GigProfileInfo | null>(null);
  const [me, setMe] = useState<GigProfileInfo | null>(null);
  const [hideMyYajPage, setHideMyYajPage] = useState(false);
  const [myBio, setMyBio] = useState("");
  const [interestOpen, setInterestOpen] = useState(false);
  const [businessGateOpen, setBusinessGateOpen] = useState(false);
  const [checkingBusiness, setCheckingBusiness] = useState(false);
  const [interests, setInterests] = useState<GigInterest[]>([]);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [myRating, setMyRating] = useState<number | null>(null);
  const [myComment, setMyComment] = useState<string | null>(null);
  const [receivedRating, setReceivedRating] = useState<{ score: number; comment: string | null } | null>(null);
  const [ratingsByUser, setRatingsByUser] = useState<Record<string, DisplayRating>>({});
  const autoRatePromptedRef = useRef(false);


  const load = async () => {
    if (!id) return;
    const { data } = await (supabase as any).from("gig_listings").select("*").eq("id", id).maybeSingle();
    const row = data as Gig | null;
    setGig(row);
    if (!row) return;

    const helperId = gigHelperId(row);
    const ids = [row.poster_id, helperId, user?.id].filter(Boolean) as string[];
    let profiles: any[] | null = null;
    {
      const res = await supabase
        .from("profiles")
        .select("user_id, display_name, avatar_url, gig_experience_bio")
        .in("user_id", ids);
      if (res.error) {
        const fallback = await supabase
          .from("profiles")
          .select("user_id, display_name, avatar_url")
          .in("user_id", ids);
        profiles = fallback.data;
      } else {
        profiles = res.data;
      }
    }
    const map = new Map((profiles || []).map((p: any) => [p.user_id, p]));
    const posterRow = map.get(row.poster_id);
    setPoster({
      user_id: row.poster_id,
      display_name: posterRow?.display_name || "Poster",
      avatar_url: posterRow?.avatar_url || null,
      gig_experience_bio: posterRow?.gig_experience_bio || null,
    });
    setWorker(
      helperId
        ? {
            user_id: helperId,
            display_name: map.get(helperId)?.display_name || "Helper",
            avatar_url: map.get(helperId)?.avatar_url || null,
            gig_experience_bio: map.get(helperId)?.gig_experience_bio || null,
          }
        : null,
    );

    if (ids.length) setRatingsByUser(await fetchRatingsByUserIds(ids));

    if (user?.id === row.poster_id && row.status === "open") {
      try {
        const list = await listGigInterests(row.id);
        setInterests(list.filter((i) => i.status === "interested" || i.status === "approved"));
        const moreIds = list.map((i) => i.user_id);
        if (moreIds.length) {
          const moreRatings = await fetchRatingsByUserIds(moreIds);
          setRatingsByUser((prev) => ({ ...prev, ...moreRatings }));
        }
      } catch {
        setInterests([]);
      }
    } else {
      setInterests([]);
    }

    if (user) {
      const { data: gigRatings } = await supabase
        .from("user_ratings")
        .select("score, comment, rater_id, ratee_id")
        .eq("context_type", "gig")
        .eq("context_id", row.id);
      const mine = (gigRatings || []).find((r: any) => r.rater_id === user.id);
      const theirs = (gigRatings || []).find((r: any) => r.ratee_id === user.id);
      setMyRating(mine?.score ?? null);
      setMyComment(mine?.comment ?? null);
      setReceivedRating(theirs ? { score: theirs.score, comment: theirs.comment ?? null } : null);
    }

  };

  useEffect(() => {
    void load();
  }, [id, user]);

  useEffect(() => {
    if (!user) {
      setMe(null);
      return;
    }
    void (async () => {
      let data: any = null;
      const full = await supabase
        .from("profiles")
        .select("user_id, display_name, avatar_url, hide_yaj_page_on_gigs, gig_experience_bio")
        .eq("user_id", user.id)
        .maybeSingle();
      if (full.error) {
        const basic = await supabase
          .from("profiles")
          .select("user_id, display_name, avatar_url, hide_yaj_page_on_gigs")
          .eq("user_id", user.id)
          .maybeSingle();
        data = basic.data;
      } else {
        data = full.data;
      }
      if (data) {
        setMe({
          user_id: data.user_id,
          display_name: data.display_name,
          avatar_url: data.avatar_url,
          gig_experience_bio: data.gig_experience_bio || null,
        });
        setHideMyYajPage(Boolean(data.hide_yaj_page_on_gigs));
        setMyBio(data.gig_experience_bio || "");
      }
    })();
  }, [user]);

  const saveMyHidePreference = async (hide: boolean) => {
    setHideMyYajPage(hide);
    if (!user) return;
    await (supabase as any).from("profiles").update({ hide_yaj_page_on_gigs: hide }).eq("user_id", user.id);
  };

  const helperId = gig ? gigHelperId(gig) : null;
  const isPoster = Boolean(user && gig && user.id === gig.poster_id);
  const isWorker = Boolean(user && helperId && user.id === helperId);
  const isParty = isPoster || isWorker;
  const hasHelper = Boolean(helperId);
  const isOpen = gig?.status === "open";
  const canComplete =
    isParty &&
    hasHelper &&
    !["open", "completed", "closed", "cancelled"].includes(gig?.status || "");
  const otherParty = isPoster ? worker : isWorker ? poster : poster;
  const otherName = otherParty?.display_name || "User";

  const openMessageWith = (
    person: GigProfileInfo,
    hideOther?: boolean,
    opts?: { introMessage?: string; openBusinessProfile?: boolean },
  ) => {
    if (!gig) return;
    nav("/messages", {
      state: {
        startWithUserId: person.user_id,
        startWithProfile: person,
        hideOtherYajPage: hideOther,
        hideMyYajPage,
        gigId: gig.id,
        gigTitle: gig.title,
        introMessage: opts?.introMessage,
        openBusinessProfile: opts?.openBusinessProfile,
      },
    });
  };

  const onInterestReady = (bio: string) => {
    setMyBio(bio);
    setMe((prev) => (prev ? { ...prev, gig_experience_bio: bio } : prev));
    if (poster) openMessageWith(poster, Boolean(gig?.hide_yaj_profile), { introMessage: bio });
  };

  /** Helpers must have a Local Help business profile before they can take gigs. */
  const startInterest = async () => {
    if (!user || !gig) return;
    setCheckingBusiness(true);
    try {
      const { data } = await (supabase as any)
        .from("pro_profiles")
        .select("user_id,business_name")
        .eq("user_id", user.id)
        .maybeSingle();
      if (!data || !data.business_name) {
        setBusinessGateOpen(true);
        return;
      }
      setInterestOpen(true);
    } finally {
      setCheckingBusiness(false);
    }
  };

  const handleApprove = async (interest: GigInterest) => {
    if (!user || !gig) return;
    if (!window.confirm(`Accept ${interest.display_name || "this helper"} for this gig? The listing will be marked In progress and no one else can apply.`)) return;
    setApprovingId(interest.user_id);
    try {
      await approveGigHelper({ gigId: gig.id, posterId: user.id, helperId: interest.user_id });
      toast.success(`${interest.display_name || "Helper"} accepted — your gig is now In progress and locked to new applicants`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Could not approve");
    } finally {
      setApprovingId(null);
    }
  };

  const deleteMyOpenGig = async () => {
    if (!user || !gig || gig.poster_id !== user.id || gig.status !== "open" || removing) return;
    if (!window.confirm(`Delete "${gig.title}" from the Gig Board? No new helpers will be able to apply. Existing messages will remain available.`)) return;
    setRemoving(true);
    try {
      await withdrawOpenGig(gig.id, user.id);
      toast.success("Gig removed from the board");
      nav("/my-gigs", { replace: true });
    } catch (e: any) {
      toast.error(e?.message || "Couldn't delete gig");
      await load();
    } finally {
      setRemoving(false);
    }
  };

  const markComplete = async () => {
    if (!user || !gig) return;
    const patch: Record<string, unknown> = {};
    if (isPoster) patch.poster_completed_at = new Date().toISOString();
    if (isWorker) patch.worker_completed_at = new Date().toISOString();
    if (!Object.keys(patch).length) return toast.error("Only gig parties can complete");

    const { data: updated, error } = await (supabase as any)
      .from("gig_listings")
      .update(patch)
      .eq("id", gig.id)
      .select("*")
      .maybeSingle();
    if (error) return toast.error(error.message);

    // Use the freshly returned row (not stale state) so BOTH the host and the
    // helper get the review prompt immediately from this page.
    const fresh = (updated as Gig | null) || { ...gig, ...patch };
    const bothDone = canRateGig(fresh as Gig);
    if (bothDone) toast.success("Gig completed — leave your review now");
    else toast.success("Marked complete — reminding the other person to press Complete");
    await load();
    if (bothDone) {
      autoRatePromptedRef.current = true;
      setRateOpen(true);
    }
  };

  /** Both sides pressed Complete → prompt this user for their review/comment. */
  useEffect(() => {
    if (!gig || !user || autoRatePromptedRef.current) return;
    const party = user.id === gig.poster_id || user.id === gigHelperId(gig);
    if (!party) return;
    if (canRateGig(gig) && myRating == null) {
      autoRatePromptedRef.current = true;
      setRateOpen(true);
    }
  }, [gig, user, myRating]);


  const confirmBlock = async () => {
    if (!user || !otherParty) return;
    setBlockBusy(true);
    try {
      await blockUser(user.id, otherParty.user_id);
      toast.success(`${otherName} blocked on all YAJ pages`);
      setBlockOpen(false);
      nav("/jobs");
    } catch (e: any) {
      toast.error(e?.message || "Could not block");
    } finally {
      setBlockBusy(false);
    }
  };

  if (!gig) return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;

  const urgency = URGENCY_OPTIONS.find((u) => u.id === gig.urgency)?.label ?? gig.urgency;
  const budget = formatGigBudget(gig.budget_min, gig.budget_max);
  const photos: string[] = Array.isArray(gig.media)
    ? gig.media.map((m: any) => (typeof m === "string" ? m : m?.url)).filter(Boolean)
    : [];
  const posterHidesPage = Boolean(gig.hide_yaj_profile);
  const iCompleted = isPoster ? Boolean(gig.poster_completed_at) : isWorker ? Boolean(gig.worker_completed_at) : false;
  const theyCompleted = isPoster ? Boolean(gig.worker_completed_at) : isWorker ? Boolean(gig.poster_completed_at) : false;
  const ratingUnlocked = canRateGig(gig);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-background/95 px-3 py-2 backdrop-blur">
        <button type="button" onClick={() => nav(-1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-muted">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold">{gigStatusLabel(gig.status)}</span>
        <div className="flex-1" />
        {isPoster && isOpen && (
          <button
            type="button"
            disabled={removing}
            onClick={() => void deleteMyOpenGig()}
            className="flex h-9 items-center gap-1 rounded-full bg-destructive/10 px-3 text-xs font-bold text-destructive disabled:opacity-50"
            aria-label="Delete gig"
          >
            <Trash2 className="h-3.5 w-3.5" /> {removing ? "Deleting…" : "Delete"}
          </button>
        )}
        {isPoster && gig.status !== "completed" && (
          <button
            type="button"
            onClick={() => setEditOpen(true)}
            className="flex h-9 items-center gap-1 rounded-full bg-muted px-3 text-xs font-bold"
          >
            <Pencil className="h-3.5 w-3.5" /> Edit
          </button>
        )}
      </header>

      <div className="space-y-4 p-4 pb-28">
        {photos.length > 0 && (
          <div className="-mx-4 -mt-4">
            <div className="flex snap-x snap-mandatory gap-2 overflow-x-auto px-4 pt-4">
              {photos.map((url, i) => (
                <img
                  key={i}
                  src={url}
                  alt={`${gig.title} photo ${i + 1}`}
                  className={`h-64 snap-center rounded-2xl object-cover ${photos.length === 1 ? "w-full" : "w-[85%] shrink-0"}`}
                />
              ))}
            </div>
          </div>
        )}
        <h1 className="text-xl font-black tracking-tight">{gig.title}</h1>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {gig.location && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3 w-3" /> {gig.location}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3 w-3" /> {timeAgo(gig.created_at)}
          </span>
          <GigDistance gigLocation={gig.location} viewer={localArea} />
        </div>
        <div className="flex flex-wrap gap-2 text-[11px]">
          <span className="rounded-full bg-primary/10 px-2 py-1 font-semibold text-primary">{budget}</span>
          <span className="rounded-full bg-muted px-2 py-1 font-semibold">{urgency}</span>
          <span className="rounded-full bg-muted px-2 py-1 font-semibold">{gig.category}</span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <GigProfileCard
            label={isPoster ? "Your profile on this gig" : "Posted by"}
            profile={poster}
            hideYajPage={posterHidesPage}
            rating={poster ? ratingsByUser[poster.user_id] : null}
            onOpenProfile={poster && !posterHidesPage && !isPoster ? () => nav(`/artist/${poster.user_id}`) : undefined}
          />
          {worker && (
            <GigProfileCard
              label={isWorker ? "Your business profile (helper)" : "Approved helper — business profile"}
              profile={worker}
              hideYajPage={false}
              rating={ratingsByUser[worker.user_id]}
              onOpenProfile={!isWorker ? () => nav(`/local-help/pro/${worker.user_id}`) : undefined}
            />
          )}
          {user && !isPoster && !isWorker && (
            <GigProfileCard
              label="Your profile (visible to poster)"
              profile={me}
              hideYajPage={hideMyYajPage}
              rating={me ? ratingsByUser[me.user_id] : null}
              onToggleHide={saveMyHidePreference}
              toggleLabel="Hide my YAJ page — poster only sees your picture and name"
            />
          )}
        </div>

        <p className="whitespace-pre-wrap text-sm leading-relaxed"><TranslatedText text={gig.description} /></p>

        {(gig.preferred_date || gig.preferred_time) && (
          <div className="rounded-2xl bg-muted p-3 text-sm">
            <p className="mb-1 text-xs font-bold uppercase text-muted-foreground">When</p>
            {gig.preferred_date && <p>{new Date(gig.preferred_date).toLocaleDateString()}</p>}
            {gig.preferred_time && <p className="text-muted-foreground">{gig.preferred_time}</p>}
          </div>
        )}

        {isPoster && isOpen && (
          <div className="space-y-2">
            <h2 className="text-sm font-bold">Interested people</h2>
            <p className="text-xs text-muted-foreground">
              Message interested helpers, then accept one. Your gig will remain visible but shaded and unavailable to new helpers until completed.
            </p>
            {interests.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                No one has messaged yet
              </p>
            ) : (
              interests.map((interest) => (
                <div key={interest.id} className="rounded-2xl border border-border bg-card p-3">
                  <div className="flex items-start gap-3">
                    <div className="h-11 w-11 shrink-0 overflow-hidden rounded-full bg-muted">
                      {interest.avatar_url ? (
                        <img src={interest.avatar_url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-sm font-bold text-primary">
                          {(interest.display_name || "?")[0]?.toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold">{interest.display_name || "User"}</p>
                      <UserRatingStars rating={ratingsByUser[interest.user_id]} variant="compact" className="mt-0.5" />
                      {interest.experience_bio ? (
                        <p className="mt-1 text-[12px] leading-snug text-muted-foreground">{interest.experience_bio}</p>
                      ) : (
                        <p className="mt-1 text-[11px] text-muted-foreground">No experience bio yet</p>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        openMessageWith({
                          user_id: interest.user_id,
                          display_name: interest.display_name || "User",
                          avatar_url: interest.avatar_url || null,
                          gig_experience_bio: interest.experience_bio,
                        })
                      }
                      className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-border bg-muted text-xs font-bold"
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> Message
                    </button>
                    <button
                      type="button"
                      disabled={approvingId === interest.user_id}
                      onClick={() => void handleApprove(interest)}
                      className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary text-xs font-bold text-primary-foreground disabled:opacity-50"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      {approvingId === interest.user_id ? "…" : "Accept helper"}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => nav(`/local-help/pro/${interest.user_id}`)}
                    className="mt-2 flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-card text-[11px] font-bold"
                  >
                    <Building2 className="h-3.5 w-3.5" /> View business profile
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {isParty && theyCompleted && !iCompleted && (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
            <p className="font-bold text-amber-700 dark:text-amber-300">The other person marked this gig complete</p>
            <p className="mt-1 text-xs text-muted-foreground">Press Complete below so you can both leave ratings.</p>
          </div>
        )}

        {ratingUnlocked && isParty && (
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm">
            <p className="font-bold text-emerald-700 dark:text-emerald-300">Gig completed</p>
            {myRating ? (
              <>
                <p className="mt-1 text-xs text-muted-foreground">
                  You rated {otherName} {myRating}/5{myComment ? ` — "${myComment}"` : ""}.
                </p>
                <div className="mt-2 rounded-xl border border-border bg-card p-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {otherName} rated you
                  </p>
                  {receivedRating ? (
                    <>
                      <div className="mt-1 flex items-center gap-1">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star
                            key={i}
                            className={`h-3.5 w-3.5 ${i < receivedRating.score ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40"}`}
                          />
                        ))}
                        <span className="ml-1 text-xs font-bold tabular-nums">{receivedRating.score}/5</span>
                      </div>
                      {receivedRating.comment && (
                        <p className="mt-1 text-[13px] leading-snug text-foreground">{receivedRating.comment}</p>
                      )}
                    </>
                  ) : (
                    <p className="mt-1 text-xs text-muted-foreground">Waiting on their review.</p>
                  )}
                </div>
              </>
            ) : (
              <p className="mt-1 text-xs text-muted-foreground">
                Leave your review and comment to see what {otherName} said about you.
              </p>
            )}
          </div>
        )}


        <div className="space-y-2">
          {user && !isPoster && !isWorker && isOpen && (
            <button
              type="button"
              disabled={checkingBusiness}
              onClick={() => void startInterest()}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-sm font-bold text-primary-foreground"
            >
              <MessageCircle className="h-4 w-4" /> Message host
            </button>
          )}

          {isParty && otherParty && (
            <button
              type="button"
              onClick={() => openMessageWith(otherParty, undefined, { openBusinessProfile: isPoster })}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-border bg-card text-sm font-bold"
            >
              <MessageCircle className="h-4 w-4" /> Message
            </button>
          )}

          {canComplete && !iCompleted && (
            <button
              type="button"
              onClick={() => void markComplete()}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-sm font-bold text-white"
            >
              <CheckCircle2 className="h-4 w-4" /> Complete gig
            </button>
          )}

          {ratingUnlocked && isParty && otherParty && !myRating && (
            <button
              type="button"
              onClick={() => setRateOpen(true)}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 text-sm font-bold text-amber-700 dark:text-amber-300"
            >
              <Star className="h-4 w-4" /> Rate {otherName}
            </button>
          )}

          {isParty && otherParty && (
            <>
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-border bg-muted text-xs font-bold"
              >
                <Flag className="h-3.5 w-3.5" /> Report an issue to YAJ
              </button>
              <button
                type="button"
                onClick={() => setBlockOpen(true)}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-destructive/30 bg-destructive/10 text-xs font-bold text-destructive"
              >
                <Ban className="h-3.5 w-3.5" /> Block {otherName}
              </button>
            </>
          )}
        </div>
      </div>

      {businessGateOpen && (
        <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/50 md:items-center" onClick={() => setBusinessGateOpen(false)}>
          <div
            className="w-full max-w-md rounded-t-2xl border border-border bg-background p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-bold">Set up your business profile first</h3>
            </div>
            <p className="text-xs text-muted-foreground">
              Gig hosts see a business page — not your social profile — when you reach out. Create your free helper
              business profile (handyman, DJ, cleaner, photographer and more) to take gigs.
            </p>
            <button
              type="button"
              onClick={() => nav("/local-help/business", { state: { returnTo: `/gigs/${gig.id}` } })}
              className="mt-3 h-11 w-full rounded-xl bg-primary text-sm font-bold text-primary-foreground"
            >
              Create business profile
            </button>
            <button
              type="button"
              onClick={() => setBusinessGateOpen(false)}
              className="mt-2 h-10 w-full rounded-xl border border-border text-sm font-bold"
            >
              Not now
            </button>
          </div>
        </div>
      )}

      {user && (
        <GigInterestSheet
          open={interestOpen}
          onClose={() => setInterestOpen(false)}
          gigId={gig.id}
          userId={user.id}
          gigTitle={gig.title}
          initialBio={myBio}
          onReadyToMessage={onInterestReady}
        />
      )}

      <PostGigSheet open={editOpen} onClose={() => setEditOpen(false)} onCreated={() => void load()} gigToEdit={gig} />
      {user && otherParty && (
        <>
          <RateGigSheet
            open={rateOpen}
            onClose={() => setRateOpen(false)}
            gigId={gig.id}
            raterId={user.id}
            rateeId={otherParty.user_id}
            rateeName={otherName}
            onRated={() => void load()}
          />
          <ReportGigSheet
            open={reportOpen}
            onClose={() => setReportOpen(false)}
            gigId={gig.id}
            reporterId={user.id}
            reportedId={otherParty.user_id}
          />
          <BlockConfirmDialog
            open={blockOpen}
            name={otherName}
            loading={blockBusy}
            onClose={() => setBlockOpen(false)}
            onConfirm={() => void confirmBlock()}
          />
        </>
      )}
    </div>
  );
}
