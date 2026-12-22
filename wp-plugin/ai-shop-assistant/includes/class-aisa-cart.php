<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Cart access through admin-ajax, called by the widget from the visitor's browser so it uses their
 * own WooCommerce session (works for guests and logged-in customers, and the page cart updates).
 *
 * Reading the cart is harmless. Changing it requires a "grant": a short-lived, single-use token that the
 * platform only issues after the visitor clicked Confirm. The product and quantity come from inside the
 * signed grant, never from request parameters, so a forged request or a prompt-injection cannot alter the cart.
 */
class AISA_Cart {

	public static function init() {
		foreach ( array( 'get', 'add', 'remove' ) as $action ) {
			add_action( 'wp_ajax_aisa_cart_' . $action, array( __CLASS__, 'ajax_' . $action ) );
			add_action( 'wp_ajax_nopriv_aisa_cart_' . $action, array( __CLASS__, 'ajax_' . $action ) );
		}
	}

	private static function boot() {
		nocache_headers();
		if ( ! function_exists( 'WC' ) ) {
			wp_send_json_error( array( 'message' => 'WooCommerce is not active.' ), 503 );
		}
		if ( null === WC()->cart && function_exists( 'wc_load_cart' ) ) {
			wc_load_cart();
		}
		if ( ! WC()->cart ) {
			wp_send_json_error( array( 'message' => 'The cart is not available.' ), 503 );
		}
	}

	/** Returns the args embedded in a valid grant for $tool, or ends the request. */
	private static function authorize( $tool ) {
		$s     = AISA_Settings::get();
		$grant = isset( $_POST['grant'] ) ? sanitize_text_field( wp_unslash( $_POST['grant'] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification
		$g     = AISA_Crypto::verify_grant( $s['secret'], $grant, $s['site_id'], get_current_user_id() );
		if ( ! $g['ok'] ) {
			wp_send_json_error( array( 'message' => 'This cart change was not authorised (' . $g['error'] . ').' ), 403 );
		}
		$payload = $g['payload'];
		if ( ( $payload['tool'] ?? '' ) !== $tool ) {
			wp_send_json_error( array( 'message' => 'This authorisation is for a different action.' ), 403 );
		}
		$used = 'aisa_g_' . md5( (string) ( $payload['aid'] ?? '' ) );
		if ( get_transient( $used ) ) {
			wp_send_json_error( array( 'message' => 'This confirmation was already used.' ), 409 );
		}
		set_transient( $used, 1, 600 );
		return is_array( $payload['args'] ?? null ) ? $payload['args'] : array();
	}

	private static function snapshot() {
		$cart  = WC()->cart;
		$cart->calculate_totals();
		$items = array();
		foreach ( $cart->get_cart() as $key => $item ) {
			$product = $item['data'];
			if ( ! $product ) {
				continue;
			}
			$qty      = (int) $item['quantity'];
			$img_id   = $product->get_image_id();
			$items[]  = array(
				'key'          => $key,
				'product_id'   => (int) $item['product_id'],
				'variation_id' => (int) $item['variation_id'],
				'name'         => wp_strip_all_tags( $product->get_name() ),
				'quantity'     => $qty,
				'unit_price'   => self::plain_price( wc_get_price_to_display( $product ) ),
				'line_total'   => self::plain_price( wc_get_price_to_display( $product, array( 'qty' => $qty ) ) ),
				'image'        => $img_id ? wp_get_attachment_image_url( $img_id, 'woocommerce_thumbnail' ) : null,
			);
		}
		return array(
			'items'        => $items,
			'item_count'   => (int) $cart->get_cart_contents_count(),
			'subtotal'     => self::plain_price( $cart->get_subtotal() ),
			'total'        => html_entity_decode( wp_strip_all_tags( $cart->get_total() ), ENT_QUOTES, 'UTF-8' ),
			'cart_url'     => wc_get_cart_url(),
			'checkout_url' => wc_get_checkout_url(),
		);
	}

	private static function plain_price( $n ) {
		return html_entity_decode( wp_strip_all_tags( wc_price( $n ) ), ENT_QUOTES, 'UTF-8' );
	}

	private static function last_notice() {
		$notices = wc_get_notices( 'error' );
		$msg     = '';
		if ( $notices ) {
			$first = reset( $notices );
			$msg   = wp_strip_all_tags( is_array( $first ) ? ( $first['notice'] ?? '' ) : $first );
		}
		wc_clear_notices();
		return $msg;
	}

	public static function ajax_get() {
		self::boot();
		wp_send_json_success( self::snapshot() );
	}

	public static function ajax_add() {
		self::boot();
		$a   = self::authorize( 'add_to_cart' );
		$pid = (int) ( $a['product_id'] ?? 0 );
		$vid = (int) ( $a['variation_id'] ?? 0 );
		$qty = max( 1, min( 20, (int) ( $a['quantity'] ?? 1 ) ) );

		if ( ! WC()->session->has_session() ) {
			WC()->session->set_customer_session_cookie( true );
		}

		wc_clear_notices();
		if ( $vid ) {
			$variation = wc_get_product( $vid );
			if ( ! $variation || (int) $variation->get_parent_id() !== $pid ) {
				wp_send_json_error( array( 'message' => 'That option is not available.' ), 400 );
			}
			$key = WC()->cart->add_to_cart( $pid, $qty, $vid, $variation->get_variation_attributes() );
		} else {
			$key = WC()->cart->add_to_cart( $pid, $qty );
		}

		if ( ! $key ) {
			$why = self::last_notice();
			wp_send_json_error( array( 'message' => $why ? $why : 'The item could not be added to the cart.' ), 400 );
		}
		wc_clear_notices();
		wp_send_json_success( array( 'message' => 'Added to cart.', 'cart' => self::snapshot() ) );
	}

	public static function ajax_remove() {
		self::boot();
		$a   = self::authorize( 'remove_from_cart' );
		$pid = (int) ( $a['product_id'] ?? 0 );
		$qty = (int) ( $a['quantity'] ?? 0 ); // 0 = whole line

		$found = false;
		foreach ( WC()->cart->get_cart() as $key => $item ) {
			if ( (int) $item['product_id'] !== $pid && (int) $item['variation_id'] !== $pid ) {
				continue;
			}
			$found = true;
			if ( $qty > 0 && (int) $item['quantity'] > $qty ) {
				WC()->cart->set_quantity( $key, (int) $item['quantity'] - $qty, true );
			} else {
				WC()->cart->remove_cart_item( $key );
			}
		}
		if ( ! $found ) {
			wp_send_json_error( array( 'message' => 'That item is not in the cart.' ), 404 );
		}
		wp_send_json_success( array( 'message' => 'Removed from cart.', 'cart' => self::snapshot() ) );
	}
}
