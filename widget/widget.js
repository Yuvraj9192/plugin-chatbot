/*! AI Shop Assistant widget. No dependencies. Served by the platform at /widget.js and loaded by the WordPress plugin. */
(function () {
  'use strict';

  var CFG = window.AISA_CONFIG;
  if (!CFG || !CFG.backendUrl || !CFG.siteId || window.__AISA_LOADED__) return;
  window.__AISA_LOADED__ = true;

  var KEY = 'aisa:' + CFG.siteId;
  var state = { token: null, tokenExp: 0, cid: null, open: false, busy: false, cfg: null, msgs: [], confirmEl: null };
  var ui = {};

  /* ---------------------------------------------------------------- tiny DOM helpers */

  function append(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(function (x) { append(el, x); });
    else el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  function h(tag, props) {
    var el = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        var v = props[k];
        if (v == null || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  var safeUrl = function (u) { return /^https?:\/\//i.test(u || '') ? u : '#'; };

  function inline(s) {
    var out = [], re = /(\*\*[^*]+\*\*|https?:\/\/[^\s)]+)/g, last = 0, m;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(s.slice(last, m.index));
      var t = m[0];
      out.push(t.charAt(0) === '*' ? h('strong', { text: t.slice(2, -2) }) : h('a', { href: t, target: '_blank', rel: 'noopener noreferrer', text: t }));
      last = m.index + t.length;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  }
  function rich(text) {
    var box = h('div', { class: 'rich' }), list = null;
    String(text).split(/\n/).forEach(function (line) {
      var m = /^\s*[-*\u2022]\s+(.*)$/.exec(line);
      if (m) {
        if (!list) { list = h('ul'); box.appendChild(list); }
        list.appendChild(h('li', null, inline(m[1])));
      } else {
        list = null;
        if (line.trim()) box.appendChild(h('p', null, inline(line)));
      }
    });
    return box;
  }
  function readable(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return '#ffffff';
    var n = parseInt(m[1], 16);
    var l = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return l > 0.6 ? '#10211f' : '#ffffff';
  }

  /* ---------------------------------------------------------------- persistence (survives page navigation) */

  function load() {
    try {
      var d = JSON.parse(sessionStorage.getItem(KEY) || 'null');
      if (d) { state.cid = d.cid || null; state.msgs = d.msgs || []; state.open = !!d.open; }
    } catch (e) {}
  }
  function save() {
    try { sessionStorage.setItem(KEY, JSON.stringify({ cid: state.cid, msgs: state.msgs.slice(-30), open: state.open })); } catch (e) {}
  }

  /* ---------------------------------------------------------------- network */

  async function fetchToken() {
    var r = await fetch(CFG.ajaxUrl + '?action=aisa_token', { credentials: 'same-origin', cache: 'no-store' });
    var j = await r.json();
    if (!j || !j.success) throw new Error('token');
    state.token = j.data.token;
    state.tokenExp = j.data.exp * 1000;
  }
  async function ensureToken() {
    if (!state.token || Date.now() > state.tokenExp - 60000) await fetchToken();
  }
  async function api(path, body, method) {
    for (var attempt = 0; attempt < 2; attempt++) {
      await ensureToken();
      var res = await fetch(CFG.backendUrl + path, {
        method: method || 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.token },
        body: body ? JSON.stringify(body) : undefined,
      });
      var data = await res.json().catch(function () { return {}; });
      if (res.status === 401 && attempt === 0) { state.token = null; continue; }
      if (!res.ok) {
        var err = new Error(data.message || 'Something went wrong. Please try again.');
        err.code = data.error;
        throw err;
      }
      return data;
    }
  }
  async function cartCall(action, extra) {
    var fd = new URLSearchParams();
    fd.set('action', action);
    Object.keys(extra || {}).forEach(function (k) { fd.set(k, extra[k]); });
    var r = await fetch(CFG.ajaxUrl, { method: 'POST', credentials: 'same-origin', body: fd });
    var j = await r.json().catch(function () { return null; });
    if (!j || !j.success) throw new Error((j && j.data && j.data.message) || 'The cart request failed.');
    return j.data;
  }
  function refreshStoreCart() {
    try {
      if (window.jQuery) window.jQuery(document.body).trigger('wc_fragment_refresh');
      document.body.dispatchEvent(new CustomEvent('wc-blocks_added_to_cart', { bubbles: true }));
    } catch (e) {}
  }
  function slimCart(c) {
    if (!c) return {};
    return {
      item_count: c.item_count,
      total: c.total,
      items: (c.items || []).slice(0, 30).map(function (i) {
        return { product_id: i.product_id, variation_id: i.variation_id, name: i.name, quantity: i.quantity, line_total: i.line_total };
      }),
    };
  }

  /* ---------------------------------------------------------------- conversation flow */

  function setBusy(b) {
    state.busy = b;
    ui.typing.hidden = !b;
    ui.send.disabled = b;
    ui.panel.setAttribute('aria-busy', b ? 'true' : 'false');
    scrollDown();
  }
  function expireConfirm() {
    if (!state.confirmEl) return;
    state.confirmEl.classList.add('done');
    Array.prototype.forEach.call(state.confirmEl.querySelectorAll('button'), function (b) { b.disabled = true; });
    var s = state.confirmEl.querySelector('.cstate');
    if (s && !s.textContent) s.textContent = 'Expired';
    state.confirmEl = null;
  }

  async function turn(fn) {
    setBusy(true);
    try {
      await handleReply(await fn());
    } catch (e) {
      addMsg({ role: 'note', text: e.message || 'Something went wrong. Please try again.' });
    } finally {
      setBusy(false);
    }
  }
  async function handleReply(r) {
    if (r.conversationId) state.cid = r.conversationId;
    if (r.type === 'text') addMsg({ role: 'bot', text: r.text, cards: r.cards || [] });
    else if (r.type === 'confirm') showConfirm(r.action);
    else if (r.type === 'client_tool') await runClientTool(r.action);
    save();
  }
  async function send(text) {
    text = String(text || '').trim();
    if (!text || state.busy) return;
    expireConfirm();
    addMsg({ role: 'user', text: text });
    ui.chips.hidden = true;
    await turn(function () { return api('/v1/chat', state.cid ? { conversationId: state.cid, message: text } : { message: text }); });
  }
  async function runClientTool(action) {
    var ok = true, result;
    try { result = slimCart(await cartCall('aisa_cart_get')); } catch (e) { ok = false; result = { message: e.message }; }
    await handleReply(await api('/v1/actions/' + action.id + '/result', { ok: ok, result: result }));
  }

  function showConfirm(action) {
    var s = action.summary || { title: 'Confirm?', lines: [] };
    var yes = h('button', { class: 'btn primary', type: 'button', text: 'Confirm' });
    var no = h('button', { class: 'btn', type: 'button', text: 'Cancel' });
    var status = h('div', { class: 'cstate', 'aria-live': 'polite' });
    var el = h('div', { class: 'confirm', role: 'group', 'aria-label': s.title },
      s.image ? h('img', { src: safeUrl(s.image), alt: '' }) : null,
      h('div', { class: 'cbody' },
        h('strong', { text: s.title }),
        (s.lines || []).map(function (l) { return h('div', { text: l }); }),
        h('div', { class: 'cbtns' }, yes, no),
        status));
    yes.addEventListener('click', function () { decide(el, status, action, true); });
    no.addEventListener('click', function () { decide(el, status, action, false); });
    state.confirmEl = el;
    ui.list.appendChild(el);
    scrollDown();
    yes.focus({ preventScroll: true });
  }

  async function decide(el, status, action, yes) {
    if (state.busy) return;
    state.confirmEl = null;
    el.classList.add('done');
    Array.prototype.forEach.call(el.querySelectorAll('button'), function (b) { b.disabled = true; });
    status.textContent = yes ? 'Working on it…' : 'Cancelled';
    await turn(async function () {
      if (!yes) return api('/v1/actions/' + action.id + '/cancel', {});
      var ok = true, result, cart = null;
      try {
        var g = await api('/v1/actions/' + action.id + '/confirm', {});
        result = await cartCall(g.tool === 'add_to_cart' ? 'aisa_cart_add' : 'aisa_cart_remove', { grant: g.grant });
        cart = result.cart;
        refreshStoreCart();
      } catch (e) {
        ok = false;
        result = { message: e.message };
      }
      status.textContent = ok ? (action.tool === 'add_to_cart' ? 'Added to cart' : 'Removed from cart') : 'Could not complete';
      if (ok && cart) addMsg({ role: 'cart', cart: slimCart(cart), cartUrl: cart.cart_url, checkoutUrl: cart.checkout_url });
      return api('/v1/actions/' + action.id + '/result', { ok: ok, result: ok ? { message: result.message, cart: slimCart(cart) } : result });
    });
  }

  /* ---------------------------------------------------------------- rendering */

  function productCard(p) {
    var variable = p.type === 'variable';
    return h('div', { class: 'pcard' },
      p.image ? h('img', { src: safeUrl(p.image), alt: p.name, loading: 'lazy' }) : h('div', { class: 'noimg' }),
      h('a', { class: 'pname', href: safeUrl(p.url), text: p.name }),
      h('div', { class: 'pprice' }, p.price || '', p.on_sale ? h('span', { class: 'sale', text: ' On sale' }) : null),
      p.in_stock
        ? h('button', {
            class: 'btn small', type: 'button', text: variable ? 'Choose options' : 'Add to cart',
            onclick: function () {
              send(variable
                ? 'I am interested in "' + p.name + '" (product ID ' + p.id + '). Which options are available?'
                : 'Add "' + p.name + '" (product ID ' + p.id + ') to my cart');
            },
          })
        : h('span', { class: 'oos', text: 'Out of stock' }));
  }

  function renderMsg(m) {
    if (m.role === 'user') return h('div', { class: 'msg user' }, h('div', { class: 'bubble', text: m.text }));
    if (m.role === 'note') return h('div', { class: 'note', role: 'status', text: m.text });
    if (m.role === 'cart') {
      var c = m.cart || {};
      return h('div', { class: 'cartnote' },
        h('div', null, h('strong', { text: 'Your cart' }), ' · ' + (c.item_count || 0) + (c.item_count === 1 ? ' item' : ' items') + (c.total ? ' · ' + c.total : '')),
        h('div', { class: 'links' },
          m.cartUrl ? h('a', { href: safeUrl(m.cartUrl), text: 'View cart' }) : null,
          m.checkoutUrl ? h('a', { href: safeUrl(m.checkoutUrl), text: 'Checkout' }) : null));
    }
    return h('div', { class: 'msg bot' },
      h('div', { class: 'bubble' }, rich(m.text)),
      m.cards && m.cards.length ? h('div', { class: 'rail', tabindex: '0', 'aria-label': 'Suggested products' }, m.cards.map(productCard)) : null);
  }
  function addMsg(m, persist) {
    if (persist !== false) {
      state.msgs.push(m.role === 'bot' ? { role: 'bot', text: m.text, cards: m.cards } : m);
      save();
    }
    ui.list.appendChild(renderMsg(m));
    scrollDown();
  }
  function scrollDown() {
    if (ui.list) ui.list.scrollTop = ui.list.scrollHeight;
  }

  function setOpen(open) {
    state.open = open;
    ui.panel.hidden = !open;
    ui.launcher.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) { scrollDown(); setTimeout(function () { ui.input.focus(); }, 30); }
    save();
  }

  var CSS = [
    ':host{all:initial}*{box-sizing:border-box}',
    '.wrap{position:fixed;bottom:20px;z-index:2147483000;font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1d2623}',
    '.wrap.right{right:20px}.wrap.left{left:20px}',
    '.launcher{width:56px;height:56px;border-radius:50%;border:0;background:var(--c);color:var(--ct);cursor:pointer;display:grid;place-items:center;box-shadow:0 6px 18px rgba(0,0,0,.25)}',
    '.launcher svg{width:26px;height:26px}',
    'button:focus-visible,a:focus-visible,textarea:focus-visible,.rail:focus-visible{outline:3px solid #7aa7ff;outline-offset:2px}',
    '.panel{position:absolute;bottom:68px;width:372px;max-width:calc(100vw - 24px);height:min(600px,calc(100vh - 100px));background:#fff;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.28);display:flex;flex-direction:column;overflow:hidden}',
    '.panel[hidden]{display:none}.wrap.right .panel{right:0}.wrap.left .panel{left:0}',
    'header{background:var(--c);color:var(--ct);padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:8px}',
    'header strong{font-size:15px}header button{background:transparent;border:0;color:inherit;cursor:pointer;font-size:22px;line-height:1;padding:2px 6px;border-radius:6px}',
    '.list{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:10px;background:#f5f7f6}',
    '.msg{display:flex;flex-direction:column;gap:8px;max-width:100%}.msg.user{align-items:flex-end}',
    '.bubble{padding:8px 12px;border-radius:10px;max-width:88%;word-wrap:break-word;overflow-wrap:anywhere}',
    '.msg.user .bubble{background:var(--c);color:var(--ct);white-space:pre-wrap}.msg.bot .bubble{background:#fff;border:1px solid #dfe5e2}',
    '.rich p{margin:0 0 6px}.rich p:last-child{margin:0}.rich ul{margin:4px 0 6px;padding-left:18px}.rich a{color:inherit;text-decoration:underline}',
    '.rail{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px;scroll-snap-type:x proximity}',
    '.pcard{flex:0 0 148px;background:#fff;border:1px solid #dfe5e2;border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:5px;scroll-snap-align:start}',
    '.pcard img,.noimg{width:100%;height:104px;object-fit:cover;border-radius:6px;background:#e8edeb}',
    '.pname{color:#1d2623;font-weight:600;text-decoration:none;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.9em}',
    '.pname:hover{text-decoration:underline}.pprice{font-weight:600}.sale{color:#b3361f;font-weight:500;font-size:12px}.oos{color:#6b7773;font-size:12px}',
    '.btn{border:1px solid #b9c4bf;background:#fff;color:#1d2623;border-radius:6px;padding:7px 12px;font:inherit;cursor:pointer}',
    '.btn.primary{background:var(--c);border-color:var(--c);color:var(--ct)}.btn.small{padding:5px 8px;font-size:13px}.btn:disabled{opacity:.55;cursor:default}',
    '.confirm{display:flex;gap:10px;background:#fff;border:2px solid var(--c);border-radius:10px;padding:10px}',
    '.confirm.done{border-color:#cfd8d4}.confirm img{width:56px;height:56px;object-fit:cover;border-radius:6px;flex:none}',
    '.cbody{display:flex;flex-direction:column;gap:3px;min-width:0}.cbtns{display:flex;gap:8px;margin-top:6px}.cstate{font-size:12px;color:#55625d;min-height:1em}',
    '.cartnote{background:#e8f3ef;border-radius:8px;padding:8px 10px}.cartnote .links{display:flex;gap:14px;margin-top:3px}.cartnote a{color:#0b5a49;font-weight:600}',
    '.note{align-self:center;font-size:12.5px;color:#7a2a1c;background:#fbeae6;border-radius:8px;padding:6px 10px;text-align:center}',
    '.chips{display:flex;flex-wrap:wrap;gap:6px;padding:0 12px 10px;background:#f5f7f6}.chips[hidden]{display:none}',
    '.chip{border:1px solid #b9c4bf;background:#fff;border-radius:999px;padding:5px 11px;font:inherit;font-size:13px;cursor:pointer}',
    '.typing{padding:0 14px 8px;background:#f5f7f6;display:flex;gap:4px}.typing[hidden]{display:none}.typing i{width:6px;height:6px;border-radius:50%;background:#8a9892}',
    'form{display:flex;gap:8px;padding:10px;border-top:1px solid #dfe5e2;background:#fff}',
    'textarea{flex:1;resize:none;border:1px solid #b9c4bf;border-radius:8px;padding:8px 10px;font:inherit;max-height:96px;min-height:38px}',
    '@media (max-width:480px){.panel{position:fixed;inset:0;width:100%;max-width:none;height:100%;border-radius:0}.wrap{bottom:14px}.wrap.right{right:14px}.wrap.left{left:14px}}',
    '@media (prefers-reduced-motion:no-preference){.panel{animation:pop .16s ease-out}.typing i{animation:blink 1s infinite}.typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}',
    '@keyframes pop{from{opacity:0;transform:translateY(8px)}}@keyframes blink{50%{opacity:.25}}}',
  ].join('\n');

  function build() {
    var cfg = state.cfg;
    var host = h('div', { id: 'aisa-root' });
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    var title = cfg.botName || 'Shop Assistant';

    ui.list = h('div', { class: 'list', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversation' });
    ui.typing = h('div', { class: 'typing', hidden: true, 'aria-label': 'Typing' }, h('i'), h('i'), h('i'));
    ui.input = h('textarea', { rows: '1', placeholder: 'Ask about products, your cart or orders', 'aria-label': 'Message', maxlength: String(cfg.maxMessageChars || 600) });
    ui.send = h('button', { class: 'btn primary', type: 'submit', text: 'Send' });
    ui.chips = h('div', { class: 'chips' }, ['Help me find a product', 'What is in my cart?', 'Where is my order?'].map(function (t) {
      return h('button', { class: 'chip', type: 'button', text: t, onclick: function () { send(t); } });
    }));
    var close = h('button', { type: 'button', 'aria-label': 'Close chat', text: '\u00d7', onclick: function () { setOpen(false); ui.launcher.focus(); } });
    ui.panel = h('section', { class: 'panel', role: 'dialog', 'aria-label': title, hidden: true },
      h('header', null, h('strong', { text: title }), close),
      ui.list, ui.chips, ui.typing,
      h('form', { onsubmit: function (e) { e.preventDefault(); var t = ui.input.value; ui.input.value = ''; ui.input.style.height = ''; send(t); } }, ui.input, ui.send));
    ui.panel.addEventListener('keydown', function (e) { if (e.key === 'Escape') { setOpen(false); ui.launcher.focus(); } });
    ui.input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ui.send.click(); }
    });
    ui.input.addEventListener('input', function () {
      ui.input.style.height = 'auto';
      ui.input.style.height = Math.min(ui.input.scrollHeight, 96) + 'px';
    });

    var icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12z"/></svg>';
    ui.launcher = h('button', { class: 'launcher', type: 'button', 'aria-label': 'Open ' + title, 'aria-expanded': 'false', onclick: function () { setOpen(!state.open); } });
    ui.launcher.innerHTML = icon; // static markup, no user content

    var wrap = h('div', { class: 'wrap ' + (cfg.position === 'left' ? 'left' : 'right') }, ui.panel, ui.launcher);
    wrap.style.setProperty('--c', /^#[0-9a-f]{6}$/i.test(cfg.themeColor) ? cfg.themeColor : '#0b6e5b');
    wrap.style.setProperty('--ct', readable(cfg.themeColor));
    root.appendChild(h('style', { text: CSS }));
    root.appendChild(wrap);
    document.body.appendChild(host);
  }

  async function init() {
    load();
    try {
      await ensureToken();
      state.cfg = await api('/v1/config', null, 'GET');
    } catch (e) {
      return; // never break the storefront if the assistant is unavailable
    }
    if (state.cfg.paused) return;
    build();
    state.msgs.forEach(function (m) { ui.list.appendChild(renderMsg(m)); });
    var hasUser = state.msgs.some(function (m) { return m.role === 'user'; });
    ui.chips.hidden = hasUser;
    if (!state.msgs.length) addMsg({ role: 'bot', text: state.cfg.welcomeMessage || 'Hi! How can I help?' }, false);
    if (state.open) setOpen(true);
    window.AISA = { open: function () { setOpen(true); }, close: function () { setOpen(false); }, send: send };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
