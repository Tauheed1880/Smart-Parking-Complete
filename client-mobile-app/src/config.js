import { Platform } from 'react-native';

/**
 * App Configuration
 *
 * Automatically picks the right FastAPI Base URL:
 * - Web browser (`Platform.OS === 'web'`): http://localhost:8000
 * - Physical phone in Expo Go: http://192.168.100.11:8000
 */
export const API_BASE_URL =
  Platform.OS === 'web'
    ? 'http://localhost:8000'
    : 'http://192.168.100.11:8000';

export const REQUEST_TIMEOUT_MS = 15000;

export const CURRENCY_LABEL = 'Rs.';

/**
 * Headers/body expected by the existing FastAPI `/api/fees/{fee_id}/pay`
 * demo payment endpoint (see `app/routes/parking.py` and `static/js/app.js`).
 */
export const PAYMENT_DEMO_HEADERS = {
  'Content-Type': 'application/json',
  'X-Admin-Action': 'demo-admin',
};

export const PAYMENT_DEMO_PAYLOAD = {
  action: 'demo_admin_settlement',
  admin_token: 'demo-admin-override',
};
