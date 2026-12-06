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

export type ExtendedUsage = {tier:MembershipTier;as_of:string;voice:{used_seconds:number;limit_seconds:number;resets_at:string};storage:{recorded_bytes:number;supabase_bytes:number;r2_recorded_bytes:number;limit_bytes:number;inventory_complete:boolean};stations:{used:number;limit:number;enforced:boolean}};
export function useExtendedMembershipUsage() {
 const {user,loading}=useAuth();
 return useQuery({
 queryKey:["membership-extended-usage",user?.id],enabled:!!user?.id&&!loading,
 queryFn:async()=>{
 const {data,error}=await (supabase as any).rpc("yaj_my_extended_usage");
 if(error)throw error;
 if(!data || !["free","plus","pro"].includes(data.tier) || ![data.voice?.used_seconds,data.voice?.limit_seconds,data.storage?.recorded_bytes,data.storage?.limit_bytes,data.stations?.used,data.stations?.limit].every(v=>typeof v==="number"&&Number.isFinite(v)&&v>=0))throw new Error("Extended usage unavailable");
 return data as ExtendedUsage;
 },gcTime:0,staleTime:0,retry:false,refetchOnWindowFocus:true,refetchInterval:30000
 });
}
