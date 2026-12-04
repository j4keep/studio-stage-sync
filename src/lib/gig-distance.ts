import { geocodeAddress } from "@/lib/marketplace-delivery";

/** Approximate straight-line distance in miles, not a driving route or ETA. */
export function straightLineMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 3958.7613 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

type Point = { lat: number; lng: number };
const cache = new Map<string, Promise<Point | null>>();

/**
 * Reuse YAJ Marketplace's secured geocoder. Cache per session, including
 * failed lookups, to avoid paying for repeat geocoding of the same gig.
 */
export function lookupGigPoint(location: string): Promise<Point | null> {
  const key = location.trim().toLowerCase();
  if (!key) return Promise.resolve(null);
  const existing = cache.get(key);
  if (existing) return existing;
  const promise = geocodeAddress(location)
    .then((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng)
      ? { lat: point.lat, lng: point.lng } : null)
    .catch(() => null);
  cache.set(key, promise);
  return promise;
}

export function approximateMilesLabel(miles: number): string {
  if (miles < 1) return "Under 1 mile away (approx.)";
  return `About ${Math.round(miles)} miles away`;
}
