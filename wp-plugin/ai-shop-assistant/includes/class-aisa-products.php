<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Catalogue access. The assistant sends structured filters; we translate them into a parameterised WP_Query.
 * No SQL ever comes from the model.
 */
class AISA_Products {

	private static function body( WP_REST_Request $req ) {
		$p = $req->get_json_params();
		return is_array( $p ) ? $p : array();
	}

	private static function money( $amount ) {
		return html_entity_decode( wp_strip_all_tags( wc_price( $amount ) ), ENT_QUOTES, 'UTF-8' );
	}

	/* ------------------------------------------------------------ search */

	public static function search( WP_REST_Request $req ) {
		$p        = self::body( $req );
		$limit    = max( 1, min( 10, (int) ( $p['limit'] ?? 5 ) ) );
		$keywords = trim( sanitize_text_field( $p['keywords'] ?? '' ) );

		$res = self::run_query( $p, $keywords, $limit );

		// Multi-word searches are AND-ed by WordPress; if nothing matched, rank by how many single words hit.
		if ( empty( $res['ids'] ) && '' !== $keywords ) {
			$words = preg_split( '/\s+/u', $keywords, -1, PREG_SPLIT_NO_EMPTY );
			if ( count( $words ) > 1 ) {
				$res = self::fallback_words( $p, $words, $limit );
			}
		}

		$products = array();
		foreach ( $res['ids'] as $id ) {
			$product = wc_get_product( $id );
			if ( $product && $product->is_visible() ) {
				$products[] = self::card( $product );
			}
		}
		return array(
			'total'    => $res['total'],
			'products' => $products,
		);
	}

	private static function run_query( array $p, $search, $limit ) {
		$tax = array(
			'relation' => 'AND',
			array(
				'taxonomy' => 'product_visibility',
				'field'    => 'name',
				'terms'    => array( 'exclude-from-search' ),
				'operator' => 'NOT IN',
			),
		);
		$meta = array( 'relation' => 'AND' );

		// Category: resolve the customer's wording to real terms; ignore it if nothing matches.
		$cat = trim( sanitize_text_field( $p['category'] ?? '' ) );
		if ( '' !== $cat ) {
			$ids = get_terms(
				array(
					'taxonomy'   => 'product_cat',
					'search'     => $cat,
					'hide_empty' => true,
					'fields'     => 'ids',
					'number'     => 5,
				)
			);
			if ( ! is_wp_error( $ids ) && $ids ) {
				$tax[] = array(
					'taxonomy'         => 'product_cat',
					'field'            => 'term_id',
					'terms'            => $ids,
					'include_children' => true,
				);
			}
		}

		// Attributes (colour, size, ...): soft filters, skipped when the attribute/value does not exist.
		foreach ( (array) ( $p['attributes'] ?? array() ) as $a ) {
			$name = sanitize_title( $a['name'] ?? '' );
			$val  = sanitize_text_field( $a['value'] ?? '' );
			if ( '' === $name || '' === $val || ! taxonomy_exists( 'pa_' . $name ) ) {
				continue;
			}
			$slugs = get_terms(
				array(
					'taxonomy'   => 'pa_' . $name,
					'search'     => $val,
					'hide_empty' => true,
					'fields'     => 'slugs',
					'number'     => 5,
				)
			);
			if ( ! is_wp_error( $slugs ) && $slugs ) {
				$tax[] = array(
					'taxonomy' => 'pa_' . $name,
					'field'    => 'slug',
					'terms'    => $slugs,
				);
			}
		}

		if ( ! array_key_exists( 'in_stock', $p ) || false !== $p['in_stock'] ) {
			$meta[] = array(
				'key'     => '_stock_status',
				'value'   => array( 'instock', 'onbackorder' ),
				'compare' => 'IN',
			);
		}

		$min = isset( $p['min_price'] ) && is_numeric( $p['min_price'] ) ? (float) $p['min_price'] : null;
		$max = isset( $p['max_price'] ) && is_numeric( $p['max_price'] ) ? (float) $p['max_price'] : null;
		if ( null !== $min && null !== $max ) {
			$meta[] = array( 'key' => '_price', 'value' => array( $min, $max ), 'compare' => 'BETWEEN', 'type' => 'NUMERIC' );
		} elseif ( null !== $min ) {
			$meta[] = array( 'key' => '_price', 'value' => $min, 'compare' => '>=', 'type' => 'NUMERIC' );
		} elseif ( null !== $max ) {
			$meta[] = array( 'key' => '_price', 'value' => $max, 'compare' => '<=', 'type' => 'NUMERIC' );
		}

		$args = array(
			'post_type'           => 'product',
			'post_status'         => 'publish',
			'posts_per_page'      => $limit,
			'fields'              => 'ids',
			'ignore_sticky_posts' => true,
			'tax_query'           => $tax, // phpcs:ignore WordPress.DB.SlowDBQuery
			'meta_query'          => $meta, // phpcs:ignore WordPress.DB.SlowDBQuery
		);
		if ( '' !== $search ) {
			$args['s'] = $search;
		}

		switch ( sanitize_key( $p['sort'] ?? 'relevance' ) ) {
			case 'price_asc':
				$args['meta_key'] = '_price'; // phpcs:ignore WordPress.DB.SlowDBQuery
				$args['orderby']  = 'meta_value_num';
				$args['order']    = 'ASC';
				break;
			case 'price_desc':
				$args['meta_key'] = '_price'; // phpcs:ignore WordPress.DB.SlowDBQuery
				$args['orderby']  = 'meta_value_num';
				$args['order']    = 'DESC';
				break;
			case 'popularity':
				$args['meta_key'] = 'total_sales'; // phpcs:ignore WordPress.DB.SlowDBQuery
				$args['orderby']  = 'meta_value_num';
				$args['order']    = 'DESC';
				break;
			case 'rating':
				$args['meta_key'] = '_wc_average_rating'; // phpcs:ignore WordPress.DB.SlowDBQuery
				$args['orderby']  = 'meta_value_num';
				$args['order']    = 'DESC';
				break;
			case 'newest':
				$args['orderby'] = 'date';
				$args['order']   = 'DESC';
				break;
			default:
				if ( '' === $search ) {
					$args['orderby'] = 'date';
					$args['order']   = 'DESC';
				}
		}

		$q = new WP_Query( $args );
		return array(
			'ids'   => array_map( 'intval', $q->posts ),
			'total' => (int) $q->found_posts,
		);
	}

	private static function fallback_words( array $p, array $words, $limit ) {
		$words = array_slice(
			array_values(
				array_filter(
					$words,
					function ( $w ) {
						return mb_strlen( $w ) >= 3;
					}
				)
			),
			0,
			5
		);
		$score = array();
		foreach ( $words as $w ) {
			$r = self::run_query( $p, $w, 20 );
			foreach ( $r['ids'] as $id ) {
				$score[ $id ] = ( $score[ $id ] ?? 0 ) + 1;
			}
		}
		arsort( $score );
		return array(
			'ids'   => array_slice( array_keys( $score ), 0, $limit ),
			'total' => count( $score ),
		);
	}

	/* ------------------------------------------------------------ categories */

	public static function categories() {
		$terms = get_terms(
			array(
				'taxonomy'   => 'product_cat',
				'hide_empty' => true,
				'number'     => 60,
				'orderby'    => 'count',
				'order'      => 'DESC',
			)
		);
		$out = array();
		if ( ! is_wp_error( $terms ) ) {
			foreach ( $terms as $t ) {
				if ( 'uncategorized' === $t->slug ) {
					continue;
				}
				$out[] = array(
					'name'  => wp_strip_all_tags( $t->name ),
					'slug'  => $t->slug,
					'count' => (int) $t->count,
				);
			}
		}
		return array( 'categories' => $out );
	}

	/* ------------------------------------------------------------ lookup (used to build the confirmation card) */

	public static function lookup( WP_REST_Request $req ) {
		$p   = self::body( $req );
		$pid = (int) ( $p['product_id'] ?? 0 );
		$vid = (int) ( $p['variation_id'] ?? 0 );

		$product = $pid ? wc_get_product( $pid ) : null;
		// The model sometimes passes a variation id as product_id.
		if ( $product && $product->is_type( 'variation' ) ) {
			$vid     = $product->get_id();
			$pid     = $product->get_parent_id();
			$product = wc_get_product( $pid );
		}
		if ( ! $product || 'publish' !== $product->get_status() ) {
			return array( 'found' => false );
		}

		if ( $product->is_type( 'variable' ) && ! $vid ) {
			return array(
				'found'           => true,
				'needs_variation' => true,
				'name'            => wp_strip_all_tags( $product->get_name() ),
				'variations'      => self::variations( $product ),
			);
		}

		$target = $product;
		$name   = $product->get_name();
		if ( $vid ) {
			$variation = wc_get_product( $vid );
			if ( ! $variation || ! $variation->is_type( 'variation' ) || (int) $variation->get_parent_id() !== $pid ) {
				return array( 'found' => false );
			}
			$target = $variation;
			$name  .= ' (' . self::variation_label( $variation ) . ')';
		}

		$image_id = $target->get_image_id() ? $target->get_image_id() : $product->get_image_id();
		$image    = $image_id ? wp_get_attachment_image_url( $image_id, 'woocommerce_thumbnail' ) : null;
		$max_qty  = ( $target->managing_stock() && ! $target->backorders_allowed() ) ? (int) $target->get_stock_quantity() : 0;

		return array(
			'found'        => true,
			'product_id'   => $pid,
			'variation_id' => $vid,
			'name'         => wp_strip_all_tags( $name ),
			'price'        => self::money( wc_get_price_to_display( $target ) ),
			'image'        => $image ? $image : null,
			'in_stock'     => $target->is_in_stock(),
			'purchasable'  => $target->is_purchasable(),
			'max_qty'      => $max_qty,
		);
	}

	/* ------------------------------------------------------------ shaping */

	private static function variation_label( $variation ) {
		return wp_strip_all_tags( wc_get_formatted_variation( $variation, true, true, false ) );
	}

	private static function variations( $product, $max = 12 ) {
		$out = array();
		foreach ( $product->get_children() as $child_id ) {
			$v = wc_get_product( $child_id );
			if ( ! $v || ! $v->is_type( 'variation' ) || ! $v->variation_is_visible() ) {
				continue;
			}
			$out[] = array(
				'id'       => $v->get_id(),
				'label'    => self::variation_label( $v ),
				'price'    => self::money( wc_get_price_to_display( $v ) ),
				'in_stock' => $v->is_in_stock(),
			);
			if ( count( $out ) >= $max ) {
				break;
			}
		}
		return $out;
	}

	private static function card( $product ) {
		$id     = $product->get_id();
		$img_id = $product->get_image_id();
		$image  = $img_id ? wp_get_attachment_image_url( $img_id, 'woocommerce_thumbnail' ) : null;
		$cats   = wp_get_post_terms( $id, 'product_cat', array( 'fields' => 'names' ) );
		$desc   = $product->get_short_description() ? $product->get_short_description() : $product->get_description();

		$out = array(
			'id'          => $id,
			'name'        => wp_strip_all_tags( $product->get_name() ),
			'type'        => $product->get_type(),
			'price'       => self::money( wc_get_price_to_display( $product ) ),
			'on_sale'     => $product->is_on_sale(),
			'in_stock'    => $product->is_in_stock(),
			'purchasable' => $product->is_purchasable(),
			'url'         => get_permalink( $id ),
			'image'       => $image ? $image : null,
			'categories'  => is_wp_error( $cats ) ? array() : array_map( 'wp_strip_all_tags', $cats ),
			'rating'      => (float) $product->get_average_rating(),
			'summary'     => wp_trim_words( wp_strip_all_tags( strip_shortcodes( $desc ) ), 28 ),
		);
		if ( $product->is_type( 'variable' ) ) {
			$out['variations'] = self::variations( $product );
		}
		return $out;
	}
}
