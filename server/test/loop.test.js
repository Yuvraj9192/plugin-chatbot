import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET = 'test-secret';
process.env.MASTER_KEY = 'c'.repeat(64);

const { encrypt } = await import('../src/services/crypto.js');
const { deps, handleUserMessage, resumeAfterAction } = await import('../src/agent/loop.js');
const { GeminiFailure } = await import('../src/agent/gemini.js');
const { PluginError } = await import('../src/services/pluginClient.js');

const site = () => ({
  _id: 'site1', name: 'Demo', url: 'https://demo.test', model: 'gemini-test',
  geminiKeyEnc: encrypt('k'), pluginSecretEnc: encrypt('s'),
  settings: { botName: 'Aria', persona: '' }, health: { currency: 'INR', storeName: 'Demo Store' },
});
const conv = () => ({ conversationId: 'c1', subject: 'guest', history: [], transcript: [] });

const reply = (...parts) => ({ candidates: [{ content: { role: 'model', parts } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
const text = (t) => reply({ text: t });
const call = (name, args, extra = {}) => ({ functionCall: { name, args }, ...extra });

function setup({ gemini = [], plugin = {} }) {
  const requests = [];
  const pluginCalls = [];
  const pending = [];
  deps.geminiFor = () => ({ models: { generateContent: async (req) => { requests.push(structuredClone(req)); const next = gemini.shift(); if (!next) throw new Error('no more fake replies'); if (next instanceof Error) throw next; return next; } } });
  deps.callPlugin = async (_site, route, payload) => {
    pluginCalls.push({ route, payload });
    const h = plugin[route];
    if (!h) throw new PluginError('http_404', 'not stubbed');
    return typeof h === 'function' ? h(payload) : h;
  };
  deps.createPending = async (doc) => { const d = { _id: `act${pending.length + 1}`, ...doc }; pending.push(d); return d; };
  return { requests, pluginCalls, pending };
}

const jacket = { id: 5, name: 'Trail Jacket', price: '₹2,499.00', on_sale: false, in_stock: true, type: 'simple', categories: ['Jackets'], rating: 4.5, summary: 's', image: 'https://x/j.jpg', url: 'https://x/p/5' };

test('plain answer', async () => {
  const t = setup({ gemini: [text('Hello!')] });
  const c = conv();
  const r = await handleUserMessage({ site: site(), conv: c, uid: 0, userName: '', text: 'hi' });
  assert.equal(r.type, 'text');
  assert.equal(r.text, 'Hello!');
  assert.equal(c.history.length, 2);
  assert.equal(r.stats.tokensIn, 10);
  assert.match(t.requests[0].config.systemInstruction, /Aria/);
});

test('search tool call: sanitised args, cards for the UI, slim data for the model', async () => {
  const t = setup({
    gemini: [reply(call('search_products', { keywords: 'waterproof jacket', max_price: '3000', limit: 99, sort: 'nonsense', attributes: [{ name: 'color', value: 'black' }, { name: '', value: 'x' }] })), text('Try the Trail Jacket.')],
    plugin: { '/aisa/v1/products/search': { total: 1, products: [jacket] } },
  });
  const c = conv();
  const r = await handleUserMessage({ site: site(), conv: c, uid: 0, userName: '', text: 'jacket under 3000' });
  assert.equal(r.type, 'text');
  assert.deepEqual(t.pluginCalls[0].payload, { keywords: 'waterproof jacket', category: '', min_price: undefined, max_price: 3000, attributes: [{ name: 'color', value: 'black' }], in_stock: true, sort: 'relevance', limit: 8 });
  assert.equal(r.cards.length, 1);
  assert.equal(r.cards[0].image, 'https://x/j.jpg');
  const toolMsg = c.history[2].parts[0].functionResponse.response;
  assert.equal(toolMsg.products[0].image, undefined, 'image urls are not sent to the model');
  assert.deepEqual(c.history.map((h) => h.role), ['user', 'model', 'user', 'model']);
});

test('add_to_cart pauses for confirmation, then resumes with the browser result', async () => {
  const t = setup({
    gemini: [reply(call('add_to_cart', { product_id: 5, quantity: 2 })), text('Added two jackets.')],
    plugin: { '/aisa/v1/products/lookup': { found: true, product_id: 5, variation_id: 0, name: 'Trail Jacket', price: '₹2,499.00', image: 'https://x/j.jpg', in_stock: true, purchasable: true, max_qty: 0 } },
  });
  const c = conv();
  const r = await handleUserMessage({ site: site(), conv: c, uid: 3, userName: 'Priya', text: 'add 2 jackets' });
  assert.equal(r.type, 'confirm');
  assert.deepEqual(r.action.summary.lines, ['2 × Trail Jacket', '₹2,499.00 each']);
  assert.equal(t.pending.length, 1);
  assert.equal(t.pending[0].status, 'pending');
  assert.deepEqual(t.pending[0].args, { product_id: 5, variation_id: 0, quantity: 2 });
  assert.equal(c.history.at(-1).role, 'model', 'history ends on the unanswered call while waiting');

  const r2 = await resumeAfterAction({ site: site(), conv: c, uid: 3, userName: 'Priya', action: t.pending[0], payload: { result: { message: 'Added to cart.' } } });
  assert.equal(r2.type, 'text');
  const last = t.requests.at(-1).contents.at(-1);
  assert.equal(last.role, 'user');
  assert.equal(last.parts[0].functionResponse.name, 'add_to_cart');
});

test('parallel calls keep response order and only one cart action pauses', async () => {
  const t = setup({
    gemini: [reply(call('search_products', { keywords: 'shell' }), call('add_to_cart', { product_id: 5 }), call('remove_from_cart', { product_id: 9 })), text('ok')],
    plugin: {
      '/aisa/v1/products/search': { total: 1, products: [jacket] },
      '/aisa/v1/products/lookup': { found: true, product_id: 5, variation_id: 0, name: 'Trail Jacket', price: 'x', in_stock: true, purchasable: true },
    },
  });
  const c = conv();
  const r = await handleUserMessage({ site: site(), conv: c, uid: 0, userName: '', text: 'x' });
  assert.equal(r.type, 'confirm');
  const p = t.pending[0];
  assert.equal(p.pausedIndex, 1);
  assert.ok(p.slots[0].functionResponse.response.products);
  assert.equal(p.slots[1], null);
  assert.match(p.slots[2].functionResponse.response.error, /one cart action/i);
  await resumeAfterAction({ site: site(), conv: c, uid: 0, userName: '', action: p, payload: { result: { cancelled: true } } });
  const parts = c.history.at(-2).parts;
  assert.deepEqual(parts.map((x) => x.functionResponse.name), ['search_products', 'add_to_cart', 'remove_from_cart']);
});

test('out of stock and missing variation are reported to the model, not shown as a confirm card', async () => {
  const oos = setup({
    gemini: [reply(call('add_to_cart', { product_id: 5 })), text('Sorry, sold out.')],
    plugin: { '/aisa/v1/products/lookup': { found: true, product_id: 5, name: 'Jacket', in_stock: false, purchasable: true } },
  });
  let r = await handleUserMessage({ site: site(), conv: conv(), uid: 0, userName: '', text: 'x' });
  assert.equal(r.type, 'text');
  assert.equal(oos.pending.length, 0);
  assert.match(oos.requests[1].contents.at(-1).parts[0].functionResponse.response.error, /out of stock/);

  const v = setup({
    gemini: [reply(call('add_to_cart', { product_id: 8 })), text('Which size?')],
    plugin: { '/aisa/v1/products/lookup': { found: true, needs_variation: true, name: 'Tee', variations: [{ id: 81, label: 'Size: M' }] } },
  });
  r = await handleUserMessage({ site: site(), conv: conv(), uid: 0, userName: '', text: 'x' });
  assert.equal(r.type, 'text');
  assert.match(v.requests[1].contents.at(-1).parts[0].functionResponse.response.error, /variation_id.*Size: M/s);
});

test('orders use the visitor id from the token, never model arguments', async () => {
  const t = setup({
    gemini: [reply(call('get_orders', { order_id: '1042', user_id: 999 })), text('Shipped.')],
    plugin: { '/aisa/v1/orders': { orders: [{ id: 1042, status: 'Completed' }] } },
  });
  await handleUserMessage({ site: site(), conv: conv(), uid: 7, userName: '', text: 'where is order 1042' });
  assert.equal(t.pluginCalls[0].payload.user_id, 7);
  assert.equal(t.pluginCalls[0].payload.order_id, '1042');
});

test('plugin failures become tool errors; unknown tools are rejected; gemini failures propagate', async () => {
  const t = setup({ gemini: [reply(call('search_products', { keywords: 'x' }), call('drop_tables', {})), text('Store is down.')], plugin: {} });
  const r = await handleUserMessage({ site: site(), conv: conv(), uid: 0, userName: '', text: 'x' });
  assert.equal(r.type, 'text');
  const responses = t.requests[1].contents.at(-1).parts.map((p) => p.functionResponse.response);
  assert.ok(responses[0].error);
  assert.match(responses[1].error, /Unknown tool/);

  setup({ gemini: [new Error('x')] });
  await assert.rejects(handleUserMessage({ site: site(), conv: conv(), uid: 0, userName: '', text: 'x' }), GeminiFailure);
});

test('thought signatures survive in stored history', async () => {
  setup({ gemini: [reply({ functionCall: { name: 'get_cart', args: {} }, thoughtSignature: 'SIG123' })] });
  const c = conv();
  const r = await handleUserMessage({ site: site(), conv: c, uid: 0, userName: '', text: 'cart?' });
  assert.equal(r.type, 'client_tool');
  assert.equal(c.history[1].parts[0].thoughtSignature, 'SIG123');
});
