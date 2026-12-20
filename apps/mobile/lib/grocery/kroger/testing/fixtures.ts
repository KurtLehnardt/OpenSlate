/**
 * Sanitized fixtures shaped like the examples in Kroger's published API documentation. The
 * tokens and ids are made up. No real token, client id or secret is ever put in here.
 */
export const FAKE_CLIENT_ID = 'openslate-test-0123456789abcdef'
export const FAKE_CLIENT_SECRET = 'fake-secret-do-not-use-9f8e7d6c'

/** Step 5 of the customer guide: expires_in is 1800 (30 minutes). */
export const TOKEN_RESPONSE = {
  expires_in: 1800,
  access_token: 'fake-access-token-aaaa',
  token_type: 'bearer',
  refresh_token: 'fake-refresh-token-bbbb',
}

export const REFRESHED_TOKEN_RESPONSE = {
  expires_in: 1800,
  access_token: 'fake-access-token-cccc',
  token_type: 'bearer',
  refresh_token: 'fake-refresh-token-dddd',
}

export const APP_TOKEN_RESPONSE = {
  expires_in: 1800,
  access_token: 'fake-app-token-eeee',
  token_type: 'bearer',
}

export const LOCATIONS_RESPONSE = {
  data: [
    {
      address: { addressLine1: '2900 W. St. Rt. 22 & 3', addressLine2: '', city: 'Maineville', county: 'WARREN COUNTY', state: 'OH', zipCode: '45039' },
      chain: 'KROGER',
      phone: '5551234567',
      geolocation: { latLng: '39.3110881,-84.2751167', latitude: 39.3110881, longitude: -84.2751167 },
      locationId: '01400376',
      storeNumber: '00376',
      divisionNumber: '014',
      name: 'Kroger Landen',
    },
    {
      address: { addressLine1: '1 Example Way', city: 'Mason', state: 'OH', zipCode: '45040' },
      chain: 'KROGER',
      locationId: '01400943',
      name: 'Kroger Mason',
    },
  ],
  meta: { pagination: { total: 2, start: 0, limit: 10 } },
}

function product(over: Record<string, unknown>) {
  return {
    productId: '0001111041700',
    productPageURI: '/p/kroger-2-reduced-fat-milk/0001111041700',
    aisleLocations: [],
    brand: 'Kroger',
    categories: ['Dairy'],
    description: 'Kroger 2% Reduced Fat Milk',
    retstrictions: { maximumOrderQuantity: 10, minimumOrderQuantity: 1 },
    items: [
      {
        itemId: '0001111041700',
        inventory: { stockLevel: 'HIGH' },
        fulfillment: { curbside: true, delivery: true, instore: true, shiptohome: false },
        price: { regular: 1.99, promo: 1.59 },
        size: '1 gal',
        soldBy: 'unit',
      },
    ],
    images: [
      { id: 'front', perspective: 'front', default: true, sizes: [{ id: 'm', size: 'medium', url: ' https://www.kroger.com/product/images/medium/front/0001111041700' }] },
    ],
    upc: '0001111041700',
    ...over,
  }
}

export const PRODUCTS_RESPONSE = {
  data: [
    product({}),
    product({
      productId: '0001111042210',
      upc: '0001111042210',
      description: 'Kroger Sweet Acidophilus Low Fat Milk',
      items: [{ itemId: '0001111042210', inventory: { stockLevel: 'TEMPORARILY_OUT_OF_STOCK' }, price: { regular: 2.49 }, size: '0.5 gal' }],
    }),
    product({ productId: '0001111060903', upc: '0001111060903', description: 'Simple Truth Organic Whole Milk', brand: 'Simple Truth', items: [{ itemId: 'x', size: '1 gal' }], images: [] }),
    product({ productId: '0001111099999', upc: '0001111099999', description: 'Chocolate Syrup', brand: 'Hershey', items: [{ itemId: 'y', price: { regular: 3.5 }, size: '24 oz' }] }),
  ],
  meta: { pagination: { total: 4, start: 1, limit: 10 } },
}

export const API_ERROR_403 = { errors: { timestamp: 1568391692365, code: 'Forbidden', reason: 'missing required scopes' } }
export const AUTH_ERROR_INVALID_TOKEN = { error: 'invalid_token', error_description: 'The access token is invalid or has expired' }
export const AUTH_ERROR_INVALID_GRANT = { error: 'invalid_grant', error_description: 'The refresh token is invalid' }
