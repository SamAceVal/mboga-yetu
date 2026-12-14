// Fills an empty database with made-up demo people and tomorrow's price list, so every view can be tried.
// All names and numbers are fictional. Do not run this against the real database.
import { openDb, getSettings } from '../src/db.js';
import { buyerPrice } from '../src/pricing.js';

const db = openDb();
const s = getSettings(db);
const tomorrow = new Date(Date.now() + 27 * 3600e3).toISOString().slice(0, 10);

const run = (sql, ...a) => db.prepare(sql).run(...a);
run(`INSERT OR IGNORE INTO admins (phone, name) VALUES ('0700000001', 'Demo owner')`);
run(`INSERT OR IGNORE INTO admins (phone, name, town) VALUES ('0700000002', 'Demo Eldoret helper', 'EL')`);
const farmers = [
  ['F-EL-01', 'Demo Farmer Chebet', '0711000001', 'EL', 'Kapseret'],
  ['F-EL-02', 'Demo Farmer Kiprop', '0711000002', 'EL', 'Moiben'],
  ['F-BO-01', 'Demo Farmer Langat', '0711000003', 'BO', 'Silibwet'],
];
for (const f of farmers) run('INSERT OR IGNORE INTO farmers (farmer_id, name, phone, town, farm_location) VALUES (?,?,?,?,?)', ...f);
run(`INSERT OR IGNORE INTO riders (rider_id, name, phone, town) VALUES ('R-EL-01', 'Demo Rider Otieno', '0722000001', 'EL')`);
run(`INSERT OR IGNORE INTO riders (rider_id, name, phone, town) VALUES ('R-BO-01', 'Demo Rider Koech', '0722000002', 'BO')`);
run(`INSERT OR IGNORE INTO buyers (buyer_id, name, phone, town, buyer_type, location, joined, source) VALUES ('B-EL-001', 'Demo Mama Mboga', '0733000001', 'EL', 'Vendor', 'Langas market', date('now'), 'Demo')`);
run(`INSERT OR IGNORE INTO buyers (buyer_id, name, phone, town, buyer_type, location, joined, source) VALUES ('B-EL-002', 'Demo Household', '0733000002', 'EL', 'Household', 'Elgon View', date('now'), 'Demo')`);

const list = [
  ['F-EL-01', 'EL', 'Sukuma wiki', 'kg', 40, 25, 20, 50],
  ['F-EL-01', 'EL', 'Cabbage', 'head', 60, 30, 25, 60],
  ['F-EL-02', 'EL', 'Tomatoes', 'kg', 80, 60, 50, 100],
  ['F-EL-02', 'EL', 'Potatoes', 'kg', 200, 35, 30, 60],
  ['F-BO-01', 'BO', 'Sukuma wiki', 'kg', 30, 25, 20, 50],
];
for (const [f, town, crop, unit, qty, farm, broker, market] of list) {
  const bp = buyerPrice(farm, s);
  run(`INSERT OR IGNORE INTO daily_prices (date, town, crop, unit, farmer_id, qty_available, harvest_date, farm_price, commission, buyer_price, broker_price, market_price)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, tomorrow, town, crop, unit, f, qty, tomorrow, farm, bp - farm, bp, broker, market);
}
console.log(`Demo data ready for ${tomorrow}. Log in with:
  owner 0700000001, Eldoret helper 0700000002, farmer 0711000001, rider 0722000001,
  vendor 0733000001, household 0733000002 (codes print in the server log in dev mode)`);
