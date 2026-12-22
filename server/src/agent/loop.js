import { geminiFor, classifyGeminiError, GeminiFailure } from './gemini.js';
import { buildSystemPrompt } from './prompts.js';
import { TOOL_DECLARATIONS, SERVER_TOOLS, CLIENT_TOOLS, GATED_TOOLS } from './tools.js';
import { trimHistory, repairDanglingCalls, functionResponse, clampForModel } from './history.js';
import { callPlugin, PluginError } from '../services/pluginClient.js';
import { decrypt } from '../services/crypto.js';
import { PendingAction } from '../models/PendingAction.js';

/** Overridable in tests. */
export const deps = {
  geminiFor,
  callPlugin,
  createPending: (doc) => PendingAction.create(doc),
};

const MAX_HOPS = 6;
const MAX_USER_TURNS = 16;
const ACTION_TTL_MS = 5 * 60 * 1000;
const SORTS = ['relevance', 'price_asc', 'price_desc', 'newest', 'popularity', 'rating'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const toInt = (v) => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? n : 0;
};
const str = (v, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v) => {
  const n = Number(v);
  return v !== null && v !== '' && Number.isFinite(n) && n >= 0 ? n : undefined;
};

/* ------------------------------------------------------------------ entry points */

export async function handleUserMessage({ site, conv, uid, userName, text }) {
  repairDanglingCalls(conv.history);
  conv.history.push({ role: 'user', parts: [{ text }] });
  conv.transcript.push({ role: 'user', text, at: new Date() });
  return runLoop({ site, conv, uid, userName });
}

/** Called after the customer confirmed/cancelled or the browser reported a result. `payload` is the functionResponse body. */
export async function resumeAfterAction({ site, conv, uid, userName, action, payload }) {
  const slots = (action.slots || []).slice();
  slots[action.pausedIndex] = functionResponse({ name: action.tool, id: action.callId }, payload);
  conv.history.push({ role: 'user', parts: slots });
  return runLoop({ site, conv, uid, userName });
}

/* ------------------------------------------------------------------ main loop */

async function runLoop({ site, conv, uid, userName }) {
  const ai = deps.geminiFor(decrypt(site.geminiKeyEnc));
  const system = buildSystemPrompt(site, { uid, userName });
  const ctx = { uid, cards: new Map() };
  const stats = { tokensIn: 0, tokensOut: 0, toolCalls: 0 };
  const cards = () => [...ctx.cards.values()].slice(0, 6);

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const response = await generate(ai, site, system, trimHistory(conv.history, MAX_USER_TURNS));
    const u = response.usageMetadata || {};
    stats.tokensIn += u.promptTokenCount || 0;
    stats.tokensOut += (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);

    const content = response.candidates?.[0]?.content;
    const parts = content?.parts || [];
    if (!parts.length) return finalText(conv, 'Sorry, I could not come up with an answer. Could you rephrase that?', cards(), stats);

    // Store the model turn verbatim (thought signatures must survive for multi-step tool use).
    conv.history.push({ role: 'model', parts });

    const calls = parts.filter((p) => p.functionCall).map((p) => p.functionCall);
    if (!calls.length) {
      const text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim();
      return finalText(conv, text || 'Sorry, I could not come up with an answer. Could you rephrase that?', cards(), stats);
    }

    const slots = new Array(calls.length).fill(null);
    let paused = null;

    for (let i = 0; i < calls.length; i++) {
      const call = calls[i];
      const name = call.name;
      const args = call.args && typeof call.args === 'object' ? call.args : {};
      stats.toolCalls += 1;
      conv.transcript.push({ role: 'tool', text: `${name} ${JSON.stringify(args).slice(0, 300)}`, at: new Date() });

      const needsBrowser = CLIENT_TOOLS.has(name) || GATED_TOOLS.has(name);
      if (needsBrowser && paused) {
        slots[i] = functionResponse(call, { error: 'Only one cart action can run at a time. Do this one after the current one is finished.' });
      } else if (SERVER_TOOLS.has(name)) {
        slots[i] = functionResponse(call, clampForModel(await runServerTool(site, name, args, ctx)));
      } else if (needsBrowser) {
        const prep = await prepareClientAction(site, name, args);
        if (prep.error) slots[i] = functionResponse(call, { error: prep.error });
        else paused = { i, call, prep };
      } else {
        slots[i] = functionResponse(call, { error: `Unknown tool "${name}".` });
      }
    }

    if (paused) {
      const action = await deps.createPending({
        siteId: site._id,
        conversationId: conv.conversationId,
        subject: conv.subject,
        mode: paused.prep.mode,
        tool: paused.call.name,
        callId: paused.call.id || undefined,
        args: paused.prep.args || {},
        slots,
        pausedIndex: paused.i,
        summary: paused.prep.summary || null,
        status: paused.prep.mode === 'confirm' ? 'pending' : 'awaiting_result',
        expiresAt: new Date(Date.now() + ACTION_TTL_MS),
      });
      if (paused.prep.mode === 'confirm') {
        conv.transcript.push({ role: 'system', text: `Asked the customer to confirm: ${paused.prep.summary.lines.join(' / ')}`, at: new Date() });
        return { type: 'confirm', cards: cards(), stats, action: { id: String(action._id), tool: action.tool, summary: paused.prep.summary } };
      }
      return { type: 'client_tool', cards: cards(), stats, action: { id: String(action._id), tool: action.tool } };
    }

    conv.history.push({ role: 'user', parts: slots });
  }

  return finalText(conv, 'That took more steps than expected. Could you try asking in a simpler way?', cards(), stats);
}

function finalText(conv, text, cards, stats) {
  conv.transcript.push({ role: 'assistant', text, cards: cards.map((c) => ({ id: c.id, name: c.name })), at: new Date() });
  return { type: 'text', text, cards, stats };
}

async function generate(ai, site, system, contents) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await ai.models.generateContent({
        model: site.model,
        contents,
        config: {
          systemInstruction: system,
          tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
          temperature: 0.4,
          maxOutputTokens: 2048,
        },
      });
    } catch (e) {
      const info = classifyGeminiError(e);
      if (attempt < 1 && (info.code === 'overloaded' || info.code === 'quota')) {
        await sleep(900);
        continue;
      }
      throw new GeminiFailure(info);
    }
  }
}

/* ------------------------------------------------------------------ server-side tools */

function toolError(e) {
  if (e instanceof PluginError) {
    console.warn(`[tool] plugin ${e.code}: ${e.message}`);
    return e.message;
  }
  console.error('[tool]', e);
  return 'The store could not be reached right now.';
}

function sanitizeSearchArgs(a) {
  const attributes = Array.isArray(a.attributes)
    ? a.attributes.map((x) => ({ name: str(x?.name, 40), value: str(x?.value, 60) })).filter((x) => x.name && x.value).slice(0, 6)
    : [];
  return {
    keywords: str(a.keywords),
    category: str(a.category, 60),
    min_price: num(a.min_price),
    max_price: num(a.max_price),
    attributes,
    in_stock: a.in_stock !== false,
    sort: SORTS.includes(a.sort) ? a.sort : 'relevance',
    limit: Math.min(8, Math.max(1, toInt(a.limit) || 5)),
  };
}

const toCard = (p) => ({
  id: p.id,
  name: p.name,
  price: p.price,
  on_sale: Boolean(p.on_sale),
  in_stock: Boolean(p.in_stock),
  type: p.type,
  image: p.image || null,
  url: p.url,
});

const toLlmProduct = (p) => ({
  id: p.id,
  name: p.name,
  price: p.price,
  on_sale: p.on_sale,
  in_stock: p.in_stock,
  type: p.type,
  categories: p.categories,
  rating: p.rating,
  summary: p.summary,
  ...(p.variations ? { variations: p.variations } : {}),
});

async function runServerTool(site, name, args, ctx) {
  try {
    if (name === 'search_products') {
      const data = await deps.callPlugin(site, '/aisa/v1/products/search', sanitizeSearchArgs(args));
      const products = Array.isArray(data.products) ? data.products : [];
      products.forEach((p) => ctx.cards.set(p.id, toCard(p)));
      return {
        total: data.total ?? products.length,
        products: products.map(toLlmProduct),
        ...(products.length ? {} : { note: 'No products matched. Try broader keywords or fewer filters.' }),
      };
    }
    if (name === 'list_categories') {
      const data = await deps.callPlugin(site, '/aisa/v1/categories', {});
      return { categories: data.categories || [] };
    }
    if (name === 'get_orders') {
      const data = await deps.callPlugin(site, '/aisa/v1/orders', {
        user_id: ctx.uid, // from the signed token, never from the model
        order_id: str(args.order_id, 30),
        email: str(args.email, 120),
        limit: 5,
      });
      return data;
    }
  } catch (e) {
    return { error: toolError(e) };
  }
  return { error: 'Unknown tool.' };
}

/* ------------------------------------------------------------------ browser-side tools */

async function prepareClientAction(site, name, args) {
  if (name === 'get_cart') return { mode: 'client', args: {}, summary: null };

  let productId = toInt(args.product_id);
  const variationId = toInt(args.variation_id);
  if (productId <= 0) return { error: 'product_id is required. Search for the product first.' };

  let qty = Math.min(20, Math.max(1, toInt(args.quantity) || 1));
  if (name === 'remove_from_cart') qty = args.quantity ? Math.min(20, Math.max(1, toInt(args.quantity))) : 0; // 0 = whole line

  let info;
  try {
    info = await deps.callPlugin(site, '/aisa/v1/products/lookup', { product_id: productId, variation_id: Math.max(0, variationId) });
  } catch (e) {
    return { error: toolError(e) };
  }
  if (!info.found) return { error: 'That product does not exist in this store. Search again.' };

  if (name === 'add_to_cart') {
    if (info.needs_variation) {
      return { error: `This product has options. Ask the customer which one they want, then call add_to_cart with its variation_id. Options: ${JSON.stringify(info.variations || [])}` };
    }
    if (!info.purchasable) return { error: 'This product cannot be bought online.' };
    if (!info.in_stock) return { error: 'This product is out of stock.' };
    if (info.max_qty && qty > info.max_qty) return { error: `Only ${info.max_qty} left in stock.` };
  }

  const isAdd = name === 'add_to_cart';
  const lines = isAdd
    ? [`${qty} × ${info.name}`, info.price ? `${info.price} each` : null]
    : [info.name, qty ? `Remove ${qty}` : 'Remove from cart'];

  return {
    mode: 'confirm',
    args: { product_id: info.product_id, variation_id: info.variation_id || 0, quantity: qty },
    summary: {
      title: isAdd ? 'Add to your cart?' : 'Remove from your cart?',
      lines: lines.filter(Boolean),
      image: info.image || null,
    },
  };
}
