=== AI Shop Assistant ===
Requires at least: 5.8
Requires PHP: 7.4
Stable tag: 1.0.0
License: GPLv2 or later

Adds an AI shopping assistant (chat widget) to a WooCommerce store.

== Description ==
Visitors can describe what they want and the assistant searches your catalogue, adds or removes cart items
(always after an on-screen confirmation) and shows cart and order details.

The plugin never exposes your database. It offers a small set of signed REST endpoints that only the
assistant platform can call, and runs cart changes inside the visitor's own WooCommerce session.

== Installation ==
1. Upload the zip in Plugins > Add New > Upload Plugin and activate it.
2. If you downloaded it from the platform, it is already configured. Otherwise open Settings > AI Shop Assistant and paste the Backend URL, Site ID and Secret.
3. Ask the platform admin to run "Check connection".
