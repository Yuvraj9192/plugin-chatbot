import { UsageDaily } from '../models/UsageDaily.js';

export const today = () => new Date().toISOString().slice(0, 10);

export function recordUsage(siteId, { messages = 0, tokensIn = 0, tokensOut = 0, toolCalls = 0, errors = 0 }) {
  return UsageDaily.updateOne(
    { siteId, date: today() },
    { $inc: { messages, tokensIn, tokensOut, toolCalls, errorCount: errors } },
    { upsert: true }
  ).catch((e) => console.error('[usage]', e.message));
}

export async function messagesToday(siteId) {
  const doc = await UsageDaily.findOne({ siteId, date: today() }).lean();
  return doc?.messages || 0;
}

/** Returns one row per day for the last `days` days, oldest first, zero-filled. */
export function fillSeries(rows, days) {
  const byDate = new Map(rows.map((r) => [r.date, r]));
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    const r = byDate.get(d);
    out.push({
      date: d,
      messages: r?.messages || 0,
      tokensIn: r?.tokensIn || 0,
      tokensOut: r?.tokensOut || 0,
      toolCalls: r?.toolCalls || 0,
      errors: r?.errorCount || 0,
    });
  }
  return out;
}
