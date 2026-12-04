export const GENRES = [
  "Beats",
  "Country",
  "R&B & Soul",
  "Gospel",
  "Future Pop",
  "Hip Hop/Rap",
  "Rock",
  "Jazz",
  "Electronic",
  "Classical",
  "Haitian",
  "Afrobeat",
  "Latin Music",
  "Reggae",
  "All Music",
] as const;

export const BEAT_SUB_GENRES = [
  "Country",
  "R&B & Soul",
  "Rock",
  "Jazz",
  "Electronic",
  "Classical",
  "Future Pop",
  "Hip Hop/Rap",
  "Gospel",
  "Haitian",
  "Afrobeat",
  "Latin Music",
  "Reggae",
  "All Music",
] as const;

export type Genre = (typeof GENRES)[number];
