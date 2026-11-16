import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowUpRight,
  BadgePercent,
  BookOpen,
  BriefcaseBusiness,
  Gamepad2,
  HeartPulse,
  Radio,
  Search,
  ShoppingBag,
  UsersRound,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { useSafetyBalance } from "@/hooks/useSafetyBalance";
import booksArt from "@/assets/explore-v6/books.svg";
import opportunitiesArt from "@/assets/explore-v5/opportunities.png";
import helpArt from "@/assets/explore-v2/local-help.png";
import marketplaceArt from "@/assets/explore-v5/marketplace.png";
import radioArt from "@/assets/explore-v2/radio.png";
import wellnessArt from "@/assets/explore-v2/wellness.png";
import gamesArt from "@/assets/explore-v4/games.png";
import circleArt from "@/assets/explore-v4/connections.png";
import dealsArt from "@/assets/explore-v2/deals.png";

type ExploreItem = {
  id: string;
  label: string;
  subtitle: string;
  route?: string;
  icon: LucideIcon;
  artwork: string;
  surface: string;
  iconSurface: string;
  iconColor: string;
  keywords?: string[];
  adultsOnly?: boolean;
};

const FEATURED_DEAL_ITEM: ExploreItem = {
  id: "deals",
  artwork: dealsArt,
  label: "Deals",
  subtitle: "Local savings & limited offers",
  route: "/deals",
  icon: BadgePercent,
  surface: "bg-amber-50 dark:bg-amber-950/30",
  iconSurface: "bg-amber-100 dark:bg-amber-900/60",
  iconColor: "text-amber-700 dark:text-amber-300",
  keywords: ["deal", "coupon", "discount", "offer", "local", "savings"],
};

const EXPLORE_ITEMS: ExploreItem[] = [
  {
    id: "books",
    artwork: booksArt,
    label: "Books",
    subtitle: "Read, discover & share stories",
    route: "/books",
    icon: BookOpen,
    surface: "bg-sky-50 dark:bg-sky-950/30",
    iconSurface: "bg-sky-100 dark:bg-sky-900/60",
    iconColor: "text-sky-700 dark:text-sky-300",
    keywords: ["book", "books", "read", "reading", "library", "kids", "ebook", "story"],
  },
  {
    id: "careers",
    artwork: opportunitiesArt,
    label: "Opportunities",
    subtitle: "Jobs, internships & new paths",
    route: "/jobs",
    icon: BriefcaseBusiness,
    surface: "bg-violet-50 dark:bg-violet-950/30",
    iconSurface: "bg-violet-100 dark:bg-violet-900/60",
    iconColor: "text-violet-700 dark:text-violet-300",
    keywords: ["career", "careers", "opportunity", "opportunities", "jobs", "internship", "work"],
  },
  {
    id: "local-help",
    artwork: helpArt,
    label: "Local Help",
    subtitle: "Find trusted people and services near you",
    route: "/local-help",
    icon: Wrench,
    surface: "bg-cyan-50 dark:bg-cyan-950/30",
    iconSurface: "bg-cyan-100 dark:bg-cyan-900/60",
    iconColor: "text-cyan-700 dark:text-cyan-300",
    keywords: ["local", "help", "services", "trusted", "people", "repair", "pro"],
  },
  {
    id: "marketplace",
    artwork: marketplaceArt,
    label: "Marketplace",
    subtitle: "Buy, sell & discover nearby",
    route: "/marketplace",
    icon: ShoppingBag,
    surface: "bg-emerald-50 dark:bg-emerald-950/30",
    iconSurface: "bg-emerald-100 dark:bg-emerald-900/60",
    iconColor: "text-emerald-700 dark:text-emerald-300",
    keywords: ["market", "marketplace", "buy", "sell", "items", "shopping"],
  },
  {
    id: "radio",
    artwork: radioArt,
    label: "Radio",
    subtitle: "Listen, vibe & discover music",
    route: "/radio",
    icon: Radio,
    surface: "bg-fuchsia-50 dark:bg-fuchsia-950/30",
    iconSurface: "bg-fuchsia-100 dark:bg-fuchsia-900/60",
    iconColor: "text-fuchsia-700 dark:text-fuchsia-300",
    keywords: ["radio", "music", "listen", "audio"],
  },
  {
    id: "wellness",
    artwork: wellnessArt,
    label: "Wellness",
    subtitle: "Move, breathe & feel better",
    route: "/wellness",
    icon: HeartPulse,
    surface: "bg-teal-50 dark:bg-teal-950/30",
    iconSurface: "bg-teal-100 dark:bg-teal-900/60",
    iconColor: "text-teal-700 dark:text-teal-300",
    keywords: ["wellness", "sleep", "move", "relax", "health"],
  },
  {
    id: "games",
    artwork: gamesArt,
    label: "Games",
    subtitle: "Play solo or together",
    route: "/games",
    icon: Gamepad2,
    surface: "bg-orange-50 dark:bg-orange-950/30",
    iconSurface: "bg-orange-100 dark:bg-orange-900/60",
    iconColor: "text-orange-700 dark:text-orange-300",
    keywords: ["game", "games", "play", "domino", "pool", "trivia", "tic tac toe", "boxing", "battleship"],
  },
  {
    id: "circle",
    artwork: circleArt,
    label: "My Circle",
    subtitle: "Your people, groups & community",
    route: "/circle",
    icon: UsersRound,
    surface: "bg-blue-50 dark:bg-blue-950/30",
    iconSurface: "bg-blue-100 dark:bg-blue-900/60",
    iconColor: "text-blue-700 dark:text-blue-300",
    keywords: ["circle", "community", "friends", "groups", "people", "network"],
  },
];
const ORDER_KEY = "yaj.explore.card-order.v12";

function loadOrder(): string[] {
  try {
    const raw = localStorage.getItem(ORDER_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed)) return EXPLORE_ITEMS.map((i) => i.id);
    const known = parsed.filter((id): id is string => EXPLORE_ITEMS.some((i) => i.id === id));
    const missing = EXPLORE_ITEMS.map((i) => i.id).filter((id) => !known.includes(id));
    return [...known, ...missing];
  } catch {
    return EXPLORE_ITEMS.map((i) => i.id);
  }
}

export default function ExplorePage() {
  const navigate = useNavigate();
  const { policy } = useSafetyBalance();
  const datingAllowed = policy?.dating_allowed !== false;
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<string[]>(loadOrder);
  const [dragId, setDragId] = useState<string | null>(null);

  const gridRef = useRef<HTMLDivElement | null>(null);
  const holdTimer = useRef<number | null>(null);
  const movedRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(ORDER_KEY, JSON.stringify(order));
    } catch {
      /* ignore */
    }
  }, [order]);

  const orderedItems = useMemo(
    () =>
      order
        .map((id) => EXPLORE_ITEMS.find((i) => i.id === id))
        .filter((i): i is ExploreItem => Boolean(i))
        .filter((i) => (i.adultsOnly ? datingAllowed : true)),
    [order, datingAllowed],
  );

  const filteredItems = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return orderedItems;
    return [FEATURED_DEAL_ITEM, ...orderedItems].filter((item) => {
      const text = [item.label, item.subtitle, ...(item.keywords ?? [])].join(" ").toLowerCase();
      return text.includes(needle);
    });
  }, [orderedItems, query]);

  const clearHold = useCallback(() => {
    if (holdTimer.current) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  }, []);

  const endDrag = useCallback(() => {
    clearHold();
    setDragId(null);
  }, [clearHold]);

  const handlePointerDown = (id: string) => (event: React.PointerEvent<HTMLButtonElement>) => {
    if (query) return;
    movedRef.current = false;
    const target = event.currentTarget;
    clearHold();
    holdTimer.current = window.setTimeout(() => {
      setDragId(id);
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
      if ("vibrate" in navigator) navigator.vibrate?.(12);
    }, 380);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragId) {
      clearHold();
      return;
    }
    movedRef.current = true;
    event.preventDefault();
    const el = document.elementFromPoint(event.clientX, event.clientY);
    const tile = el?.closest?.("[data-tile-id]") as HTMLElement | null;
    const overId = tile?.dataset.tileId;
    if (!overId || overId === dragId) return;
    setOrder((prev) => {
      const next = [...prev];
      const from = next.indexOf(dragId);
      const to = next.indexOf(overId);
      if (from < 0 || to < 0) return prev;
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  };

  const handleClick = (item: ExploreItem) => () => {
    if (dragId || movedRef.current) return;
    if (item.route) navigate(item.route);
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-background pb-20 text-foreground lg:min-h-0 lg:pb-8">
      <header className="sticky top-0 z-30 shrink-0 border-b border-border/70 bg-background/95 px-4 pb-3 pt-3 backdrop-blur-xl lg:rounded-t-3xl lg:px-6 lg:pt-5">
        <h1 className="text-[26px] font-bold tracking-[-0.025em] text-foreground">Explore</h1>
        <p className="mt-0.5 text-[13px] font-medium text-muted-foreground">
          Discover everything YAJ brings together.
        </p>

        <div className="relative mt-3">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search Explore"
            className="h-11 w-full rounded-2xl border border-border/80 bg-muted/60 pl-10 pr-10 text-[14px] font-medium text-foreground outline-none transition placeholder:text-muted-foreground focus:border-primary/40 focus:bg-background focus:ring-2 focus:ring-primary/15"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-muted text-muted-foreground active:scale-95"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-10 pt-4 lg:max-w-none lg:px-6 lg:pb-14 lg:pt-6">
        {!query && (
          <section className="mb-6">
            <button
              type="button"
              onClick={() => navigate("/deals")}
              className="group relative flex min-h-[124px] w-full overflow-hidden rounded-[24px] bg-gradient-to-br from-amber-300 via-yellow-200 to-orange-200 p-5 text-left text-slate-900 shadow-sm ring-1 ring-amber-500/20 transition hover:shadow-md active:scale-[0.99] dark:from-amber-800 dark:via-amber-700 dark:to-orange-900 dark:text-white"
              aria-label="Open Deals"
            >
              <span className="relative z-10 max-w-[58%]">
                <span className="block text-[12px] font-bold uppercase tracking-[0.14em] opacity-75">Featured</span>
                <span className="mt-1 block text-[23px] font-extrabold tracking-tight">Deals</span>
                <span className="mt-1 block text-[12px] font-medium leading-4">Savings and offers near you</span>
              </span>
              <img src={dealsArt} alt="" loading="lazy" className="pointer-events-none absolute bottom-[-25px] right-2 h-[145px] w-[48%] object-contain drop-shadow-md" />
              <span className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-white/85 text-slate-900 shadow-sm">
                <ArrowUpRight className="h-4 w-4" />
              </span>
            </button>
          </section>
        )}

        <section>
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-bold tracking-tight text-foreground">
                {query ? "Search results" : "Discover"}
              </h2>
              <p className="mt-0.5 text-[12px] font-medium text-muted-foreground">
                {query
                  ? `${filteredItems.length} ${filteredItems.length === 1 ? "result" : "results"}`
                  : "Tap a department to explore."}
              </p>
            </div>
            {!query && <p className="shrink-0 text-[11px] font-medium text-muted-foreground">Hold to reorder</p>}
          </div>

          {filteredItems.length ? (
            <div ref={gridRef} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {filteredItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-tile-id={item.id}
                    onPointerDown={handlePointerDown(item.id)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    onContextMenu={(e) => e.preventDefault()}
                    onClick={handleClick(item)}
                    className={`group relative isolate min-h-[182px] select-none overflow-hidden rounded-[22px] border border-black/5 ${item.surface} p-3.5 text-left shadow-sm transition sm:min-h-[205px] lg:min-h-[218px] lg:p-4 ${
                      dragId === item.id
                        ? "z-10 scale-[1.035] opacity-95 shadow-lg"
                        : "hover:-translate-y-0.5 hover:shadow-md active:scale-[0.985]"
                    }`}
                    aria-label={`Open ${item.label}`}
                  >
                    <span className="relative z-10 block max-w-[78%] text-[17px] font-extrabold leading-tight tracking-tight text-slate-900 dark:text-slate-50 sm:text-[19px]">
                      {item.label}
                    </span>
                    <span className="absolute right-3 top-3 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-white/75 text-slate-900 shadow-sm transition group-hover:translate-x-0.5 dark:bg-slate-900/60 dark:text-white">
                      <ArrowUpRight className="h-4 w-4" strokeWidth={2.3} />
                    </span>
                    <img
                      src={item.artwork}
                      alt=""
                      loading="lazy"
                      draggable={false}
                      className="pointer-events-none absolute bottom-[-12px] right-[-9px] z-0 h-[76%] w-[94%] object-contain object-bottom drop-shadow-md transition-transform duration-300 group-hover:scale-[1.04]"
                    />

                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-3xl border border-dashed border-border bg-muted/30 px-6 py-14 text-center">
              <p className="text-[15px] font-bold text-foreground">Nothing matched that search.</p>
              <p className="mx-auto mt-1 max-w-xs text-[13px] leading-relaxed text-muted-foreground">
                Try books, jobs, deals, Local Help, marketplace, radio, wellness, games, or My Circle.
              </p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
