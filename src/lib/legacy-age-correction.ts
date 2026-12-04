export const LEGACY_AGE_CORRECTION_CUTOFF = "2026-10-22T00:00:00Z";

type LegacyAccount = {
  created_at?: string | null;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
};

/** Client navigation only; the database independently enforces every rule. */
export function isVerifiedLegacyAgeCorrectionAccount(account: LegacyAccount | null | undefined): boolean {
  if (!account?.created_at || !(account.email_confirmed_at || account.confirmed_at)) return false;
  const createdAt = new Date(account.created_at).getTime();
  return Number.isFinite(createdAt) && createdAt < Date.parse(LEGACY_AGE_CORRECTION_CUTOFF);
}
