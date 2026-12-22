import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { adminAuth, signAdminToken } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { Admin } from '../models/Admin.js';
import { AuditLog, audit } from '../models/AuditLog.js';
import { Site, withSecrets } from '../models/Site.js';
import { Conversation } from '../models/Conversation.js';
import { PendingAction } from '../models/PendingAction.js';
import { UsageDaily } from '../models/UsageDaily.js';
import { isKillSwitchOn, setKillSwitch } from '../models/Setting.js';
import { config } from '../config.js';
import { decrypt, encrypt, randomSecret } from '../services/crypto.js';
import { callPlugin } from '../services/pluginClient.js';
import { streamPluginZip } from '../services/pluginBuilder.js';
import { normalizeSiteUrl } from '../services/urls.js';
import { fillSeries } from '../services/usage.js';
import { FRIENDLY, GeminiFailure, verifyGeminiKey } from '../agent/gemini.js';

export const adminRouter = Router();

/* ------------------------------------------------------------------ auth */

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const loginLimiter = rateLimit({ max: 8, key: (req) => req.ip, message: 'Too many sign-in attempts. Try again in a minute.' });

adminRouter.post('/auth/login', loginLimiter, async (req, res) => {
  const { email, password } = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
  const admin = await Admin.findOne({ email: email.toLowerCase() });
  const ok = await bcrypt.compare(password, admin?.passwordHash || DUMMY_HASH);
  if (!admin || !ok) throw new HttpError(401, 'invalid_credentials', 'Email or password is incorrect.');
  res.json({ token: signAdminToken(admin), admin: { email: admin.email, name: admin.name } });
});

adminRouter.use(adminAuth);

adminRouter.get('/auth/me', (req, res) => res.json({ admin: req.admin }));

adminRouter.post('/auth/change-password', async (req, res) => {
  const { current, next } = z.object({ current: z.string().min(1), next: z.string().min(10, 'Use at least 10 characters.') }).parse(req.body);
  const admin = await Admin.findById(req.admin.id);
  if (!(await bcrypt.compare(current, admin.passwordHash))) throw new HttpError(400, 'wrong_password', 'Current password is incorrect.');
  admin.passwordHash = await bcrypt.hash(next, 12);
  await admin.save();
  await audit(req, 'password_changed');
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ helpers */

async function getSite(req, { secrets = false } = {}) {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'not_found', 'Site not found.');
  const q = Site.findById(req.params.id);
  const site = await (secrets ? withSecrets(q) : q);
  if (!site) throw new HttpError(404, 'not_found', 'Site not found.');
  return site;
}

async function verifyOrThrow(key, model) {
  try {
    await verifyGeminiKey(key, model);
  } catch (e) {
    if (e instanceof GeminiFailure) throw new HttpError(422, e.info.code, FRIENDLY[e.info.code] || FRIENDLY.gemini_error);
    throw e;
  }
}

const sinceDate = (days) => new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
const clampDays = (v) => Math.min(90, Math.max(1, Number(v) || 14));

/* ------------------------------------------------------------------ sites */

adminRouter.get('/sites', async (_req, res) => {
  const sites = await Site.find().sort({ createdAt: -1 });
  const agg = await UsageDaily.aggregate([
    { $match: { date: { $gte: sinceDate(7) } } },
    { $group: { _id: '$siteId', messages: { $sum: '$messages' }, errors: { $sum: '$errorCount' } } },
  ]);
  const byId = new Map(agg.map((a) => [String(a._id), a]));
  res.json({
    sites: sites.map((s) => ({
      ...s.toJSON(),
      usage7d: { messages: byId.get(String(s._id))?.messages || 0, errors: byId.get(String(s._id))?.errors || 0 },
    })),
  });
});

const createSchema = z.object({
  name: z.string().trim().min(2).max(80),
  url: z.string().trim().min(4),
  geminiKey: z.string().trim().min(20, 'That does not look like a Gemini API key.').max(200),
  model: z.string().trim().min(3).max(80).optional(),
});

adminRouter.post('/sites', async (req, res) => {
  const body = createSchema.parse(req.body);
  const url = normalizeSiteUrl(body.url);
  if (await Site.exists({ url })) throw new HttpError(409, 'duplicate', 'A site with this URL already exists.');
  const model = body.model || config.defaultModel;
  await verifyOrThrow(body.geminiKey, model);

  const site = await Site.create({
    name: body.name,
    url,
    model,
    geminiKeyEnc: encrypt(body.geminiKey),
    geminiKeyLast4: body.geminiKey.slice(-4),
    pluginSecretEnc: encrypt(randomSecret()),
    settings: { botName: 'Shop Assistant' },
  });
  await audit(req, 'site_created', site);
  res.status(201).json({ site });
});

adminRouter.get('/sites/:id', async (req, res) => res.json({ site: await getSite(req) }));

const patchSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  model: z.string().trim().min(3).max(80).optional(),
  status: z.enum(['active', 'suspended']).optional(),
  settings: z
    .object({
      botName: z.string().trim().min(1).max(40).optional(),
      welcomeMessage: z.string().trim().max(300).optional(),
      persona: z.string().max(1500).optional(),
      themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #0b6e5b.').optional(),
      position: z.enum(['left', 'right']).optional(),
      rateLimitPerMin: z.number().int().min(1).max(600).optional(),
      dailyMessageCap: z.number().int().min(0).max(1_000_000).optional(),
      maxMessageChars: z.number().int().min(50).max(4000).optional(),
    })
    .optional(),
});

adminRouter.patch('/sites/:id', async (req, res) => {
  const body = patchSchema.parse(req.body);
  const site = await getSite(req, { secrets: true });
  const changes = {};

  if (body.model && body.model !== site.model) {
    await verifyOrThrow(decrypt(site.geminiKeyEnc), body.model);
    changes.model = body.model;
    site.model = body.model;
  }
  if (body.name) site.name = body.name;
  if (body.status) {
    if (body.status === 'active' && !site.health?.ok) {
      throw new HttpError(400, 'not_connected', 'Check the connection first. The plugin has to respond before the assistant can go live.');
    }
    changes.status = body.status;
    site.status = body.status;
  }
  for (const [k, v] of Object.entries(body.settings || {})) {
    site.set(`settings.${k}`, v);
    changes[`settings.${k}`] = k === 'persona' ? '(updated)' : v;
  }
  await site.save();
  await audit(req, 'site_updated', site, changes);
  res.json({ site });
});

adminRouter.delete('/sites/:id', async (req, res) => {
  const site = await getSite(req);
  await Promise.all([
    Conversation.deleteMany({ siteId: site._id }),
    PendingAction.deleteMany({ siteId: site._id }),
    UsageDaily.deleteMany({ siteId: site._id }),
    site.deleteOne(),
  ]);
  await audit(req, 'site_deleted', site);
  res.json({ ok: true });
});

adminRouter.post('/sites/:id/health', async (req, res) => {
  const site = await getSite(req, { secrets: true });
  try {
    const h = await callPlugin(site, '/aisa/v1/health', {}, { timeoutMs: 10_000 });
    site.health = {
      ok: true,
      checkedAt: new Date(),
      wpVersion: h.wp_version,
      wcVersion: h.wc_version,
      pluginVersion: h.plugin_version,
      currency: h.currency,
      storeName: h.store_name,
    };
    if (site.status === 'pending') site.status = 'active';
  } catch (e) {
    site.health = { ...(site.health?.toObject?.() || {}), ok: false, checkedAt: new Date(), error: e.message };
  }
  await site.save();
  await audit(req, 'health_checked', site, { ok: site.health.ok });
  res.json({ ok: site.health.ok, site });
});

adminRouter.post('/sites/:id/gemini-key', async (req, res) => {
  const { geminiKey } = z.object({ geminiKey: z.string().trim().min(20).max(200) }).parse(req.body);
  const site = await getSite(req, { secrets: true });
  await verifyOrThrow(geminiKey, site.model);
  site.geminiKeyEnc = encrypt(geminiKey);
  site.geminiKeyLast4 = geminiKey.slice(-4);
  site.lastError = undefined;
  await site.save();
  await audit(req, 'gemini_key_rotated', site);
  res.json({ site });
});

adminRouter.post('/sites/:id/rotate-secret', async (req, res) => {
  const site = await getSite(req, { secrets: true });
  site.pluginSecretEnc = encrypt(randomSecret());
  site.status = 'pending';
  site.health = { ok: false, checkedAt: new Date(), error: 'Secret rotated. Install the new plugin build, then check the connection.' };
  await site.save();
  await audit(req, 'plugin_secret_rotated', site);
  res.json({ site });
});

adminRouter.get('/sites/:id/plugin', async (req, res) => {
  const site = await getSite(req, { secrets: true });
  await audit(req, 'plugin_downloaded', site);
  await streamPluginZip(res, { siteId: String(site._id), secret: decrypt(site.pluginSecretEnc) });
});

/* ------------------------------------------------------------------ usage + conversations */

adminRouter.get('/sites/:id/usage', async (req, res) => {
  const site = await getSite(req);
  const days = clampDays(req.query.days);
  const rows = await UsageDaily.find({ siteId: site._id, date: { $gte: sinceDate(days) } }).lean();
  res.json({ series: fillSeries(rows, days) });
});

adminRouter.get('/sites/:id/conversations', async (req, res) => {
  const site = await getSite(req);
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = 20;
  const [items, total] = await Promise.all([
    Conversation.find({ siteId: site._id })
      .select({ history: 0, transcript: { $slice: 3 } })
      .sort({ lastMessageAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Conversation.countDocuments({ siteId: site._id }),
  ]);
  res.json({
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    conversations: items.map((c) => ({
      id: c.conversationId,
      subject: c.subject,
      messageCount: c.messageCount,
      tokens: (c.tokensIn || 0) + (c.tokensOut || 0),
      lastMessageAt: c.lastMessageAt,
      preview: (c.transcript || []).find((t) => t.role === 'user')?.text?.slice(0, 140) || '',
    })),
  });
});

adminRouter.get('/sites/:id/conversations/:cid', async (req, res) => {
  const site = await getSite(req);
  const conv = await Conversation.findOne({ siteId: site._id, conversationId: req.params.cid }).select('-history').lean();
  if (!conv) throw new HttpError(404, 'not_found', 'Conversation not found.');
  res.json({ conversation: { id: conv.conversationId, subject: conv.subject, transcript: conv.transcript, messageCount: conv.messageCount, lastMessageAt: conv.lastMessageAt } });
});

/* ------------------------------------------------------------------ overview, settings, audit */

adminRouter.get('/analytics/overview', async (req, res) => {
  const days = clampDays(req.query.days);
  const [sites, rows] = await Promise.all([
    Site.find().lean(),
    UsageDaily.aggregate([
      { $match: { date: { $gte: sinceDate(days) } } },
      { $group: { _id: '$date', date: { $first: '$date' }, messages: { $sum: '$messages' }, tokensIn: { $sum: '$tokensIn' }, tokensOut: { $sum: '$tokensOut' }, toolCalls: { $sum: '$toolCalls' }, errorCount: { $sum: '$errorCount' } } },
    ]),
  ]);
  const series = fillSeries(rows, days);
  const sum = (k) => series.reduce((a, r) => a + r[k], 0);

  const dayAgo = Date.now() - 86400000;
  const attention = [];
  for (const s of sites) {
    const id = String(s._id);
    if (s.health && s.health.ok === false && s.status !== 'pending') attention.push({ id, name: s.name, reason: `Plugin is not responding: ${s.health.error || 'unknown error'}` });
    else if (s.lastError?.at && new Date(s.lastError.at).getTime() > dayAgo) attention.push({ id, name: s.name, reason: `Gemini error in the last 24 hours (${s.lastError.code})` });
    else if (s.status === 'pending' && Date.now() - new Date(s.createdAt).getTime() > dayAgo) attention.push({ id, name: s.name, reason: 'Added more than a day ago and still not connected' });
  }

  res.json({
    totals: {
      sites: sites.length,
      active: sites.filter((s) => s.status === 'active').length,
      pending: sites.filter((s) => s.status === 'pending').length,
      suspended: sites.filter((s) => s.status === 'suspended').length,
      messages: sum('messages'),
      tokens: sum('tokensIn') + sum('tokensOut'),
      errors: sum('errors'),
    },
    series,
    attention,
    killSwitch: await isKillSwitchOn(),
  });
});

adminRouter.get('/settings', async (_req, res) => res.json({ killSwitch: await isKillSwitchOn() }));

adminRouter.put('/settings', async (req, res) => {
  const { killSwitch } = z.object({ killSwitch: z.boolean() }).parse(req.body);
  await setKillSwitch(killSwitch);
  await audit(req, killSwitch ? 'all_sites_paused' : 'all_sites_resumed');
  res.json({ killSwitch });
});

adminRouter.get('/audit', async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
  res.json({ entries: await AuditLog.find().sort({ at: -1 }).limit(limit).lean() });
});
