# Shop Assistant platform

A multi-store chatbot service for WordPress + WooCommerce, built on the MERN stack with Gemini.
Each store owner supplies their own Gemini key; you generate a plugin per store; you manage every store from one admin console.

The assistant can:

1. **Search products**: turns raw wording ("a waterproof jacket for hiking under 3000") into structured filters.
2. **Add / remove cart items**: always after an on-screen **Confirm** click.
3. **Show the cart and orders** for the current visitor.

```
 Visitor's browser                     Your server (this repo)                 Store (WordPress)
┌───────────────────┐  Bearer JWT   ┌───────────────────────────┐  HMAC-signed  ┌────────────────────┐
│ widget.js         │──────────────▶│ Express API  (/v1)        │──────────────▶│ AI Shop Assistant  │
│ (Shadow DOM chat) │◀──────────────│  Gemini agent loop        │   REST calls  │ plugin             │
└─────────┬─────────┘               │ Admin API (/api/admin)    │  search/orders│  /wp-json/aisa/v1  │
          │ cart actions            │ MongoDB                   │               └────────────────────┘
          └─ admin-ajax (own cookies, signed grant) ───────────────────────────────────▶ WooCommerce cart
```

## Repo layout

| Path | What it is |
|---|---|
| `server/` | Express 5 API: widget API, admin API, Gemini agent, plugin zip builder. |
| `admin/` | React + Vite admin console (served by the server in production). |
| `widget/widget.js` | Dependency-free chat widget, served at `/widget.js`. |
| `wp-plugin/ai-shop-assistant/` | The WordPress plugin template (a per-store zip is generated from it). |

## Run it locally

Requirements: Node 22+, MongoDB, and a WordPress site with WooCommerce.

```bash
cd server && cp .env.example .env      # set JWT_SECRET and MASTER_KEY (see comments inside)
npm install && npm run dev             # API on :4000, creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD

cd ../admin && npm install && npm run dev   # console on http://localhost:5173
```

Then in the console: **Add a site** (the Gemini key is tested immediately) → **Download plugin** → install the zip in WordPress → **Check connection**.

Both sides must reach each other: your server calls the store's REST API, and the visitor's browser loads `PUBLIC_URL/widget.js`. For local WordPress set `ALLOW_PRIVATE_URLS=true`, and use a tunnel for whichever side is not publicly reachable.

## Deploy

```bash
cp .env.example .env     # fill it in
docker compose up -d --build
```

Put it behind HTTPS (the plugin zip embeds `PUBLIC_URL`, and browsers block mixed content). Set `TRUST_PROXY=1` behind one proxy.

## How it works

**Identity.** The plugin mints a 30-minute HS256 JWT (signed with the store's secret) from `admin-ajax.php?action=aisa_token`, saying "this visitor is WP user 12" or "guest". The browser cannot forge it, and it is fetched on demand so page caches never serve someone else's token.

**Backend → store.** Search, categories, product lookup and orders go through signed REST calls (`HMAC(secret, timestamp, nonce, method, route, sha256(body))`, 5-minute window, single-use nonce). The model sends structured filters; the plugin builds the `WP_Query`. No SQL from the model, and no database credentials are shared.

**Cart changes.** They run in the visitor's own browser session (so guests work and the page cart updates). Flow: model calls `add_to_cart` → server validates the product and stores a pending action → widget shows **Confirm / Cancel** → on Confirm the server issues a signed, 2-minute, single-use *grant* containing the product and quantity → the plugin verifies the grant and changes the cart. A prompt injection cannot produce a grant because only the Confirm click does.

**Orders.** The user id comes from the signed token, never from the model. Logged-in customers see their own orders. Guests must give order number + billing email. Addresses and phone numbers are never returned.

**Secrets.** Gemini keys and plugin secrets are AES-256-GCM encrypted with `MASTER_KEY`. Keys are write-only in the console.

**Operations.** Per-site rate limit and daily cap, global pause switch, audit log, 30-day conversation retention (`RETENTION_DAYS`), per-site health check.

## Tests

```bash
cd server && npm test          # 25 tests: crypto, PHP↔Node signature interop (needs `php`), agent loop, HTTP, zip builder
cd widget && npm i && npm test # widget behaviour in jsdom
```

Not covered by automated tests (needs real services): the Mongo-backed routes, live Gemini calls, and the WooCommerce-specific PHP (queries, cart, orders). Run the checklist below once on a staging store.

**Staging checklist**
1. Add a site, install the plugin, **Check connection** turns the lamp green.
2. Ask for a product with a price limit and a colour; cards appear.
3. Click **Add to cart** → Confirm → the store's mini-cart updates; Cancel leaves the cart alone.
4. Ask "what's in my cart" as guest and as a logged-in customer.
5. Ask for an order as a guest (order number + email) and as a customer.
6. Pause the site in the console; the widget disappears on the next page load.

## Known limits and next steps

- Replies are returned whole (no token streaming). Streaming would go in `agent/loop.js` using `generateContentStream`.
- The rate limiter is in memory (single instance). Use Redis for several instances.
- WooCommerce only. A Shopify or generic-REST adapter would implement the same five tools.
- One admin role. Add roles / a store-owner portal before giving owners console access.
- Gemini model names change; the default is `gemini-2.5-flash` and is configurable per site (the key and model are test-called when saved).
- Order lookup uses the WooCommerce order ID; stores using order-number plugins may need a small tweak in `class-aisa-orders.php`.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Check connection: "non-JSON response" | A firewall / security plugin blocks `?rest_route=`; allow `/wp-json/aisa/v1/*`. |
| "Signature mismatch" | Plugin was installed from an old build after a secret rotation. Download again. |
| "Request timestamp is outside the allowed window" | Store server clock is off by more than 5 minutes. |
| "The store redirects to…" | Site address differs from the final URL (http→https, www). Edit the site URL. |
| Widget never appears | Not connected yet, paused, `admin-ajax.php` blocked for guests, or hidden on checkout (plugin setting). |
