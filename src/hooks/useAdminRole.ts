import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/context/AuthContext';

export function useAdminRole() {
  const { user, session, loading: authLoading } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ['admin-role', user?.id, session?.access_token],
    enabled: Boolean(user && session),
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke('admin-check-role', { body: {} });
      if (error) throw error;
      return data?.isAdmin === true;
    },
  });
  return { isAdmin: Boolean(user && data === true), loading: authLoading || Boolean(user && isLoading) };
}
