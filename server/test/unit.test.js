import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET = 'test-secret';
process.env.MASTER_KEY = 'a'.repeat(64);

const { encrypt, decrypt, signPluginRequest, signGrant } = await import('../src/services/crypto.js');
const { trimHistory, repairDanglingCalls, isUserText, clampForModel } = await import('../src/agent/history.js');
const { normalizeSiteUrl, sameSite } = await import('../src/services/urls.js');
const { TOOL_DECLARATIONS, SERVER_TOOLS, CLIENT_TOOLS, GATED_TOOLS } = await import('../src/agent/tools.js');

test('encrypt/decrypt round trip and tamper detection', () => {
  const c = encrypt('AIzaSyExampleKey1234');
  assert.notEqual(c, 'AIzaSyExampleKey1234');
  assert.equal(decrypt(c), 'AIzaSyExampleKey1234');
  const parts = c.split(':');
  parts[3] = Buffer.from('tampered').toString('base64');
  assert.throws(() => decrypt(parts.join(':')));
});

test('request signature is deterministic and body-sensitive', () => {
  const a = signPluginRequest('s', { method: 'post', route: '/aisa/v1/health', body: '{}', ts: '1', nonce: 'n' });
  const b = signPluginRequest('s', { method: 'POST', route: '/aisa/v1/health', body: '{}', ts: '1', nonce: 'n' });
  const c = signPluginRequest('s', { method: 'POST', route: '/aisa/v1/health', body: '{"x":1}', ts: '1', nonce: 'n' });
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('grant has payload.signature shape', () => {
  const g = signGrant('secret', { aid: '1', tool: 'add_to_cart' });
  const [p, s] = g.split('.');
  assert.equal(JSON.parse(Buffer.from(p, 'base64url').toString()).tool, 'add_to_cart');
  assert.ok(s.length > 20);
});

const u = (t) => ({ role: 'user', parts: [{ text: t }] });
const m = (t) => ({ role: 'model', parts: [{ text: t }] });
const call = (name) => ({ role: 'model', parts: [{ functionCall: { name, args: {} } }] });
const resp = (name) => ({ role: 'user', parts: [{ functionResponse: { name, response: { result: 1 } } }] });

test('trimHistory keeps tool pairs together and starts on a user text turn', () => {
  const h = [u('1'), m('a'), u('2'), call('x'), resp('x'), m('b'), u('3'), m('c')];
  const t = trimHistory(h, 2);
  assert.ok(isUserText(t[0]));
  assert.equal(t[0].parts[0].text, '2');
  assert.equal(t.length, 6);
  assert.equal(trimHistory(h, 10), h);
});

test('repairDanglingCalls answers unanswered tool calls only', () => {
  const dangling = repairDanglingCalls([u('add it'), call('add_to_cart')]);
  assert.equal(dangling.length, 3);
  assert.equal(dangling[2].parts[0].functionResponse.name, 'add_to_cart');
  const clean = repairDanglingCalls([u('hi'), m('hello')]);
  assert.equal(clean.length, 2);
});

test('clampForModel truncates oversized tool output', () => {
  assert.deepEqual(clampForModel({ a: 1 }), { a: 1 });
  const big = clampForModel({ s: 'x'.repeat(20000) }, 1000);
  assert.equal(big.truncated, true);
});

test('url helpers', () => {
  assert.equal(normalizeSiteUrl('https://Shop.example.com/'), 'https://shop.example.com');
  assert.equal(normalizeSiteUrl('https://example.com/store/'), 'https://example.com/store');
  assert.throws(() => normalizeSiteUrl('http://localhost:8080'));
  assert.throws(() => normalizeSiteUrl('http://192.168.1.5'));
  assert.throws(() => normalizeSiteUrl('ftp://example.com'));
  assert.ok(sameSite('https://www.shop.example.com', 'https://shop.example.com'));
  assert.ok(!sameSite('https://evil.com', 'https://shop.example.com'));
});

test('every declared tool is routed somewhere', () => {
  const routed = new Set([...SERVER_TOOLS, ...CLIENT_TOOLS, ...GATED_TOOLS]);
  assert.deepEqual(new Set(TOOL_DECLARATIONS.map((t) => t.name)), routed);
});

test('usage series maps stored errorCount to errors and zero-fills missing days', async () => {
  const { fillSeries, today } = await import('../src/services/usage.js');
  const s = fillSeries([{ date: today(), messages: 4, errorCount: 2 }], 3);
  assert.equal(s.length, 3);
  assert.deepEqual([s[2].messages, s[2].errors, s[0].messages], [4, 2, 0]);
});

test('chat request contract: first message has no conversation id (null or absent), later ones do', async () => {
  const { chatSchema } = await import('../src/routes/widget.js');
  assert.ok(chatSchema.safeParse({ conversationId: null, message: 'hi' }).success);
  assert.ok(chatSchema.safeParse({ message: 'hi' }).success);
  assert.ok(chatSchema.safeParse({ conversationId: 'abc', message: 'hi' }).success);
  assert.ok(!chatSchema.safeParse({ message: '   ' }).success);
});
