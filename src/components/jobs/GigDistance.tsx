import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { approximateMilesLabel, lookupGigPoint, straightLineMiles } from "@/lib/gig-distance";

type Props = {
  gigLocation?: string | null;
  viewer?: { lat: number | null; lng: number | null; sharing: boolean };
  compact?: boolean;
};

/** Approximate straight-line mileage from the viewer's saved YAJ local area. */
export default function GigDistance({ gigLocation, viewer, compact = false }: Props) {
  const [miles, setMiles] = useState<number | null>(null);
  useEffect(() => {
    setMiles(null);
    if (!gigLocation?.trim() || !viewer?.sharing || viewer.lat == null || viewer.lng == null) return;
    let alive = true;
    void lookupGigPoint(gigLocation).then((point) => {
      if (alive && point) setMiles(straightLineMiles({ lat: viewer.lat!, lng: viewer.lng! }, point));
    });
    return () => { alive = false; };
  }, [gigLocation, viewer?.sharing, viewer?.lat, viewer?.lng]);
  if (miles == null) return null;
  return (
    <span className={`inline-flex items-center gap-1 text-muted-foreground ${compact ? "text-[10px]" : "text-xs"}`}
      title="Approximate straight-line distance, not driving miles or travel time">
      <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
      {approximateMilesLabel(miles)}
    </span>
  );
}
