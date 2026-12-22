const { JSDOM } = require('jsdom');
const fs = require('fs');
const assert = require('assert');

const src = fs.readFileSync(require('path').join(__dirname, '../widget.js'), 'utf8');
const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://shop.example.com/', runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window;
w.AISA_CONFIG = { backendUrl: 'https://bot.example.com', siteId: 'site1', ajaxUrl: 'https://shop.example.com/wp-admin/admin-ajax.php' };

const log = [];
const json = (data, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(data) });
w.fetch = (url, opts = {}) => {
  const body = opts.body && typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body;
  log.push({ url, method: opts.method || 'GET', body: body && body.toString ? (body instanceof w.URLSearchParams ? Object.fromEntries(body) : body) : body, auth: opts.headers && opts.headers.Authorization });
  if (url.includes('action=aisa_token')) return json({ success: true, data: { token: 'tok', exp: Math.floor(Date.now() / 1000) + 1800 } });
  if (url.endsWith('/v1/config')) return json({ botName: 'Aria', welcomeMessage: 'Hello there', themeColor: '#0b6e5b', position: 'right', maxMessageChars: 600, paused: false });
  if (url.endsWith('/v1/chat')) {
    if (body.message.startsWith('Add')) return json({ conversationId: 'c1', type: 'confirm', action: { id: 'a1', tool: 'add_to_cart', summary: { title: 'Add to your cart?', lines: ['1 × Trail Jacket', '₹2,499.00 each'], image: 'https://shop.example.com/j.jpg' } } });
    return json({ conversationId: 'c1', type: 'text', text: 'Here are **two** picks:\n- Trail Jacket\n- Rain Shell <img src=x onerror=alert(1)>', cards: [{ id: 5, name: 'Trail Jacket', price: '₹2,499.00', in_stock: true, type: 'simple', url: 'https://shop.example.com/p/5', image: 'https://shop.example.com/j.jpg' }, { id: 6, name: 'Shell', price: '₹1,999.00', in_stock: false, type: 'simple', url: 'javascript:alert(1)' }] });
  }
  if (url.endsWith('/v1/actions/a1/confirm')) return json({ grant: 'g.sig', tool: 'add_to_cart' });
  if (url.endsWith('/admin-ajax.php')) return json({ success: true, data: { message: 'Added to cart.', cart: { item_count: 1, total: '₹2,499.00', items: [{ product_id: 5, variation_id: 0, name: 'Trail Jacket', quantity: 1, line_total: '₹2,499.00' }], cart_url: 'https://shop.example.com/cart', checkout_url: 'https://shop.example.com/checkout' } } });
  if (url.endsWith('/v1/actions/a1/result')) return json({ conversationId: 'c1', type: 'text', text: 'Done, it is in your cart.', cards: [] });
  return json({ error: 'nope', message: 'nope' }, 404);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  w.eval(src);
  await sleep(50);
  const host = w.document.getElementById('aisa-root');
  assert(host && host.shadowRoot, 'widget mounted with shadow root');
  const root = host.shadowRoot;
  assert.equal(root.querySelector('.panel').getAttribute('aria-label'), 'Aria');
  assert.equal(root.querySelector('.panel').hidden, true);
  w.AISA.open();
  assert.equal(root.querySelector('.panel').hidden, false);
  assert(root.textContent.includes('Hello there'), 'welcome shown');

  await w.AISA.send('I need a waterproof jacket');
  await sleep(30);
  assert(root.querySelector('.msg.user'), 'user msg');
  assert.equal(root.querySelectorAll('.pcard').length, 2, 'two cards');
  assert.equal(root.querySelector('.rich strong').textContent, 'two');
  assert.equal(root.querySelectorAll('.rich li').length, 2);
  assert(!root.querySelector('.rich img'), 'no HTML injection from model text');
  assert.equal(root.querySelectorAll('.pcard a')[1].getAttribute('href'), '#', 'javascript: url neutralised');
  assert(root.textContent.includes('Out of stock'));
  const chat1 = log.find((l) => l.url.endsWith('/v1/chat'));
  assert.equal(chat1.auth, 'Bearer tok');

  // click "Add to cart" on first card -> confirm card
  root.querySelector('.pcard .btn').click();
  await sleep(30);
  const confirm = root.querySelector('.confirm');
  assert(confirm, 'confirm card shown');
  assert(confirm.textContent.includes('1 × Trail Jacket'));
  assert.equal(log.filter((l) => l.url.endsWith('/v1/chat')).pop().body.conversationId, 'c1');

  // confirm -> grant -> ajax add -> result
  confirm.querySelector('.btn.primary').click();
  await sleep(60);
  const ajaxAdd = log.find((l) => l.url.endsWith('/admin-ajax.php') && l.method === 'POST');
  assert.deepEqual({ ...ajaxAdd.body }, { action: 'aisa_cart_add', grant: 'g.sig' });
  const result = log.find((l) => l.url.endsWith('/v1/actions/a1/result'));
  assert.strictEqual(result.body.ok, true);
  assert(!JSON.stringify(result.body).includes('image'), 'slim cart sent');
  assert(root.querySelector('.cartnote').textContent.includes('1 item'));
  assert(root.textContent.includes('Done, it is in your cart.'));
  assert.equal(root.querySelector('.cstate').textContent, 'Added to cart');

  // persisted across "page loads"
  const saved = JSON.parse(w.sessionStorage.getItem('aisa:site1'));
  assert.equal(saved.cid, 'c1');
  assert(saved.msgs.some((m) => m.role === 'cart'));
  console.log('widget smoke test: all assertions passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
