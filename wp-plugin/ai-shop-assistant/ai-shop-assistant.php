<?php
/**
 * Plugin Name:       AI Shop Assistant
 * Description:       Adds an AI shopping assistant to your WooCommerce store: product search, cart help and order status.
 * Version:           1.0.0
 * Requires at least: 5.8
 * Requires PHP:      7.4
 * License:           GPL-2.0-or-later
 * Text Domain:       ai-shop-assistant
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'AISA_VERSION', '1.0.0' );
define( 'AISA_DIR', plugin_dir_path( __FILE__ ) );

foreach ( array( 'crypto', 'settings', 'rest', 'products', 'orders', 'cart', 'frontend' ) as $aisa_file ) {
	require_once AISA_DIR . 'includes/class-aisa-' . $aisa_file . '.php';
}

add_action(
	'before_woocommerce_init',
	function () {
		if ( class_exists( '\Automattic\WooCommerce\Utilities\FeaturesUtil' ) ) {
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', __FILE__, true );
		}
	}
);

add_action(
	'plugins_loaded',
	function () {
		AISA_Settings::init();
		AISA_REST::init();
		AISA_Cart::init();
		AISA_Frontend::init();
	}
);
