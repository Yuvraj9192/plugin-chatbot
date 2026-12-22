import crypto from 'node:crypto';
import { decrypt, signPluginRequest } from './crypto.js';

export class PluginError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/**
 * Signed server-to-server call to the WordPress plugin.
 * `site` must have pluginSecretEnc selected.
 * We use ?rest_route= so it works with any permalink setting.
 */
export async function callPlugin(site, route, payload = {}, { timeoutMs = 12_000 } = {}) {
  const secret = decrypt(site.pluginSecretEnc);
  const body = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomBytes(12).toString('hex');
  const signature = signPluginRequest(secret, { method: 'POST', route, body, ts, nonce });
  const url = `${site.url}/?rest_route=${encodeURIComponent(route)}`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      body,
      signal: ctrl.signal,
      redirect: 'manual', // a redirect would turn the POST into a GET and break the signature
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'AISA-Backend/1.0',
        'X-AISA-Site': String(site._id),
        'X-AISA-Timestamp': ts,
        'X-AISA-Nonce': nonce,
        'X-AISA-Signature': signature,
      },
    });
  } catch (e) {
    const timedOut = e?.name === 'AbortError';
    throw new PluginError(
      timedOut ? 'timeout' : 'unreachable',
      timedOut ? 'The store took too long to respond.' : 'The store could not be reached.'
    );
  } finally {
    clearTimeout(timer);
  }

  if (res.status >= 300 && res.status < 400) {
    throw new PluginError('redirect', `The store redirects to ${res.headers.get('location') || 'another URL'}. Update the site URL to the final address.`, res.status);
  }

  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new PluginError('bad_response', 'The store returned a non-JSON response (a firewall, cache or security plugin may be blocking the REST API).', res.status);
  }
  if (!res.ok) {
    throw new PluginError(json.code || `http_${res.status}`, json.message || `The store returned HTTP ${res.status}.`, res.status);
  }
  return json;
}
