import 'server-only';
import { hasReliableIp } from '@/lib/api';
import { query, transaction } from '@/lib/db';

/**
 * Sliding-window rate limiter, stored in PostgreSQL so the limit holds across
 * restarts and multiple app instances.
 */

interface Window {
  hits: number[];
  blockedUntil?: number;
}

export interface RateLimitOptions {
  /** Unique bucket key, e.g. `login:<ip>`. */
  key: string;
  /** Requests allowed inside the window. */
  limit: number;
  /** Window size in milliseconds. */
  windowMs: number;
  /** How long to lock the bucket once the limit is exceeded. */
  blockMs?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Seconds the caller must wait. Only meaningful when `allowed` is false. */
  retryAfter: number;
}

/**
 * Pure decision function, shared by both backends so they cannot drift apart.
 * Returns the verdict plus the window to persist.
 */
function evaluate(
  window: Window | undefined,
  now: number,
  { limit, windowMs, blockMs }: Required<Omit<RateLimitOptions, 'key'>>,
): { result: RateLimitResult; next: Window | null } {
  const current: Window = window ?? { hits: [] };

  if (current.blockedUntil && current.blockedUntil > now) {
    return {
      result: {
        allowed: false,
        remaining: 0,
        retryAfter: Math.ceil((current.blockedUntil - now) / 1000),
      },
      // Nothing to write: the block is already recorded.
      next: null,
    };
  }

  const hits = current.hits.filter((t) => now - t < windowMs);

  if (hits.length >= limit) {
    return {
      result: { allowed: false, remaining: 0, retryAfter: Math.ceil(blockMs / 1000) },
      next: { hits, blockedUntil: now + blockMs },
    };
  }

  return {
    result: { allowed: true, remaining: limit - hits.length - 1, retryAfter: 0 },
    next: { hits: [...hits, now] },
  };
}

export async function rateLimit(options: RateLimitOptions): Promise<RateLimitResult> {
  const { key, limit, windowMs, blockMs = windowMs } = options;

  return transaction(async (client) => {
    // Ensure the row exists, then lock it so concurrent attempts are counted one by one.
    await client.query(
      `INSERT INTO rate_limits (key, state) VALUES ($1, '{"hits":[]}') ON CONFLICT (key) DO NOTHING`,
      [key],
    );
    const { rows } = await client.query<{ state: Window }>(
      'SELECT state FROM rate_limits WHERE key = $1 FOR UPDATE',
      [key],
    );
    const { result, next } = evaluate(rows[0]?.state, Date.now(), { limit, windowMs, blockMs });
    if (next) {
      await client.query('UPDATE rate_limits SET state = $2, updated_at = now() WHERE key = $1', [
        key,
        JSON.stringify(next),
      ]);
    }
    return result;
  });
}

/** Clear a bucket after a successful attempt so honest users are never locked out. */
export async function resetRateLimit(key: string): Promise<void> {
  await query('DELETE FROM rate_limits WHERE key = $1', [key]);
}

/**
 * Per-IP limiting that degrades honestly.
 *
 * When the deployment has no trusted proxy there is no believable client IP
 * (see `clientIp` in `lib/api.ts`), so this becomes a no-op rather than
 * pretending a spoofable header is an identity — or herding every caller into
 * one shared bucket that a single attacker could exhaust to lock the office
 * out. Every endpoint that uses this also carries an account- or token-keyed
 * bucket, which is the limit that actually holds.
 */
export async function rateLimitIp(
  ip: string,
  prefix: string,
  options: Omit<RateLimitOptions, 'key'>,
): Promise<RateLimitResult> {
  if (!hasReliableIp(ip)) return { allowed: true, remaining: -1, retryAfter: 0 };
  return rateLimit({ key: `${prefix}:${ip}`, ...options });
}

/** Tuned limits for the sensitive endpoints. */
export const LIMITS = {
  login: { limit: 5, windowMs: 5 * 60_000, blockMs: 10 * 60_000 },
  otpRequest: { limit: 3, windowMs: 10 * 60_000, blockMs: 10 * 60_000 },
  otpVerify: { limit: 6, windowMs: 10 * 60_000, blockMs: 10 * 60_000 },
  reveal: { limit: 10, windowMs: 5 * 60_000, blockMs: 5 * 60_000 },
  // Generous: one call per sign-in attempt is normal, and it reveals nothing
  // beyond which credential form to send. Tight enough to stop a sweep.
  prelogin: { limit: 20, windowMs: 5 * 60_000, blockMs: 5 * 60_000 },
} as const;
