import { matchesServiceCredential } from '../_shared/internalAuth.ts';

// Managed scheduling may use a canonical service JWT while runtime uses a proxy
// credential. Prove the alternate credential with the service-only Auth API.
export async function authorizeEmailWorker(
  header: string | null,
  runtimeKey: string,
  verifyService: (token: string) => Promise<boolean>,
): Promise<boolean> {
  if (matchesServiceCredential(header, runtimeKey)) return true;
  if (!header?.startsWith('Bearer ')) return false;
  const token = header.slice(7).trim();
  if (!token) return false;
  try { return await verifyService(token); } catch { return false; }
}