import { adminClient, type SupabaseEnv } from './http';
import { keyedGuestHash } from './guestInviteCredentials';

type RateEnv = SupabaseEnv & { SELLER_CLAIM_SECRET?: string; GUEST_INVITE_SECRET?: string };
export type RateDecision = 'allowed' | 'limited' | 'unavailable';
export const requestIp = (request: Request) => request.headers.get('CF-Connecting-IP') || 'unknown';

// Persist only keyed, namespaced hashes; the rate bucket expires in the
// existing database routine. Never trust caller-supplied forwarding headers.
export async function requestRateLimit(env: RateEnv, limits: ReadonlyArray<readonly [string, number]>, windowSeconds: number): Promise<RateDecision> {
  const secret = env.SELLER_CLAIM_SECRET ?? env.GUEST_INVITE_SECRET;
  if (!secret || secret.length < 32 || !env.SUPABASE_SERVICE_ROLE_KEY) return 'unavailable';
  try {
    const db = adminClient(env);
    for (const [identity, limit] of limits) {
      const { data, error } = await db.rpc('gridone_guest_rate_limit', {
        p_key: await keyedGuestHash(secret, identity),
        p_limit: limit,
        p_window_seconds: windowSeconds,
      });
      if (error || typeof data !== 'boolean') return 'unavailable';
      if (!data) return 'limited';
    }
    return 'allowed';
  } catch {
    return 'unavailable';
  }
}
