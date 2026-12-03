import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/context/AuthContext';
import { onAppResume } from '@/lib/appResume';
export interface AdminActivity { id: string; kind: string; title: string; message: string; path: string; created_at: string }
interface Overview { signups24h: number; activeOrders: number; activeListings: number; activity: AdminActivity[]; pushPlatforms: string[]; unread: number }
export function useAdminOverview() {
  const { user } = useAuth();
  const client = useQueryClient();
  const query = useQuery<Overview>({ queryKey: ['admin-overview',user?.id], enabled: Boolean(user), queryFn: async () => {
    const { data,error } = await supabase.functions.invoke('admin-overview',{ body: {} });
    if (error) throw error;
    return data;
  }});
  useEffect(() => onAppResume(() => { void client.invalidateQueries({ queryKey: ['admin-overview',user?.id] }); }), [client,user?.id]);
  return query;
}
