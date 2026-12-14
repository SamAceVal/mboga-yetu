// M-PESA through Safaricom Daraja.
//
//   MPESA_MODE=mock     (default) payments succeed at once with fake codes, for development and demos.
//   MPESA_MODE=sandbox  Daraja sandbox (https://sandbox.safaricom.co.ke)
//   MPESA_MODE=live     Daraja production (https://api.safaricom.co.ke)
//
// Collection uses M-PESA Express (STK push): the buyer gets a PIN prompt on their phone.
// Payouts use B2C. Both report back asynchronously to the callback URLs under /api/mpesa/.
//
// Note from the concept paper: holding buyers' money until delivery may need a licensed
// payment partner at scale. Confirm with a lawyer before switching to live mode.

import { randomBytes } from 'node:crypto';
import { toMsisdn } from './db.js';

const env = (k, d) => process.env[k] ?? d;

export function mpesaMode() {
  return env('MPESA_MODE', 'mock');
}

function baseUrl() {
  return mpesaMode() === 'live' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';
}

function mockCode() {
  // Real M-PESA codes are 10 upper-case letters and digits.
  return 'MOCK' + randomBytes(3).toString('hex').toUpperCase();
}

let cachedToken = null;
async function accessToken() {
  if (cachedToken && cachedToken.expires > Date.now()) return cachedToken.value;
  const auth = Buffer.from(`${env('MPESA_CONSUMER_KEY')}:${env('MPESA_CONSUMER_SECRET')}`).toString('base64');
  const res = await fetch(`${baseUrl()}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  if (!res.ok) throw new Error(`Daraja auth failed: ${res.status}`);
  const body = await res.json();
  cachedToken = { value: body.access_token, expires: Date.now() + (Number(body.expires_in) - 60) * 1000 };
  return cachedToken.value;
}

async function darajaPost(path, payload) {
  const res = await fetch(`${baseUrl()}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Daraja ${path} failed: ${res.status} ${body.errorMessage || ''}`.trim());
  return body;
}

function timestamp() {
  const d = new Date(Date.now() + 3 * 3600 * 1000); // Daraja expects Nairobi time
  return d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

/**
 * Ask the buyer to pay. Returns { ref, completed, code }.
 * In mock mode the payment completes immediately; otherwise wait for the STK callback.
 */
export async function requestPayment({ phone, amount, accountRef, description }) {
  if (mpesaMode() === 'mock') return { ref: 'mock-stk-' + randomBytes(4).toString('hex'), completed: true, code: mockCode() };
  const shortcode = env('MPESA_SHORTCODE');
  const ts = timestamp();
  const body = await darajaPost('/mpesa/stkpush/v1/processrequest', {
    BusinessShortCode: shortcode,
    Password: Buffer.from(shortcode + env('MPESA_PASSKEY') + ts).toString('base64'),
    Timestamp: ts,
    // Till numbers (Buy Goods) use CustomerBuyGoodsOnline with PartyB = till; Paybills use CustomerPayBillOnline.
    TransactionType: env('MPESA_TRANSACTION_TYPE', 'CustomerPayBillOnline'),
    Amount: Math.round(amount),
    PartyA: toMsisdn(phone),
    PartyB: env('MPESA_PARTY_B', shortcode),
    PhoneNumber: toMsisdn(phone),
    CallBackURL: `${env('PUBLIC_URL')}/api/mpesa/stk-callback`,
    AccountReference: accountRef.slice(0, 12),
    TransactionDesc: (description || 'Mboga Yetu').slice(0, 13),
  });
  return { ref: body.CheckoutRequestID, completed: false };
}

/** Send money to a farmer, rider or (for refunds) a buyer. Returns { ref, completed, code }. */
export async function sendPayout({ phone, amount, remarks }) {
  if (mpesaMode() === 'mock') return { ref: 'mock-b2c-' + randomBytes(4).toString('hex'), completed: true, code: mockCode() };
  const originator = 'MY-' + randomBytes(8).toString('hex');
  const body = await darajaPost('/mpesa/b2c/v3/paymentrequest', {
    OriginatorConversationID: originator,
    InitiatorName: env('MPESA_INITIATOR_NAME'),
    SecurityCredential: env('MPESA_SECURITY_CREDENTIAL'),
    CommandID: 'BusinessPayment',
    Amount: Math.round(amount),
    PartyA: env('MPESA_B2C_SHORTCODE', env('MPESA_SHORTCODE')),
    PartyB: toMsisdn(phone),
    Remarks: (remarks || 'Mboga Yetu payout').slice(0, 100),
    QueueTimeOutURL: `${env('PUBLIC_URL')}/api/mpesa/b2c-timeout`,
    ResultURL: `${env('PUBLIC_URL')}/api/mpesa/b2c-result`,
    Occasion: '',
  });
  return { ref: body.OriginatorConversationID || originator, completed: false };
}

/** Parse the STK push callback Safaricom POSTs to CallBackURL. */
export function parseStkCallback(body) {
  const cb = body?.Body?.stkCallback;
  if (!cb) return null;
  const items = Object.fromEntries((cb.CallbackMetadata?.Item || []).map((i) => [i.Name, i.Value]));
  return { ref: cb.CheckoutRequestID, ok: cb.ResultCode === 0, code: items.MpesaReceiptNumber, amount: items.Amount, message: cb.ResultDesc };
}

/** Parse the B2C result Safaricom POSTs to ResultURL. */
export function parseB2cResult(body) {
  const r = body?.Result;
  if (!r) return null;
  return { ref: r.OriginatorConversationID, ok: r.ResultCode === 0, code: r.TransactionID, message: r.ResultDesc };
}
