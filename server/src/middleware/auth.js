import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { config } from '../config.js';
import { HttpError } from './errors.js';
import { Admin } from '../models/Admin.js';
import { Site, withSecrets } from '../models/Site.js';
import { decrypt } from '../services/crypto.js';
import { sameSite } from '../services/urls.js';

export const signAdminToken = (admin) =>
  jwt.sign({ sub: String(admin._id), email: admin.email }, config.jwtSecret, { expiresIn: '12h' });

const bearer = (req) => {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : null;
};

export async function adminAuth(req, _res, next) {
  const token = bearer(req);
  if (!token) throw new HttpError(401, 'unauthorized', 'Sign in to continue.');
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw new HttpError(401, 'unauthorized', 'Your session expired. Sign in again.');
  }
  const admin = await Admin.findById(payload.sub).lean();
  if (!admin) throw new HttpError(401, 'unauthorized', 'Account not found.');
  req.admin = { id: String(admin._id), email: admin.email, name: admin.name };
  next();
}

/**
 * Widget requests carry a JWT minted by the store's own plugin (HS256, signed with that site's secret).
 * It tells us who the visitor is (WordPress user id or guest); the browser cannot forge it.
 */
export async function widgetAuth(req, _res, next) {
  const token = bearer(req);
  if (!token) throw new HttpError(401, 'missing_token', 'Missing token.');
  const unverified = jwt.decode(token);
  const sid = unverified?.iss;
  if (!sid || !mongoose.isValidObjectId(sid)) throw new HttpError(401, 'invalid_token', 'Invalid token.');

  const site = await withSecrets(Site.findById(sid));
  if (!site) throw new HttpError(401, 'invalid_token', 'Unknown site.');

  let claims;
  try {
    claims = jwt.verify(token, decrypt(site.pluginSecretEnc), { algorithms: ['HS256'], issuer: String(site._id) });
  } catch (e) {
    throw new HttpError(401, e?.name === 'TokenExpiredError' ? 'token_expired' : 'invalid_token', 'Invalid or expired token.');
  }
  if (site.status !== 'active') throw new HttpError(403, 'site_inactive', 'The assistant is not active on this site.');

  const origin = req.headers.origin;
  if (origin) {
    if (!sameSite(origin, site.url)) throw new HttpError(403, 'origin_not_allowed', 'Origin not allowed.');
  } else if (config.isProd) {
    throw new HttpError(403, 'origin_required', 'Origin header required.');
  }

  req.site = site;
  req.uid = Number(claims.uid) > 0 ? Number(claims.uid) : 0;
  req.userName = typeof claims.nm === 'string' ? claims.nm.slice(0, 60) : '';
  req.subject = req.uid ? `u:${req.uid}` : 'guest';
  next();
}
