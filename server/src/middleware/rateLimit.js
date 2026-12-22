/**
 * Tiny in-memory fixed-window limiter. Fine for a single instance;
 * swap the Map for Redis (INCR + EXPIRE) when you scale out.
 */
export function rateLimit({ windowMs = 60_000, max, key, message = 'Too many requests. Please wait a moment.' }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, windowMs).unref();

  return (req, res, next) => {
    const limit = typeof max === 'function' ? max(req) : max;
    if (!limit) return next();
    const k = key(req);
    const now = Date.now();
    let entry = hits.get(k);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + windowMs };
      hits.set(k, entry);
    }
    entry.count += 1;
    if (entry.count > limit) {
      res.set('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
      return res.status(429).json({ error: 'rate_limited', message });
    }
    next();
  };
}
