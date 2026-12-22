import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';

process.env.JWT_SECRET = 'test-secret';
process.env.MASTER_KEY = 'd'.repeat(64);
process.env.PUBLIC_URL = 'https://bot.example.com';

const { createApp } = await import('../src/app.js');
const { streamPluginZip } = await import('../src/services/pluginBuilder.js');

let server, base;
test.before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('health, widget script and security headers', async () => {
  const h = await fetch(`${base}/health`);
  assert.equal(h.status, 200);
  assert.equal(h.headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.ok(h.headers.get('content-security-policy'));
  const w = await fetch(`${base}/widget.js`);
  assert.equal(w.status, 200);
  assert.match(w.headers.get('content-type'), /javascript/);
  assert.match(await w.text(), /AISA_CONFIG/);
});

test('widget API: CORS preflight allowed, missing token rejected before any DB access', async () => {
  const pre = await fetch(`${base}/v1/chat`, { method: 'OPTIONS', headers: { Origin: 'https://shop.example.com', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'https://shop.example.com');
  const r = await fetch(`${base}/v1/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"message":"hi"}' });
  assert.equal(r.status, 401);
  assert.equal((await r.json()).error, 'missing_token');
  const bad = await fetch(`${base}/v1/config`, { headers: { Authorization: 'Bearer not.a.jwt' } });
  assert.equal(bad.status, 401);
});

test('admin API requires auth; errors are JSON', async () => {
  const r = await fetch(`${base}/api/admin/sites`);
  assert.equal(r.status, 401);
  assert.equal((await r.json()).error, 'unauthorized');
  const forged = await fetch(`${base}/api/admin/sites`, { headers: { Authorization: 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.' } });
  assert.equal(forged.status, 401);
  const bad = await fetch(`${base}/api/admin/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'bad_json');
  const nf = await fetch(`${base}/api/nope`);
  assert.equal(nf.status, 404);
  assert.equal((await nf.json()).error, 'not_found');
});

test('generated plugin zip contains the plugin plus a config.php with this site\'s credentials', { skip: spawnSync('python3', ['-V']).status !== 0 && 'python3 missing' }, async () => {
  const res = new PassThrough();
  res.setHeader = () => {};
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  const done = new Promise((r) => res.on('end', r));
  await streamPluginZip(res, { siteId: 'SITE123', secret: "se'cr\\et" });
  await done;
  const file = path.join(os.tmpdir(), `aisa-${process.pid}.zip`);
  fs.writeFileSync(file, Buffer.concat(chunks));
  const py = `import zipfile,sys,json;z=zipfile.ZipFile(sys.argv[1]);print(json.dumps({'names':z.namelist(),'cfg':z.read('ai-shop-assistant/config.php').decode()}))`;
  const out = JSON.parse(spawnSync('python3', ['-c', py, file], { encoding: 'utf8' }).stdout);
  fs.rmSync(file);
  assert.ok(out.names.includes('ai-shop-assistant/ai-shop-assistant.php'));
  assert.ok(out.names.includes('ai-shop-assistant/includes/class-aisa-cart.php'));
  assert.ok(!out.names.some((n) => n.includes('tests')), 'test helpers are not shipped');
  assert.match(out.cfg, /'site_id'\s+=> 'SITE123'/);
  assert.match(out.cfg, /'backend_url' => 'https:\/\/bot\.example\.com'/);
  assert.ok(out.cfg.includes("'se\\'cr\\\\et'"), 'secret is escaped for PHP');
});
