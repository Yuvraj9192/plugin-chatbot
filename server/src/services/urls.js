import { config } from '../config.js';
import { HttpError } from '../middleware/errors.js';

function isPrivateHost(host) {
  const h = host.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^\[?::1\]?$/.test(h)) return true;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 0 || a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

export function normalizeSiteUrl(input) {
  let u;
  try {
    u = new URL(String(input).trim());
  } catch {
    throw new HttpError(400, 'invalid_url', 'Enter a full URL such as https://shop.example.com');
  }
  if (!['http:', 'https:'].includes(u.protocol)) {
    throw new HttpError(400, 'invalid_url', 'The store URL must start with http:// or https://');
  }
  if (!config.allowPrivateUrls && isPrivateHost(u.hostname)) {
    throw new HttpError(400, 'private_url', 'Localhost and private-network URLs are not allowed.');
  }
  return (u.origin + u.pathname).replace(/\/+$/, '');
}

/** True when the browser Origin belongs to the registered store (www. and scheme are ignored). */
export function sameSite(origin, siteUrl) {
  try {
    const a = new URL(origin);
    const b = new URL(siteUrl);
    const strip = (h) => h.replace(/^www\./, '');
    return strip(a.hostname) === strip(b.hostname) && a.port === b.port;
  } catch {
    return false;
  }
}
