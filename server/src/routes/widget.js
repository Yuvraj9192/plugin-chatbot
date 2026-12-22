import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Router } from 'express';
import { z } from 'zod';
import { widgetAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { Site } from '../models/Site.js';
import { Conversation } from '../models/Conversation.js';
import { PendingAction } from '../models/PendingAction.js';
import { isKillSwitchOn } from '../models/Setting.js';
import { handleUserMessage, resumeAfterAction } from '../agent/loop.js';
import { GeminiFailure } from '../agent/gemini.js';
import { trimHistory, clampForModel } from '../agent/history.js';
import { decrypt, signGrant } from '../services/crypto.js';
import { messagesToday, recordUsage } from '../services/usage.js';

export const widgetRouter = Router();
widgetRouter.use(widgetAuth);

const limiter = rateLimit({
  max: (req) => req.site.settings.rateLimitPerMin,
  key: (req) => `${req.site._id}:${req.subject}:${req.ip}`,
  message: 'You are sending messages too quickly. Please wait a moment.',
});

/* ------------------------------------------------------------------ helpers */

const PUBLIC_ERRORS = {
  invalid_key: 'The assistant is not available right now.',
  model_not_found: 'The assistant is not available right now.',
  bad_request: 'The assistant is not available right now.',
  gemini_error: 'The assistant ran into a problem. Please try again.',
  quota: 'The assistant is busy. Please try again in a moment.',
  overloaded: 'The assistant is busy. Please try again in a moment.',
};

/** Runs fn; converts Gemini failures into a customer-safe response and records them for the admin. */
async function guarded(req, res, fn) {
  try {
    return await fn();
  } catch (e) {
    if (!(e instanceof GeminiFailure)) throw e;
    const { code, message } = e.info;
    console.warn(`[gemini] site=${req.site._id} ${code}: ${message}`);
    await Site.updateOne({ _id: req.site._id }, { $set: { lastError: { code, message, at: new Date() } } });
    recordUsage(req.site._id, { errors: 1 });
    return res.status(code === 'quota' || code === 'overloaded' ? 503 : 502).json({
      error: code,
      message: PUBLIC_ERRORS[code] || PUBLIC_ERRORS.gemini_error,
    });
  }
}

async function persistAndReply(req, res, conv, result, { countMessage }) {
  conv.messageCount += countMessage ? 1 : 0;
  conv.tokensIn += result.stats.tokensIn;
  conv.tokensOut += result.stats.tokensOut;
  conv.lastMessageAt = new Date();
  conv.history = trimHistory(conv.history, 24);
  if (conv.transcript.length > 300) conv.transcript = conv.transcript.slice(-300);
  conv.markModified('history');
  conv.markModified('transcript');
  await conv.save();

  recordUsage(req.site._id, {
    messages: countMessage ? 1 : 0,
    tokensIn: result.stats.tokensIn,
    tokensOut: result.stats.tokensOut,
    toolCalls: result.stats.toolCalls,
  });
  Site.updateOne({ _id: req.site._id }, { $set: { lastActiveAt: new Date() } }).catch(() => {});

  res.json({
    conversationId: conv.conversationId,
    type: result.type,
    text: result.text,
    cards: result.cards || [],
    action: result.action,
  });
}

/** Atomic state change so double clicks / replays can't run an action twice. */
async function transition(req, id, from, to) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'not_found', 'Not found.');
  const action = await PendingAction.findOneAndUpdate(
    { _id: id, siteId: req.site._id, subject: req.subject, status: { $in: from }, expiresAt: { $gt: new Date() } },
    { $set: { status: to } },
    { new: true }
  );
  if (!action) throw new HttpError(409, 'action_unavailable', 'This request expired or was already handled. Ask me again.');
  return action;
}

async function resume(req, res, action, payload, note) {
  const conv = await Conversation.findOne({ siteId: req.site._id, conversationId: action.conversationId });
  if (!conv) throw new HttpError(404, 'not_found', 'Conversation not found.');
  conv.transcript.push({ role: 'system', text: note, at: new Date() });
  return guarded(req, res, async () => {
    const result = await resumeAfterAction({ site: req.site, conv, uid: req.uid, userName: req.userName, action, payload });
    await persistAndReply(req, res, conv, result, { countMessage: false });
  });
}

/* ------------------------------------------------------------------ routes */

widgetRouter.get('/config', async (req, res) => {
  const s = req.site.settings;
  res.json({
    botName: s.botName,
    welcomeMessage: s.welcomeMessage,
    themeColor: s.themeColor,
    position: s.position,
    maxMessageChars: s.maxMessageChars,
    paused: await isKillSwitchOn(),
  });
});

export const chatSchema = z.object({
  conversationId: z.string().max(64).nullish(), // null on the very first message
  message: z.string().trim().min(1, 'Type a message first.'),
});

widgetRouter.post('/chat', limiter, async (req, res) => {
  const { site } = req;
  const body = chatSchema.parse(req.body);

  if (body.message.length > site.settings.maxMessageChars) {
    throw new HttpError(400, 'message_too_long', `Please keep messages under ${site.settings.maxMessageChars} characters.`);
  }
  if (await isKillSwitchOn()) throw new HttpError(503, 'paused', 'The assistant is temporarily unavailable.');
  const cap = site.settings.dailyMessageCap;
  if (cap > 0 && (await messagesToday(site._id)) >= cap) {
    throw new HttpError(429, 'daily_cap', 'The assistant has reached its daily limit. Please try again tomorrow.');
  }

  let conv = body.conversationId ? await Conversation.findOne({ siteId: site._id, conversationId: body.conversationId }) : null;
  // Unknown id, or the visitor logged in/out since it started: begin a fresh conversation.
  if (!conv || conv.subject !== req.subject) {
    conv = new Conversation({ siteId: site._id, conversationId: crypto.randomUUID(), subject: req.subject });
  }

  // Anything still waiting on the customer is abandoned once they type something new.
  await PendingAction.updateMany(
    { siteId: site._id, conversationId: conv.conversationId, status: { $in: ['pending', 'confirmed', 'awaiting_result'] } },
    { $set: { status: 'cancelled' } }
  );

  await guarded(req, res, async () => {
    const result = await handleUserMessage({ site, conv, uid: req.uid, userName: req.userName, text: body.message });
    await persistAndReply(req, res, conv, result, { countMessage: true });
  });
});

widgetRouter.post('/actions/:id/confirm', async (req, res) => {
  const action = await transition(req, req.params.id, ['pending'], 'confirmed');
  const grant = signGrant(decrypt(req.site.pluginSecretEnc), {
    sid: String(req.site._id),
    aid: String(action._id),
    uid: req.uid,
    tool: action.tool,
    args: action.args,
    exp: Math.floor(Date.now() / 1000) + 120,
  });
  res.json({ grant, tool: action.tool });
});

widgetRouter.post('/actions/:id/cancel', async (req, res) => {
  const action = await transition(req, req.params.id, ['pending'], 'cancelled');
  await resume(req, res, action, { result: { cancelled: true, reason: 'The customer declined.' } }, 'Customer declined the cart change.');
});

const resultSchema = z.object({ ok: z.boolean(), result: z.any().optional() });

widgetRouter.post('/actions/:id/result', async (req, res) => {
  const body = resultSchema.parse(req.body);
  const action = await transition(req, req.params.id, ['confirmed', 'awaiting_result'], 'done');
  const payload = body.ok
    ? { result: clampForModel(body.result ?? {}) }
    : { error: String(body.result?.message || 'The cart action failed.').slice(0, 200) };
  await resume(req, res, action, payload, `${action.tool} ${body.ok ? 'succeeded' : 'failed'} in the browser.`);
});
