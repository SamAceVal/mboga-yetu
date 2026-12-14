import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// Defaults copied from the pilot tracker's Settings tab. They are placeholders
// until the pilot sets real values; change them from the admin Settings page.
export const DEFAULT_SETTINGS = {
  commission_rate: '0.10',          // % of farm price added on top
  delivery_fee_vendor: '150',
  delivery_fee_household: '100',
  rider_pay: '100',
  price_rounding: '5',              // round buyer prices up to this step
  payout_mode: 'manual',            // manual | auto (auto sends M-PESA B2C on buyer confirmation)
  week1_start: '2026-12-14',
  target_farmer_gain: '0.15',
  target_buyer_vs_market: '0',
  target_repeat_buyers: '0.4',
  target_spoilage: '0.05',
  target_on_time: '0.9',
};

const DEFAULT_TOWNS = [['EL', 'Eldoret'], ['BO', 'Bomet']];
const DEFAULT_CROPS = [
  ['Sukuma wiki', 'kg'], ['Cabbage', 'head'], ['Tomatoes', 'kg'], ['Onions', 'kg'],
  ['Potatoes', 'kg'], ['Carrots', 'kg'], ['Spinach', 'kg'], ['Managu', 'bunch'],
];

export function openDb(file = process.env.DB_FILE || join(here, '..', 'data', 'mboga.db')) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(readFileSync(join(here, 'schema.sql'), 'utf8'));

  const setDefault = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) setDefault.run(k, v);
  const town = db.prepare('INSERT OR IGNORE INTO towns (code, name) VALUES (?, ?)');
  for (const t of DEFAULT_TOWNS) town.run(...t);
  const crop = db.prepare('INSERT OR IGNORE INTO crops (name, unit) VALUES (?, ?)');
  for (const c of DEFAULT_CROPS) crop.run(...c);

  const bootAdmin = process.env.ADMIN_PHONE;
  if (bootAdmin) {
    db.prepare('INSERT OR IGNORE INTO admins (phone, name) VALUES (?, ?)').run(normalisePhone(bootAdmin), 'Owner');
  }
  return db;
}

export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const s = {};
  for (const r of rows) s[r.key] = r.value;
  return s;
}

export function num(settings, key) {
  return Number(settings[key]);
}

/** Phone numbers are stored as 07XXXXXXXX / 01XXXXXXXX, the pilot's format. */
export function normalisePhone(raw) {
  if (raw == null) return null;
  let p = String(raw).replace(/[\s\-()]/g, '');
  if (p.startsWith('+')) p = p.slice(1);
  if (p.startsWith('254') && p.length === 12) p = '0' + p.slice(3);
  if (/^[17]\d{8}$/.test(p)) p = '0' + p;          // 7XXXXXXXX lost its leading zero in a spreadsheet
  return /^0[17]\d{8}$/.test(p) ? p : null;
}

/** 07XXXXXXXX -> 2547XXXXXXXX, the format Daraja expects. */
export function toMsisdn(phone) {
  return '254' + phone.slice(1);
}

export const now = () => new Date().toISOString();
