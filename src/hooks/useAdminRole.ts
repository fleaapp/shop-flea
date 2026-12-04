import { queryOptions, useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/context/AuthContext';

export function adminRoleQueryOptions(userId: string | undefined, hasSession: boolean) {
  return queryOptions({
    // Tokens rotate without changing identity. Keep the verified result while
    // React Query revalidates in the background, never across different users.
    queryKey: ['admin-role', userId],
    enabled: Boolean(userId && hasSession),
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke('admin-check-role', { body: {} });
      // The role endpoint deliberately denies authenticated non-admins.
      // This is a completed role check, not a transient request failure.
      if (error && 'context' in error && error.context instanceof Response && error.context.status === 403) {
        return false;
      }
      if (error) throw error;
      return data?.isAdmin === true;
    },
  });
}

export function useAdminRole() {
  const { user, session, loading: authLoading } = useAuth();
  const { data, isLoading } = useQuery(adminRoleQueryOptions(user?.id, Boolean(session)));
  return { isAdmin: Boolean(user && data === true), loading: authLoading || Boolean(user && isLoading) };
}
