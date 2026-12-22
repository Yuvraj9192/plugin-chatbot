import crypto from 'node:crypto';
import { config } from '../config.js';

/** AES-256-GCM, format  v1:<iv>:<tag>:<ciphertext>  (all base64). */
export function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', config.masterKey, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}

export function decrypt(payload) {
  const [v, iv, tag, data] = String(payload || '').split(':');
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('Malformed ciphertext');
  const d = crypto.createDecipheriv('aes-256-gcm', config.masterKey, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}

export const randomSecret = () => crypto.randomBytes(32).toString('hex');
export const sha256Hex = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const hmacHex = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');

export function safeEqual(a, b) {
  const A = Buffer.from(String(a));
  const B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

/**
 * Backend -> WordPress request signature.
 * base = ts \n nonce \n METHOD \n route \n sha256(body)   (mirrored in AISA_Crypto::request_signature)
 */
export function signPluginRequest(secret, { method, route, body, ts, nonce }) {
  return hmacHex(secret, [ts, nonce, method.toUpperCase(), route, sha256Hex(body)].join('\n'));
}

/** Short-lived, single-use authorisation for a cart change (verified by the plugin). */
export function signGrant(secret, payload) {
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(p).digest('base64url');
  return `${p}.${sig}`;
}
