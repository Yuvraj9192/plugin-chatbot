import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'test-secret';
process.env.MASTER_KEY = 'b'.repeat(64);
const { signPluginRequest, signGrant } = await import('../src/services/crypto.js');

const helper = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../wp-plugin/tests/interop.php');
const hasPhp = spawnSync('php', ['-v']).status === 0;
const php = (input) => {
  const r = spawnSync('php', [helper], { input: JSON.stringify(input), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout;
};
const opts = { skip: !hasPhp && 'php not installed' };
const secret = 'f'.repeat(64);

test('PHP and Node produce the same request signature', opts, () => {
  const req = { method: 'POST', route: '/aisa/v1/products/search', body: '{"keywords":"jacket ₹ é"}', ts: '1766000000', nonce: 'abcdef0123456789abcdef01' };
  assert.equal(php({ op: 'sig', secret, ...req }), signPluginRequest(secret, req));
});

test('JWT minted in PHP verifies in Node', opts, () => {
  const now = Math.floor(Date.now() / 1000);
  const token = php({ op: 'jwt', secret, claims: { iss: '65f0c0ffee', uid: 12, iat: now, exp: now + 60, nm: 'Priya Sharma' } });
  const claims = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: '65f0c0ffee' });
  assert.equal(claims.uid, 12);
  assert.equal(claims.nm, 'Priya Sharma');
  assert.throws(() => jwt.verify(token, 'x'.repeat(64), { algorithms: ['HS256'] }));
});

test('grant signed in Node is accepted by PHP only for the right site, user and time', opts, () => {
  const exp = Math.floor(Date.now() / 1000) + 120;
  const grant = signGrant(secret, { sid: 'S1', aid: 'A1', uid: 7, tool: 'add_to_cart', args: { product_id: 5, quantity: 2 }, exp });
  const ok = JSON.parse(php({ op: 'grant', secret, grant, sid: 'S1', uid: 7 }));
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.payload.args, { product_id: 5, quantity: 2 });
  assert.equal(JSON.parse(php({ op: 'grant', secret, grant, sid: 'S2', uid: 7 })).error, 'wrong_site');
  assert.equal(JSON.parse(php({ op: 'grant', secret, grant, sid: 'S1', uid: 8 })).error, 'wrong_user');
  assert.equal(JSON.parse(php({ op: 'grant', secret: 'e'.repeat(64), grant, sid: 'S1', uid: 7 })).error, 'bad_signature');
  const [p, s] = grant.split('.');
  const forged = Buffer.from(JSON.stringify({ sid: 'S1', aid: 'A1', uid: 7, tool: 'add_to_cart', args: { product_id: 999 }, exp })).toString('base64url') + '.' + s;
  assert.equal(JSON.parse(php({ op: 'grant', secret, grant: forged, sid: 'S1', uid: 7 })).error, 'bad_signature');
  const old = signGrant(secret, { sid: 'S1', aid: 'A2', uid: 7, tool: 'add_to_cart', args: {}, exp: exp - 1000 });
  assert.equal(JSON.parse(php({ op: 'grant', secret, grant: old, sid: 'S1', uid: 7 })).error, 'expired');
});
