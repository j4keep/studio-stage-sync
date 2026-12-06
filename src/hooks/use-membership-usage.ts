import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { MembershipTier } from "@/lib/membership-contract";
export type UsageSnapshot = { tier: MembershipTier; as_of: string; requests: { feature: string; limit: number; used: number; remaining: number; resets_at: string }[] };
export function useMembershipUsage() {
  const { user, loading } = useAuth();
  return useQuery({
    queryKey: ["membership-usage", user?.id],
    enabled: !!user?.id && !loading,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("yaj_my_membership_usage");
      if (error) throw error;
      if (!data || !["free","plus","pro"].includes(data.tier) || !Array.isArray(data.requests)) throw new Error("Usage unavailable");
      return data as UsageSnapshot;
    },
    gcTime: 0, staleTime: 0, retry: false, refetchOnWindowFocus: true, refetchInterval: 30000,
  });
}
