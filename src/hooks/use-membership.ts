import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { resolveVerifiedTier, type VerifiedSubscription } from "@/lib/membership-contract";

/** Account-scoped read only. Never infer paid access from local storage. */
export function useMembership() {
  const { user, loading } = useAuth();
  const id = user?.id;
  const query = useQuery({
    queryKey: ["verified-membership", id],
    enabled: !!id && !loading,
    queryFn: async () => {
      if (!id) throw new Error("Sign in required");
      const { data, error } = await supabase.from("user_subscriptions" as any)
        .select("plan_type,status,payment_status,start_date,end_date").eq("user_id", id);
      if (error) throw error;
      return (data ?? []) as unknown as VerifiedSubscription[];
    },
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const verified = !!id && !loading && query.isSuccess && !query.isError;
  return {
    tier: verified ? resolveVerifiedTier(query.data ?? []) : "free" as const,
    verified,
    loading: loading || (!!id && query.isPending),
    error: query.isError,
    refresh: query.refetch,
  };
}
