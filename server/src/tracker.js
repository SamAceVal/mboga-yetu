// Two-way bridge with the pilot tracker (tools/pilot-tracker.xlsx), so the WhatsApp pilot and the
// app can run side by side: import the tracker's tabs saved as CSV, and export the app's records
// back in exactly the tracker's columns.

import { parseCsv, toCsv } from './csv.js';
import { getSettings, normalisePhone, now, num, tx } from './db.js';
import { buyerPrice } from './pricing.js';
import { httpError } from './auth.js';

export const TABS = ['buyers', 'farmers', 'riders', 'price-list', 'orders'];

const HEADERS = {
  buyers: ['Buyer ID', 'Name', 'Phone', 'Town', 'Buyer type', 'Location / landmark', 'Joined', 'How we found them', 'Orders', 'Repeat buyer?', 'Total spent (KSh)', 'Notes'],
  farmers: ['Farmer ID', 'Name', 'M-PESA phone', 'Town', 'Farm location', 'Crops', 'Order lines', 'Payout owed now (KSh)', 'Paid out so far (KSh)', 'Notes'],
  riders: ['Rider ID', 'Name', 'M-PESA phone', 'Town', 'Deliveries', 'Pay owed now (KSh)', 'Paid out so far (KSh)', 'Notes'],
  'price-list': ['Date', 'Town', 'Crop', 'Unit', 'Farmer ID', 'Qty available', 'Harvest date', 'Farm price / unit (KSh)', 'Mboga Yetu commission / unit (KSh)', 'Buyer price / unit (KSh)', 'Broker farm-gate price / unit (KSh)', 'Town market price / unit (KSh)', 'Farmer gain vs broker', 'Buyer price vs market', 'Notes'],
  orders: ['Order ID', 'Line #', 'Date', 'Town', 'Pilot week', 'Delivery method', 'Buyer name', 'Buyer phone', 'Buyer type', 'Crop', 'Farmer ID', 'Qty', 'Unit', 'Farm price / unit (KSh)', 'Buyer price / unit (KSh)', 'Produce total (KSh)', 'Delivery fee (KSh)', 'Total charged (KSh)', 'Buyer M-PESA code', 'Status', 'Farmer payout (KSh)', 'Rider pay (KSh)', 'Refund (KSh)', 'Mboga Yetu earns (KSh)', 'Rider ID', 'Promised by (time)', 'Delivered at (time)', 'On time?', 'Qty rejected / spoiled', 'Problem'],
};

function townCode(db, v) {
  const t = db.prepare('SELECT code FROM towns WHERE code = ? OR lower(name) = lower(?)').get(v, v);
  if (!t) throw httpError(400, `Unknown town "${v}"`);
  return t.code;
}
const townName = (db, code) => db.prepare('SELECT name FROM towns WHERE code = ?').get(code)?.name ?? code;

/** Accepts 2026-12-28, 28/12/2026 and Excel serial numbers. */
export function isoDate(v) {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const m = v.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (/^\d{5}(\.\d+)?$/.test(v)) return new Date(Math.round((Number(v) - 25569) * 86400e3)).toISOString().slice(0, 10);
  throw httpError(400, `Can't read the date "${v}"`);
}
const n = (v) => (v === '' || v == null ? null : Number(String(v).replace(/,/g, '')));
const isExample = (r) => Object.values(r).some((v) => /^EXAMPLE/i.test(v));
function phoneOrFail(v, what) {
  const p = normalisePhone(v);
  if (!p) throw httpError(400, `${what}: "${v}" is not a phone number like 07XXXXXXXX`);
  return p;
}
function hhmm(v) {
  if (!v) return null;
  const m = String(v).match(/(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}

export function importTab(db, tab, csvText) {
  const rows = parseCsv(csvText).filter((r) => !isExample(r) && Object.values(r).some(Boolean));
  const settings = getSettings(db);
  return tx(db, () => {
    let count = 0;
    if (tab === 'buyers') {
      const st = db.prepare(`INSERT INTO buyers (buyer_id, name, phone, town, buyer_type, location, joined, source, notes) VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(buyer_id) DO UPDATE SET name=excluded.name, phone=excluded.phone, town=excluded.town, buyer_type=excluded.buyer_type,
        location=excluded.location, joined=excluded.joined, source=excluded.source, notes=excluded.notes`);
      for (const r of rows) {
        if (!r['Buyer ID']) continue;
        st.run(r['Buyer ID'], r['Name'], phoneOrFail(r['Phone'], r['Buyer ID']), townCode(db, r['Town']), r['Buyer type'], r['Location / landmark'] || null, isoDate(r['Joined']), r['How we found them'] || null, r['Notes'] || null);
        count++;
      }
    } else if (tab === 'farmers') {
      const st = db.prepare(`INSERT INTO farmers (farmer_id, name, phone, town, farm_location, crops, notes) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(farmer_id) DO UPDATE SET name=excluded.name, phone=excluded.phone, town=excluded.town, farm_location=excluded.farm_location, crops=excluded.crops, notes=excluded.notes`);
      for (const r of rows) {
        if (!r['Farmer ID']) continue;
        st.run(r['Farmer ID'], r['Name'], phoneOrFail(r['M-PESA phone'], r['Farmer ID']), townCode(db, r['Town']), r['Farm location'] || null, r['Crops'] || null, r['Notes'] || null);
        count++;
      }
    } else if (tab === 'riders') {
      const st = db.prepare(`INSERT INTO riders (rider_id, name, phone, town, notes) VALUES (?,?,?,?,?)
        ON CONFLICT(rider_id) DO UPDATE SET name=excluded.name, phone=excluded.phone, town=excluded.town, notes=excluded.notes`);
      for (const r of rows) {
        if (!r['Rider ID']) continue;
        st.run(r['Rider ID'], r['Name'], phoneOrFail(r['M-PESA phone'], r['Rider ID']), townCode(db, r['Town']), r['Notes'] || null);
        count++;
      }
    } else if (tab === 'price-list') {
      const st = db.prepare(`INSERT INTO daily_prices (date, town, crop, unit, farmer_id, qty_available, harvest_date, farm_price, commission, buyer_price, broker_price, market_price, notes)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(date, town, crop, farmer_id) DO UPDATE SET unit=excluded.unit, qty_available=excluded.qty_available, harvest_date=excluded.harvest_date,
        farm_price=excluded.farm_price, commission=excluded.commission, buyer_price=excluded.buyer_price, broker_price=excluded.broker_price,
        market_price=excluded.market_price, notes=excluded.notes`);
      for (const r of rows) {
        if (!r['Date'] || !r['Farmer ID']) continue;
        const farm = n(r['Farm price / unit (KSh)']);
        const buyer = n(r['Buyer price / unit (KSh)']) ?? buyerPrice(farm, settings);
        db.prepare('INSERT OR IGNORE INTO crops (name, unit) VALUES (?, ?)').run(r['Crop'], r['Unit'] || 'kg');
        st.run(isoDate(r['Date']), townCode(db, r['Town']), r['Crop'], r['Unit'] || 'kg', r['Farmer ID'], n(r['Qty available']) ?? 0, isoDate(r['Harvest date']), farm, buyer - farm, buyer, n(r['Broker farm-gate price / unit (KSh)']), n(r['Town market price / unit (KSh)']), r['Notes'] || null);
        count++;
      }
    } else if (tab === 'orders') {
      const byOrder = new Map();
      for (const r of rows) {
        if (!r['Order ID']) continue;
        if (!byOrder.has(r['Order ID'])) byOrder.set(r['Order ID'], []);
        byOrder.get(r['Order ID']).push(r);
      }
      for (const [orderId, lines] of byOrder) {
        lines.sort((a, b) => n(a['Line #']) - n(b['Line #']));
        const h = lines.find((l) => n(l['Line #']) === 1) || lines[0];
        const phone = phoneOrFail(h['Buyer phone'], orderId);
        const town = townCode(db, h['Town']);
        if (!db.prepare('SELECT 1 FROM buyers WHERE phone = ?').get(phone)) {
          throw httpError(400, `${orderId}: buyer ${phone} is not on the Buyers tab. Import Buyers first.`);
        }
        const produce = lines.reduce((a, l) => a + n(l['Qty']) * n(l['Buyer price / unit (KSh)']), 0);
        const fee = n(h['Delivery fee (KSh)']) ?? 0;
        const total = n(h['Total charged (KSh)']) ?? produce + fee;
        const refund = lines.reduce((a, l) => a + (n(l['Refund (KSh)']) || 0), 0);
        const delivered = hhmm(h['Delivered at (time)']);
        const date = isoDate(h['Date']);
        const t = now();
        db.prepare('DELETE FROM order_items WHERE order_id = ?').run(orderId);
        db.prepare(`INSERT INTO orders (order_id, date, town, delivery_method, buyer_phone, buyer_type, produce_total, delivery_fee, total_charged,
            mpesa_code, status, rider_id, rider_pay, refund, promised_by, delivered_at, problem, channel, created_at, updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'whatsapp',?,?)
          ON CONFLICT(order_id) DO UPDATE SET date=excluded.date, town=excluded.town, delivery_method=excluded.delivery_method, buyer_phone=excluded.buyer_phone,
          buyer_type=excluded.buyer_type, produce_total=excluded.produce_total, delivery_fee=excluded.delivery_fee, total_charged=excluded.total_charged,
          mpesa_code=excluded.mpesa_code, status=excluded.status, rider_id=excluded.rider_id, rider_pay=excluded.rider_pay, refund=excluded.refund,
          promised_by=excluded.promised_by, delivered_at=excluded.delivered_at, problem=excluded.problem, updated_at=excluded.updated_at`).run(
          orderId, date, town, h['Delivery method'] || 'Farm-to-buyer', phone, h['Buyer type'], produce, fee, total,
          h['Buyer M-PESA code'] || null, h['Status'] || 'Ordered', h['Rider ID'] || null,
          lines.reduce((a, l) => a + (n(l['Rider pay (KSh)']) || 0), 0), refund, hhmm(h['Promised by (time)']),
          delivered ? `${date}T${delivered}:00+03:00` : null, h['Problem'] && h['Problem'] !== 'None' ? h['Problem'] : null, t, t,
        );
        const ins = db.prepare(`INSERT INTO order_items (order_id, line_no, crop, farmer_id, qty, unit, farm_price, buyer_price, qty_rejected, farmer_confirmed_at)
          VALUES (?,?,?,?,?,?,?,?,?,?)`);
        lines.forEach((l, i) => ins.run(orderId, n(l['Line #']) || i + 1, l['Crop'], l['Farmer ID'], n(l['Qty']), l['Unit'] || 'kg', n(l['Farm price / unit (KSh)']), n(l['Buyer price / unit (KSh)']), n(l['Qty rejected / spoiled']) || 0, null));
        count++;
      }
    } else {
      throw httpError(404, `Unknown tab ${tab}`);
    }
    return { tab, imported: count };
  });
}

function weekOf(date, settings) {
  const start = new Date(settings.week1_start + 'T00:00:00Z');
  return Math.floor((new Date(date + 'T00:00:00Z') - start) / (7 * 86400e3)) + 1;
}
const timeOf = (iso) => (iso ? new Date(new Date(iso).getTime() + 3 * 3600e3).toISOString().slice(11, 16) : '');

export function exportTab(db, tab) {
  const settings = getSettings(db);
  let rows = [];
  if (tab === 'buyers') {
    rows = db.prepare(`SELECT b.*, (SELECT COUNT(*) FROM orders o WHERE o.buyer_phone = b.phone) AS orders,
        (SELECT COALESCE(SUM(total_charged),0) FROM orders o WHERE o.buyer_phone = b.phone) AS spent FROM buyers b ORDER BY buyer_id`).all()
      .map((b) => [b.buyer_id, b.name, b.phone, townName(db, b.town), b.buyer_type, b.location, b.joined, b.source, b.orders, b.orders >= 2 ? 'Yes' : 'No', b.spent, b.notes]);
  } else if (tab === 'farmers') {
    rows = db.prepare('SELECT * FROM farmers ORDER BY farmer_id').all().map((f) => {
      const lines = db.prepare('SELECT COUNT(*) AS n FROM order_items WHERE farmer_id = ?').get(f.farmer_id).n;
      const owed = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE kind='payout_farmer' AND party_id=? AND status!='completed'`).get(f.farmer_id).s;
      const paid = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE kind='payout_farmer' AND party_id=? AND status='completed'`).get(f.farmer_id).s;
      return [f.farmer_id, f.name, f.phone, townName(db, f.town), f.farm_location, f.crops, lines, owed, paid, f.notes];
    });
  } else if (tab === 'riders') {
    rows = db.prepare('SELECT * FROM riders ORDER BY rider_id').all().map((r) => {
      const trips = db.prepare(`SELECT COUNT(*) AS n FROM orders WHERE rider_id = ? AND delivered_at IS NOT NULL`).get(r.rider_id).n;
      const owed = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE kind='payout_rider' AND party_id=? AND status!='completed'`).get(r.rider_id).s;
      const paid = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE kind='payout_rider' AND party_id=? AND status='completed'`).get(r.rider_id).s;
      return [r.rider_id, r.name, r.phone, townName(db, r.town), trips, owed, paid, r.notes];
    });
  } else if (tab === 'price-list') {
    rows = db.prepare('SELECT * FROM daily_prices ORDER BY date, town, crop, farmer_id').all().map((p) => [
      p.date, townName(db, p.town), p.crop, p.unit, p.farmer_id, p.qty_available, p.harvest_date, p.farm_price, p.commission, p.buyer_price,
      p.broker_price, p.market_price, p.broker_price ? +(p.farm_price / p.broker_price - 1).toFixed(3) : '',
      p.market_price ? +(p.buyer_price / p.market_price - 1).toFixed(3) : '', p.notes]);
  } else if (tab === 'orders') {
    const orders = db.prepare('SELECT o.*, b.name AS buyer_name FROM orders o JOIN buyers b ON b.phone = o.buyer_phone ORDER BY o.date, o.order_id').all();
    for (const o of orders) {
      const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY line_no').all(o.order_id);
      const delivered = timeOf(o.delivered_at);
      items.forEach((it, i) => {
        const first = i === 0;
        const farmerPay = it.qty * it.farm_price;
        const lineTotal = it.qty * it.buyer_price + (first ? o.delivery_fee : 0);
        const riderPay = first ? o.rider_pay : 0;
        const refund = first ? o.refund : 0;
        rows.push([o.order_id, it.line_no, o.date, townName(db, o.town), weekOf(o.date, settings), o.delivery_method, o.buyer_name, o.buyer_phone,
          o.buyer_type, it.crop, it.farmer_id, it.qty, it.unit, it.farm_price, it.buyer_price, it.qty * it.buyer_price, first ? o.delivery_fee : 0,
          lineTotal, first ? o.mpesa_code : '', o.status, farmerPay, riderPay, refund, lineTotal - farmerPay - riderPay - refund,
          o.rider_id, first ? o.promised_by : '', first ? delivered : '',
          first && o.promised_by && delivered ? (delivered <= o.promised_by ? 'Yes' : 'No') : '', it.qty_rejected, first ? o.problem || 'None' : '']);
      });
    }
  } else {
    throw httpError(404, `Unknown tab ${tab}`);
  }
  return toCsv(HEADERS[tab], rows);
}

/** The go-ahead check from the concept paper, section 6, per town. */
export function goAheadSummary(db, { town } = {}) {
  const s = getSettings(db);
  const towns = town ? [town] : db.prepare('SELECT code FROM towns').all().map((t) => t.code);
  return towns.map((code) => {
    const where = `o.town = ? AND o.status NOT IN ('Cancelled')`;
    const orders = db.prepare(`SELECT o.* FROM orders o WHERE ${where}`).all(code);
    const items = db.prepare(`SELECT i.*, p.broker_price, p.market_price FROM order_items i JOIN orders o USING (order_id)
      LEFT JOIN daily_prices p ON p.id = i.price_id WHERE ${where}`).all(code);
    const prices = db.prepare(`SELECT * FROM daily_prices WHERE town = ? AND broker_price > 0`).all(code);
    const mkt = db.prepare(`SELECT * FROM daily_prices WHERE town = ? AND market_price > 0`).all(code);
    const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
    const buyers = new Map();
    for (const o of orders) buyers.set(o.buyer_phone, (buyers.get(o.buyer_phone) || 0) + 1);
    const qty = items.reduce((a, i) => a + i.qty, 0);
    const rejected = items.reduce((a, i) => a + i.qty_rejected, 0);
    const timed = orders.filter((o) => o.promised_by && o.delivered_at);
    const onTime = timed.filter((o) => timeOf(o.delivered_at) <= o.promised_by).length;
    const fees = orders.reduce((a, o) => a + o.delivery_fee, 0);
    const riderCost = orders.reduce((a, o) => a + o.rider_pay, 0);
    const metrics = {
      farmer_gain_vs_broker: { value: avg(prices.map((p) => p.farm_price / p.broker_price - 1)), target: num(s, 'target_farmer_gain'), better: 'higher' },
      buyer_price_vs_market: { value: avg(mkt.map((p) => p.buyer_price / p.market_price - 1)), target: num(s, 'target_buyer_vs_market'), better: 'lower' },
      delivery_cost_covered: { value: orders.length ? fees - riderCost : null, target: 0, better: 'higher', unit: 'KSh' },
      repeat_buyers: { value: buyers.size ? [...buyers.values()].filter((c) => c >= 2).length / buyers.size : null, target: num(s, 'target_repeat_buyers'), better: 'higher' },
      spoilage: { value: qty ? rejected / qty : null, target: num(s, 'target_spoilage'), better: 'lower' },
      on_time_delivery: { value: timed.length ? onTime / timed.length : null, target: num(s, 'target_on_time'), better: 'higher' },
    };
    for (const m of Object.values(metrics)) {
      m.met = m.value == null ? null : m.better === 'higher' ? m.value >= m.target : m.value <= m.target;
    }
    return {
      town: code,
      orders: orders.length,
      buyers: buyers.size,
      sales: orders.reduce((a, o) => a + o.total_charged - o.refund, 0),
      metrics,
    };
  });
}
