import { Type } from '@google/genai';

/** Executed on the server through the WordPress plugin. */
export const SERVER_TOOLS = new Set(['search_products', 'list_categories', 'get_orders']);
/** Executed in the visitor's browser (their WooCommerce session), read-only. */
export const CLIENT_TOOLS = new Set(['get_cart']);
/** Executed in the browser only after the visitor clicks Confirm. */
export const GATED_TOOLS = new Set(['add_to_cart', 'remove_from_cart']);

export const TOOL_DECLARATIONS = [
  {
    name: 'search_products',
    description:
      'Search the store catalogue. Convert the customer\'s raw wording into structured filters. ' +
      'Use short keywords (product nouns, brand, style), not full sentences. Put colours/sizes/materials in `attributes`.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        keywords: { type: Type.STRING, description: 'Short search terms, e.g. "waterproof jacket".' },
        category: { type: Type.STRING, description: 'Category name if the customer named one, e.g. "Shoes".' },
        min_price: { type: Type.NUMBER, description: 'Minimum price in the store currency.' },
        max_price: { type: Type.NUMBER, description: 'Maximum price in the store currency.' },
        attributes: {
          type: Type.ARRAY,
          description: 'Product attributes such as colour or size.',
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING, description: 'Attribute name, e.g. "color", "size".' },
              value: { type: Type.STRING, description: 'Attribute value, e.g. "black", "M".' },
            },
            required: ['name', 'value'],
          },
        },
        in_stock: { type: Type.BOOLEAN, description: 'Only in-stock items. Defaults to true.' },
        sort: {
          type: Type.STRING,
          enum: ['relevance', 'price_asc', 'price_desc', 'newest', 'popularity', 'rating'],
          description: 'Sort order. Use price_asc for "cheapest", popularity for "best sellers".',
        },
        limit: { type: Type.INTEGER, description: 'How many results (1-8). Default 5.' },
      },
    },
  },
  {
    name: 'list_categories',
    description: 'List the store\'s product categories. Use when the customer wants to browse or you need the exact category name.',
  },
  {
    name: 'get_orders',
    description:
      'Look up the customer\'s orders. Logged-in customers: call with no arguments for their recent orders, or with order_id for one order. ' +
      'Guests must provide both order_id and the billing email.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        order_id: { type: Type.STRING, description: 'Order number, e.g. "1042".' },
        email: { type: Type.STRING, description: 'Billing email (guests only).' },
      },
    },
  },
  {
    name: 'get_cart',
    description: 'Get the contents and total of the customer\'s current shopping cart.',
  },
  {
    name: 'add_to_cart',
    description:
      'Add a product to the cart. The customer is asked to confirm automatically, so do NOT ask "are you sure?" yourself. ' +
      'Use the product id from search results. For variable products pass the chosen variation_id.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        product_id: { type: Type.INTEGER, description: 'Product id from search results.' },
        variation_id: { type: Type.INTEGER, description: 'Variation id, only for products with options.' },
        quantity: { type: Type.INTEGER, description: 'Quantity, default 1.' },
      },
      required: ['product_id'],
    },
  },
  {
    name: 'remove_from_cart',
    description:
      'Remove a product from the cart (or reduce its quantity). The customer is asked to confirm automatically. ' +
      'Call get_cart first if you do not know the product id.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        product_id: { type: Type.INTEGER, description: 'Product id (or variation id) of the cart line.' },
        quantity: { type: Type.INTEGER, description: 'How many to remove. Omit to remove the whole line.' },
      },
      required: ['product_id'],
    },
  },
];
