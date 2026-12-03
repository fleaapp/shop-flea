import { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { useAdminRole } from '@/hooks/useAdminRole';
import PageSkeleton from '@/components/PageSkeleton';
export default function AdminHome({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { isAdmin,loading } = useAdminRole();
  if (user && loading) return <PageSkeleton />;
  let shop = false;
  try { shop = sessionStorage.getItem(`flea-admin-mode-${user?.id}`) === 'shop'; } catch { /* default admin */ }
  if (isAdmin && !shop) return <Navigate to="/admin" replace />;
  return <>{children}</>;
}
