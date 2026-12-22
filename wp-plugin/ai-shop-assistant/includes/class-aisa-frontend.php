<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class AISA_Frontend {

	public static function init() {
		add_action( 'wp_enqueue_scripts', array( __CLASS__, 'enqueue' ) );
		add_action( 'wp_ajax_aisa_token', array( __CLASS__, 'ajax_token' ) );
		add_action( 'wp_ajax_nopriv_aisa_token', array( __CLASS__, 'ajax_token' ) );
	}

	public static function enqueue() {
		$s = AISA_Settings::get();
		if ( empty( $s['enabled'] ) || ! AISA_Settings::is_configured() || ! class_exists( 'WooCommerce' ) ) {
			return;
		}
		if ( ! empty( $s['hide_on_checkout'] ) && function_exists( 'is_checkout' ) && is_checkout() ) {
			return;
		}
		if ( ! apply_filters( 'aisa_should_load', true ) ) {
			return;
		}

		$backend = untrailingslashit( $s['backend_url'] );
		$args    = version_compare( get_bloginfo( 'version' ), '6.3', '>=' ) ? array( 'strategy' => 'defer', 'in_footer' => true ) : true;
		wp_register_script( 'aisa-widget', $backend . '/widget.js', array(), AISA_VERSION, $args );

		// Nothing user-specific here: this markup may be cached by page-cache plugins.
		$cfg = array(
			'backendUrl'  => $backend,
			'siteId'      => $s['site_id'],
			'ajaxUrl'     => admin_url( 'admin-ajax.php' ),
			'cartUrl'     => wc_get_cart_url(),
			'checkoutUrl' => wc_get_checkout_url(),
		);
		wp_add_inline_script( 'aisa-widget', 'window.AISA_CONFIG=' . wp_json_encode( $cfg ) . ';', 'before' );
		wp_enqueue_script( 'aisa-widget' );
	}

	/**
	 * Mints the visitor token on demand (fetched by the widget, so it is never cached with the page).
	 * It tells the platform who the visitor is; only this site's secret can sign it.
	 */
	public static function ajax_token() {
		nocache_headers();
		$s = AISA_Settings::get();
		if ( ! AISA_Settings::is_configured() ) {
			wp_send_json_error( array( 'message' => 'Not configured.' ), 503 );
		}
		$now    = time();
		$exp    = $now + 1800;
		$uid    = get_current_user_id();
		$claims = array(
			'iss' => (string) $s['site_id'],
			'uid' => (int) $uid,
			'iat' => $now,
			'exp' => $exp,
			'jti' => wp_generate_uuid4(),
		);
		if ( $uid ) {
			$user       = wp_get_current_user();
			$claims['nm'] = mb_substr( wp_strip_all_tags( $user->display_name ), 0, 60 );
		}
		wp_send_json_success(
			array(
				'token' => AISA_Crypto::mint_jwt( $s['secret'], $claims ),
				'exp'   => $exp,
			)
		);
	}
}
