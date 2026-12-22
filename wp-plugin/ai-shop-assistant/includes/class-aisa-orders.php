<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Order lookup. The user id arrives from the signed visitor token (set by this plugin's own token endpoint),
 * never from the model. Guests have to prove ownership with order number + billing email.
 * Addresses and phone numbers are intentionally not returned.
 */
class AISA_Orders {

	public static function orders( WP_REST_Request $req ) {
		$p     = $req->get_json_params();
		$p     = is_array( $p ) ? $p : array();
		$uid   = (int) ( $p['user_id'] ?? 0 );
		$oid   = (int) preg_replace( '/\D/', '', (string) ( $p['order_id'] ?? '' ) );
		$email = strtolower( trim( (string) ( $p['email'] ?? '' ) ) );

		if ( $oid ) {
			$order = wc_get_order( $oid );
			$owner = $order && ! ( $order instanceof WC_Order_Refund )
				&& ( ( $uid > 0 && (int) $order->get_customer_id() === $uid )
					|| ( '' !== $email && strtolower( (string) $order->get_billing_email() ) === $email ) );
			if ( ! $owner ) {
				// Same answer for "does not exist" and "not yours" so ids can't be probed.
				return new WP_Error( 'aisa_order_not_found', 'No order found with those details.', array( 'status' => 404 ) );
			}
			return array( 'orders' => array( self::shape( $order ) ) );
		}

		if ( $uid <= 0 ) {
			return new WP_Error(
				'aisa_needs_details',
				'This visitor is not logged in. Ask for the order number and the billing email, or suggest logging in.',
				array( 'status' => 400 )
			);
		}

		$orders = wc_get_orders(
			array(
				'customer_id' => $uid,
				'limit'       => max( 1, min( 5, (int) ( $p['limit'] ?? 5 ) ) ),
				'orderby'     => 'date',
				'order'       => 'DESC',
			)
		);
		$out = array();
		foreach ( $orders as $order ) {
			if ( $order instanceof WC_Order ) {
				$out[] = self::shape( $order );
			}
		}
		return array(
			'orders' => $out,
			'note'   => $out ? null : 'This customer has no orders yet.',
		);
	}

	private static function shape( WC_Order $order ) {
		$items = array();
		foreach ( $order->get_items() as $item ) {
			$items[] = array(
				'name' => wp_strip_all_tags( $item->get_name() ),
				'qty'  => (int) $item->get_quantity(),
			);
			if ( count( $items ) >= 15 ) {
				break;
			}
		}
		$created = $order->get_date_created();
		return array(
			'id'              => $order->get_id(),
			'number'          => $order->get_order_number(),
			'status'          => wc_get_order_status_name( $order->get_status() ),
			'date'            => $created ? $created->date( 'Y-m-d' ) : null,
			'total'           => html_entity_decode( wp_strip_all_tags( $order->get_formatted_order_total() ), ENT_QUOTES, 'UTF-8' ),
			'items'           => $items,
			'shipping_method' => wp_strip_all_tags( $order->get_shipping_method() ),
			'payment_method'  => wp_strip_all_tags( $order->get_payment_method_title() ),
			'needs_payment'   => $order->needs_payment(),
		);
	}
}
