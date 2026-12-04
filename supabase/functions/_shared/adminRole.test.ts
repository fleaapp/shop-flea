import { afterEach, expect, mock, test } from 'bun:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';

const invoke = mock(async (): Promise<{ data: { isAdmin: boolean } | null; error: Error | null }> => ({
  data: { isAdmin: false }, error: null,
}));
mock.module('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke } } }));
mock.module('@/context/AuthContext', () => ({ useAuth: () => ({}) }));
const { adminRoleQueryOptions } = await import('../../../src/hooks/useAdminRole');

afterEach(() => invoke.mockReset());

test('a 403 non-admin role result completes once without retrying', async () => {
  invoke.mockResolvedValue({ data: null, error: Object.assign(new Error('Forbidden'), { context: new Response(null, { status: 403 }) }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
  expect(await client.fetchQuery(adminRoleQueryOptions('shopper', true))).toBe(false);
  expect(invoke).toHaveBeenCalledTimes(1);
  client.clear();
});

test('same-user session refresh preserves the verified role during revalidation', async () => {
  const client = new QueryClient();
  invoke.mockResolvedValue({ data: { isAdmin: true }, error: null });
  await client.fetchQuery(adminRoleQueryOptions('admin', true));
  let finish: (() => void) | undefined;
  invoke.mockImplementation(() => new Promise(resolve => { finish = () => resolve({ data: { isAdmin: true }, error: null }); }));
  const observer = new QueryObserver(client, adminRoleQueryOptions('admin', true));
  const unsubscribe = observer.subscribe(() => {});
  observer.setOptions(adminRoleQueryOptions('admin', true));
  const refresh = observer.refetch();
  expect(observer.getCurrentResult().isFetching).toBe(true);
  expect(observer.getCurrentResult().isLoading).toBe(false);
  expect(observer.getCurrentResult().data).toBe(true);
  finish?.();
  await refresh;
  unsubscribe();
  client.clear();
});

test('switching users never inherits a cached admin role', async () => {
  const client = new QueryClient();
  invoke.mockResolvedValue({ data: { isAdmin: true }, error: null });
  await client.fetchQuery(adminRoleQueryOptions('admin', true));
  const observer = new QueryObserver(client, adminRoleQueryOptions('shopper', true));
  expect(observer.getCurrentResult().data).toBeUndefined();
  expect(observer.getCurrentResult().isLoading).toBe(false);
  client.clear();
});