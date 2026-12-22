<?php
/**
 * Signing helpers. Deliberately free of WordPress calls so they can be unit-tested with plain PHP.
 * Mirrors server/src/services/crypto.js.
 */
if ( ! defined( 'ABSPATH' ) && ! defined( 'AISA_TESTING' ) ) {
	exit;
}

class AISA_Crypto {

	public static function b64url_encode( $raw ) {
		return rtrim( strtr( base64_encode( $raw ), '+/', '-_' ), '=' );
	}

	public static function b64url_decode( $str ) {
		$rem = strlen( $str ) % 4;
		if ( $rem ) {
			$str .= str_repeat( '=', 4 - $rem );
		}
		return base64_decode( strtr( $str, '-_', '+/' ) );
	}

	/** HS256 JWT the backend verifies with this site's secret. */
	public static function mint_jwt( $secret, array $claims ) {
		$head = self::b64url_encode( wp_json_encode_safe( array( 'alg' => 'HS256', 'typ' => 'JWT' ) ) );
		$body = self::b64url_encode( wp_json_encode_safe( $claims ) );
		$sig  = self::b64url_encode( hash_hmac( 'sha256', $head . '.' . $body, $secret, true ) );
		return $head . '.' . $body . '.' . $sig;
	}

	/** Signature the backend puts on every request to this site. */
	public static function request_signature( $secret, $ts, $nonce, $method, $route, $body ) {
		$base = implode( "\n", array( $ts, $nonce, strtoupper( $method ), $route, hash( 'sha256', (string) $body ) ) );
		return hash_hmac( 'sha256', $base, $secret );
	}

	/**
	 * Verifies a cart-change grant issued by the backend after the customer clicked Confirm.
	 * Returns array( 'ok' => bool, 'error' => string, 'payload' => array ).
	 */
	public static function verify_grant( $secret, $grant, $site_id, $uid ) {
		$fail  = function ( $why ) {
			return array( 'ok' => false, 'error' => $why, 'payload' => array() );
		};
		$parts = explode( '.', (string) $grant );
		if ( 2 !== count( $parts ) ) {
			return $fail( 'malformed' );
		}
		$expected = self::b64url_encode( hash_hmac( 'sha256', $parts[0], $secret, true ) );
		if ( ! hash_equals( $expected, $parts[1] ) ) {
			return $fail( 'bad_signature' );
		}
		$payload = json_decode( self::b64url_decode( $parts[0] ), true );
		if ( ! is_array( $payload ) ) {
			return $fail( 'malformed' );
		}
		if ( (int) ( $payload['exp'] ?? 0 ) < time() ) {
			return $fail( 'expired' );
		}
		if ( (string) ( $payload['sid'] ?? '' ) !== (string) $site_id ) {
			return $fail( 'wrong_site' );
		}
		if ( (int) ( $payload['uid'] ?? -1 ) !== (int) $uid ) {
			return $fail( 'wrong_user' );
		}
		return array( 'ok' => true, 'error' => '', 'payload' => $payload );
	}
}

/** json_encode that also works outside WordPress (tests). */
function wp_json_encode_safe( $data ) {
	return function_exists( 'wp_json_encode' ) ? wp_json_encode( $data ) : json_encode( $data );
}
