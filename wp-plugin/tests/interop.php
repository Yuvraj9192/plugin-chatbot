<?php
// Test helper: lets the Node test suite check that PHP and Node agree on signatures. Not shipped in the plugin zip.
define( 'AISA_TESTING', true );
require __DIR__ . '/../ai-shop-assistant/includes/class-aisa-crypto.php';

$in = json_decode( stream_get_contents( STDIN ), true );
switch ( $in['op'] ) {
	case 'sig':
		echo AISA_Crypto::request_signature( $in['secret'], $in['ts'], $in['nonce'], $in['method'], $in['route'], $in['body'] );
		break;
	case 'jwt':
		echo AISA_Crypto::mint_jwt( $in['secret'], $in['claims'] );
		break;
	case 'grant':
		echo json_encode( AISA_Crypto::verify_grant( $in['secret'], $in['grant'], $in['sid'], $in['uid'] ) );
		break;
}
