<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Server-to-server API. Every route requires a valid HMAC signature from the platform
 * (timestamp window + single-use nonce), so nobody else can query the catalogue or orders through it.
 */
class AISA_REST {

	const NS = 'aisa/v1';

	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );
	}

	public static function routes() {
		$routes = array(
			'/health'           => array( __CLASS__, 'health' ),
			'/products/search'  => array( 'AISA_Products', 'search' ),
			'/products/lookup'  => array( 'AISA_Products', 'lookup' ),
			'/categories'       => array( 'AISA_Products', 'categories' ),
			'/orders'           => array( 'AISA_Orders', 'orders' ),
		);
		foreach ( $routes as $path => $callback ) {
			register_rest_route(
				self::NS,
				$path,
				array(
					'methods'             => 'POST',
					'callback'            => $callback,
					'permission_callback' => array( __CLASS__, 'authorize' ),
				)
			);
		}
	}

	private static function deny( $code, $message, $status = 401 ) {
		return new WP_Error( 'aisa_' . $code, $message, array( 'status' => $status ) );
	}

	public static function authorize( WP_REST_Request $req ) {
		$s = AISA_Settings::get();
		if ( empty( $s['site_id'] ) || empty( $s['secret'] ) ) {
			return self::deny( 'not_configured', 'The plugin is not configured yet.', 503 );
		}

		$site  = (string) $req->get_header( 'x_aisa_site' );
		$ts    = (string) $req->get_header( 'x_aisa_timestamp' );
		$nonce = (string) $req->get_header( 'x_aisa_nonce' );
		$sig   = (string) $req->get_header( 'x_aisa_signature' );

		if ( ! hash_equals( (string) $s['site_id'], $site ) ) {
			return self::deny( 'wrong_site', 'This request was meant for a different site.' );
		}
		if ( ! ctype_digit( $ts ) || abs( time() - (int) $ts ) > 300 ) {
			return self::deny( 'stale', 'Request timestamp is outside the allowed window. Check the server clock.' );
		}
		if ( ! preg_match( '/^[a-f0-9]{16,64}$/', $nonce ) ) {
			return self::deny( 'bad_nonce', 'Invalid nonce.' );
		}

		$expected = AISA_Crypto::request_signature( $s['secret'], $ts, $nonce, $req->get_method(), $req->get_route(), $req->get_body() );
		if ( ! hash_equals( $expected, $sig ) ) {
			return self::deny( 'bad_signature', 'Signature mismatch. The plugin secret does not match the platform.' );
		}

		$key = 'aisa_n_' . $nonce;
		if ( get_transient( $key ) ) {
			return self::deny( 'replay', 'Nonce already used.' );
		}
		set_transient( $key, 1, 600 );

		if ( ! class_exists( 'WooCommerce' ) ) {
			return self::deny( 'woocommerce_missing', 'WooCommerce is not active on this site.', 503 );
		}
		return true;
	}

	public static function health() {
		return array(
			'ok'             => true,
			'plugin_version' => AISA_VERSION,
			'wp_version'     => get_bloginfo( 'version' ),
			'wc_version'     => defined( 'WC_VERSION' ) ? WC_VERSION : '',
			'currency'       => get_woocommerce_currency(),
			'store_name'     => wp_strip_all_tags( get_bloginfo( 'name' ) ),
		);
	}
}
