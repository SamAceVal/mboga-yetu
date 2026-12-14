// Phone-number login with a one-time code, the same number the pilot uses as the buyer key.
// SMS sending is pluggable: in development the code is returned in the response and logged.

import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { normalisePhone, now } from './db.js';

const SECRET = process.env.AUTH_SECRET || 'dev-only-secret-change-me';
const TOKEN_DAYS = 30;
const devMode = () => (process.env.SMS_MODE || 'dev') === 'dev';

function sign(payload) {
  return createHmac('sha256', SECRET).update(payload).digest('base64url');
}

export function issueToken(phone) {
  const payload = Buffer.from(JSON.stringify({ phone, exp: Date.now() + TOKEN_DAYS * 86400e3 })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = sign(payload);
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
  return data.exp > Date.now() ? data.phone : null;
}

/** Everyone a phone number is in the system as. One person can be, say, both a farmer and a buyer. */
export function rolesFor(db, phone) {
  const roles = {};
  const admin = db.prepare('SELECT name, town FROM admins WHERE phone = ?').get(phone);
  if (admin) roles.admin = { ...admin };
  const farmer = db.prepare('SELECT * FROM farmers WHERE phone = ?').get(phone);
  if (farmer) roles.farmer = { ...farmer };
  const rider = db.prepare('SELECT * FROM riders WHERE phone = ?').get(phone);
  if (rider) roles.rider = { ...rider };
  const buyer = db.prepare('SELECT * FROM buyers WHERE phone = ?').get(phone);
  if (buyer) roles.buyer = { ...buyer };
  return roles;
}

export async function sendOtp(db, rawPhone) {
  const phone = normalisePhone(rawPhone);
  if (!phone) throw httpError(400, 'Enter a Safaricom number like 0712345678');
  const code = String(randomInt(100000, 999999));
  const expires = new Date(Date.now() + 10 * 60e3).toISOString();
  db.prepare('INSERT OR REPLACE INTO otp_codes (phone, code, expires_at, attempts) VALUES (?, ?, ?, 0)').run(phone, code, expires);
  if (devMode()) {
    console.log(`[otp] ${phone}: ${code}`);
    return { phone, dev_code: code };
  }
  // Production: plug in an SMS provider here (e.g. Africa's Talking) using SMS_* env vars.
  throw httpError(501, 'SMS sending is not configured. Set SMS_MODE=dev for testing.');
}

export function verifyOtp(db, rawPhone, code) {
  const phone = normalisePhone(rawPhone);
  const row = phone && db.prepare('SELECT * FROM otp_codes WHERE phone = ?').get(phone);
  if (!row || row.expires_at < now()) throw httpError(400, 'Code expired. Ask for a new one.');
  if (row.attempts >= 5) throw httpError(429, 'Too many tries. Ask for a new code.');
  if (String(code).trim() !== row.code) {
    db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE phone = ?').run(phone);
    throw httpError(400, 'Wrong code');
  }
  db.prepare('DELETE FROM otp_codes WHERE phone = ?').run(phone);
  return { token: issueToken(phone), phone, roles: rolesFor(db, phone) };
}

export function authMiddleware(db) {
  return (req, _res, next) => {
    const h = req.headers.authorization || '';
    const phone = verifyToken(h.startsWith('Bearer ') ? h.slice(7) : null);
    if (phone) {
      req.phone = phone;
      req.roles = rolesFor(db, phone);
    }
    next();
  };
}

export function requireRole(role) {
  return (req, _res, next) => {
    if (!req.phone) return next(httpError(401, 'Please log in'));
    if (role && !req.roles[role]) return next(httpError(403, `Only for ${role}s`));
    next();
  };
}

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
