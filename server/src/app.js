import express from 'express';
import cors from 'cors';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getSettings, normalisePhone, now, DEFAULT_SETTINGS } from './db.js';
import { authMiddleware, httpError, requireRole, rolesFor, sendOtp, verifyOtp } from './auth.js';
import { buyerPrice } from './pricing.js';
import { nextBuyerId, nextFarmerId, nextRiderId } from './ids.js';
import * as O from './orders.js';
import { exportTab, goAheadSummary, importTab, TABS } from './tracker.js';
import { mpesaMode } from './mpesa.js';

const here = dirname(fileURLToPath(import.meta.url));
const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10); // Nairobi date
const tomorrow = () => new Date(Date.now() + 27 * 3600e3).toISOString().slice(0, 10);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function createApp(db) {
  const app = express();
  app.use(cors()); // the Android app loads from capacitor://localhost / https://localhost
  app.use(express.json({ limit: '2mb' }));
  app.use(express.text({ type: ['text/csv', 'text/plain'], limit: '5mb' }));
  app.use(authMiddleware(db));
  const api = express.Router();
  app.use('/api', api);

  const actor = (req) => req.phone;
  const adminTown = (req) => req.roles.admin?.town || null;
  const checkAdminTown = (req, town) => {
    const t = adminTown(req);
    if (t && t !== town) throw httpError(403, 'You manage another town');
  };

  // ---- Public ------------------------------------------------------------
  api.get('/health', (_req, res) => res.json({ ok: true, mpesa: mpesaMode() }));

  api.get('/meta', (_req, res) => {
    const s = getSettings(db);
    res.json({
      towns: db.prepare('SELECT * FROM towns ORDER BY name').all(),
      crops: db.prepare('SELECT * FROM crops ORDER BY name').all(),
      statuses: O.STATUSES,
      fees: { Vendor: Number(s.delivery_fee_vendor), Household: Number(s.delivery_fee_household) },
      commission_rate: Number(s.commission_rate),
      today: today(),
      tomorrow: tomorrow(),
      mpesa_mode: mpesaMode(),
    });
  });

  api.post('/auth/otp', wrap(async (req, res) => res.json(await sendOtp(db, req.body.phone))));
  api.post('/auth/verify', (req, res) => res.json(verifyOtp(db, req.body.phone, req.body.code)));
  api.get('/me', requireRole(), (req, res) => res.json({ phone: req.phone, roles: req.roles }));

  api.post('/buyers/register', requireRole(), (req, res) => {
    if (req.roles.buyer) return res.json(req.roles.buyer);
    const { name, town, buyer_type, location } = req.body;
    if (!name || !town || !['Vendor', 'Household'].includes(buyer_type)) throw httpError(400, 'Name, town and buyer type are needed');
    const id = nextBuyerId(db, town);
    db.prepare('INSERT INTO buyers (buyer_id, phone, name, town, buyer_type, location, joined, source) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, req.phone, name, town, buyer_type, location || null, today(), 'Signed up in app');
    res.json(rolesFor(db, req.phone).buyer);
  });

  // What buyers can order for a delivery day: every farm's listing, with the price split shown.
  api.get('/catalogue', (req, res) => {
    const town = req.query.town || req.roles?.buyer?.town || 'EL';
    const date = req.query.date || tomorrow();
    const rows = db.prepare(
      `SELECT p.id, p.date, p.town, p.crop, p.unit, p.qty_available, p.harvest_date, p.farm_price, p.commission, p.buyer_price, p.market_price,
              f.farmer_id, f.name AS farmer_name, f.farm_location
       FROM daily_prices p JOIN farmers f USING (farmer_id) WHERE p.town = ? AND p.date = ? ORDER BY p.crop, p.buyer_price`,
    ).all(town, date);
    res.json({ town, date, items: rows.map((r) => ({ ...r, remaining: O.remainingQty(db, r.id) })) });
  });

  // ---- Buyers ------------------------------------------------------------
  const canSee = (req, order) =>
    req.roles.admin ||
    order.buyer_phone === req.phone ||
    (req.roles.rider && order.rider_id === req.roles.rider.rider_id) ||
    (req.roles.farmer && order.items.some((i) => i.farmer_id === req.roles.farmer.farmer_id));

  api.get('/orders/mine', requireRole('buyer'), (req, res) => {
    const ids = db.prepare('SELECT order_id FROM orders WHERE buyer_phone = ? ORDER BY created_at DESC LIMIT 100').all(req.phone);
    res.json(ids.map((r) => O.getOrder(db, r.order_id)));
  });

  api.post('/orders', requireRole('buyer'), (req, res) => {
    const id = O.createOrder(db, { buyerPhone: req.phone, items: req.body.items, deliveryLocation: req.body.delivery_location, channel: req.body.channel === 'app' ? 'app' : 'web', actor: actor(req) });
    res.status(201).json(O.getOrder(db, id));
  });

  api.get('/orders/:id', requireRole(), (req, res) => {
    const order = O.getOrder(db, req.params.id);
    if (!canSee(req, order)) throw httpError(403, 'Not your order');
    res.json(order);
  });

  const ownOrder = (req) => {
    const order = O.getOrder(db, req.params.id);
    if (order.buyer_phone !== req.phone && !req.roles.admin) throw httpError(403, 'Not your order');
    return order;
  };

  api.post('/orders/:id/pay', requireRole(), wrap(async (req, res) => {
    ownOrder(req);
    const phone = req.body.phone ? normalisePhone(req.body.phone) : undefined;
    const r = await O.requestBuyerPayment(db, req.params.id, { phone, actor: actor(req) });
    res.json({ ...r, order: O.getOrder(db, req.params.id) });
  }));

  api.post('/orders/:id/confirm', requireRole(), wrap(async (req, res) => {
    ownOrder(req);
    await O.buyerConfirm(db, req.params.id, { actor: actor(req) });
    res.json(O.getOrder(db, req.params.id));
  }));

  api.post('/orders/:id/problem', requireRole(), (req, res) => {
    ownOrder(req);
    if (!req.body.note) throw httpError(400, 'Tell us what went wrong');
    O.reportProblem(db, req.params.id, { note: req.body.note, line: req.body.line, qtyRejected: req.body.qty_rejected, actor: actor(req) });
    res.json(O.getOrder(db, req.params.id));
  });

  api.post('/orders/:id/cancel', requireRole(), (req, res) => {
    const order = ownOrder(req);
    if (!req.roles.admin && ![O.S.ORDERED, O.S.PAID].includes(order.status)) {
      throw httpError(409, 'The farmer has already started on this order. Report a problem instead.');
    }
    O.cancelOrder(db, req.params.id, { actor: actor(req), reason: req.body.reason || 'Cancelled by buyer' });
    res.json(O.getOrder(db, req.params.id));
  });

  // ---- Farmers -----------------------------------------------------------
  const farmerId = (req) => req.roles.farmer.farmer_id;

  function upsertListing(farmer, b) {
    const settings = getSettings(db);
    const farm = Number(b.farm_price);
    const qty = Number(b.qty_available);
    if (!(farm > 0) || !(qty >= 0) || !b.crop) throw httpError(400, 'Crop, quantity and price per unit are needed');
    const crop = db.prepare('SELECT * FROM crops WHERE name = ?').get(b.crop);
    if (!crop) throw httpError(400, `Unknown crop ${b.crop}`);
    const date = b.date || tomorrow();
    const price = buyerPrice(farm, settings);
    db.prepare(
      `INSERT INTO daily_prices (date, town, crop, unit, farmer_id, qty_available, harvest_date, farm_price, commission, buyer_price, broker_price, market_price, notes)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(date, town, crop, farmer_id) DO UPDATE SET qty_available=excluded.qty_available, harvest_date=excluded.harvest_date,
         farm_price=excluded.farm_price, commission=excluded.commission, buyer_price=excluded.buyer_price,
         broker_price=COALESCE(excluded.broker_price, broker_price), market_price=COALESCE(excluded.market_price, market_price), notes=excluded.notes`,
    ).run(date, farmer.town, crop.name, b.unit || crop.unit, farmer.farmer_id, qty, b.harvest_date || date, farm, price - farm, price,
      b.broker_price ? Number(b.broker_price) : null, b.market_price ? Number(b.market_price) : null, b.notes || null);
    const row = db.prepare('SELECT * FROM daily_prices WHERE date = ? AND town = ? AND crop = ? AND farmer_id = ?').get(date, farmer.town, crop.name, farmer.farmer_id);
    // A price must not change once someone has ordered at it.
    const ordered = db.prepare(`SELECT COUNT(*) AS n FROM order_items i JOIN orders o USING (order_id) WHERE i.price_id = ? AND o.status NOT IN ('Cancelled','Refunded') AND i.buyer_price != ?`).get(row.id, row.buyer_price).n;
    if (ordered) throw httpError(409, 'Buyers have already ordered at the old price. Prices change with the next day\'s list.');
    return row;
  }

  api.get('/farmer/listings', requireRole('farmer'), (req, res) => {
    res.json(db.prepare('SELECT * FROM daily_prices WHERE farmer_id = ? AND date >= ? ORDER BY date, crop').all(farmerId(req), today())
      .map((p) => ({ ...p, remaining: O.remainingQty(db, p.id) })));
  });

  api.post('/farmer/listings', requireRole('farmer'), (req, res) => {
    res.status(201).json(upsertListing(req.roles.farmer, req.body));
  });

  api.delete('/farmer/listings/:id', requireRole('farmer'), (req, res) => {
    const used = db.prepare('SELECT COUNT(*) AS n FROM order_items WHERE price_id = ?').get(req.params.id).n;
    if (used) throw httpError(409, 'Buyers have ordered this. Set the quantity to what is already sold instead.');
    db.prepare('DELETE FROM daily_prices WHERE id = ? AND farmer_id = ?').run(req.params.id, farmerId(req));
    res.json({ ok: true });
  });

  api.get('/farmer/orders', requireRole('farmer'), (req, res) => {
    const rows = db.prepare(
      `SELECT DISTINCT o.order_id FROM orders o JOIN order_items i USING (order_id)
       WHERE i.farmer_id = ? AND o.status NOT IN ('Ordered','Cancelled') ORDER BY o.date DESC, o.order_id DESC LIMIT 100`,
    ).all(farmerId(req));
    res.json(rows.map((r) => {
      const o = O.getOrder(db, r.order_id);
      // Farmers see their own lines and payout, not the buyer's phone.
      return {
        order_id: o.order_id, date: o.date, status: o.status, delivery_method: o.delivery_method, rider: o.rider && { name: o.rider.name, phone: o.rider.phone },
        items: o.items.filter((i) => i.farmer_id === farmerId(req)),
        payout: o.split.farmers[farmerId(req)] || 0,
        payment: o.payments.find((p) => p.kind === 'payout_farmer' && p.party_id === farmerId(req)) || null,
      };
    }));
  });

  api.post('/farmer/orders/:id/confirm', requireRole('farmer'), (req, res) => {
    O.farmerConfirm(db, req.params.id, farmerId(req), actor(req));
    res.json({ ok: true });
  });

  // ---- Riders ------------------------------------------------------------
  const riderId = (req) => req.roles.rider.rider_id;

  api.get('/rider/orders', requireRole('rider'), (req, res) => {
    const rows = db.prepare(
      `SELECT order_id FROM orders WHERE rider_id = ? AND status NOT IN ('Cancelled','Refunded') ORDER BY date DESC, promised_by LIMIT 100`,
    ).all(riderId(req));
    res.json(rows.map((r) => O.getOrder(db, r.order_id)));
  });

  api.post('/rider/orders/:id/pickup', requireRole('rider'), (req, res) => {
    O.pickUp(db, req.params.id, { riderId: riderId(req), actor: actor(req) });
    res.json(O.getOrder(db, req.params.id));
  });

  api.post('/rider/orders/:id/deliver', requireRole('rider'), (req, res) => {
    O.deliver(db, req.params.id, { riderId: riderId(req), actor: actor(req) });
    res.json(O.getOrder(db, req.params.id));
  });

  // ---- M-PESA callbacks (called by Safaricom) ----------------------------
  api.post('/mpesa/stk-callback', (req, res) => {
    O.handleStkCallback(db, req.body);
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  });
  api.post('/mpesa/b2c-result', (req, res) => {
    O.handleB2cResult(db, req.body);
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  });
  api.post('/mpesa/b2c-timeout', (_req, res) => res.json({ ResultCode: 0, ResultDesc: 'Accepted' }));

  // ---- Admin and local helpers ------------------------------------------
  const admin = express.Router();
  api.use('/admin', requireRole('admin'), admin);

  admin.get('/orders', (req, res) => {
    const town = adminTown(req) || req.query.town;
    const cond = [];
    const args = [];
    if (town) { cond.push('town = ?'); args.push(town); }
    if (req.query.date) { cond.push('date = ?'); args.push(req.query.date); }
    if (req.query.status) { cond.push('status = ?'); args.push(req.query.status); }
    const rows = db.prepare(`SELECT order_id FROM orders ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY date DESC, order_id DESC LIMIT 300`).all(...args);
    res.json(rows.map((r) => O.getOrder(db, r.order_id)));
  });

  // An order taken on WhatsApp or by phone. Registers the buyer if they are new.
  admin.post('/orders', (req, res) => {
    const b = req.body;
    const phone = normalisePhone(b.buyer_phone);
    if (!phone) throw httpError(400, 'Buyer phone must look like 07XXXXXXXX');
    let buyer = db.prepare('SELECT * FROM buyers WHERE phone = ?').get(phone);
    if (!buyer) {
      if (!b.buyer_name || !b.town || !b.buyer_type) throw httpError(400, 'New buyer: give their name, town and buyer type');
      checkAdminTown(req, b.town);
      db.prepare('INSERT INTO buyers (buyer_id, phone, name, town, buyer_type, location, joined, source) VALUES (?,?,?,?,?,?,?,?)')
        .run(nextBuyerId(db, b.town), phone, b.buyer_name, b.town, b.buyer_type, b.location || null, today(), b.source || 'WhatsApp');
      buyer = db.prepare('SELECT * FROM buyers WHERE phone = ?').get(phone);
    }
    checkAdminTown(req, buyer.town);
    const id = O.createOrder(db, { buyerPhone: phone, items: b.items, deliveryLocation: b.delivery_location, deliveryMethod: b.delivery_method, promisedBy: b.promised_by, channel: 'whatsapp', actor: actor(req) });
    if (b.mpesa_code) O.markPaid(db, id, { code: b.mpesa_code.trim().toUpperCase(), method: 'manual', actor: actor(req) });
    res.status(201).json(O.getOrder(db, id));
  });

  const adminOrder = (req) => {
    const o = O.getOrder(db, req.params.id);
    checkAdminTown(req, o.town);
    return o;
  };

  admin.post('/orders/:id/mark-paid', (req, res) => {
    adminOrder(req);
    if (!req.body.mpesa_code) throw httpError(400, 'Enter the buyer\'s M-PESA code');
    O.markPaid(db, req.params.id, { code: req.body.mpesa_code.trim().toUpperCase(), method: 'manual', actor: actor(req) });
    res.json(O.getOrder(db, req.params.id));
  });
  admin.post('/orders/:id/request-payment', wrap(async (req, res) => {
    adminOrder(req);
    await O.requestBuyerPayment(db, req.params.id, { actor: actor(req) });
    res.json(O.getOrder(db, req.params.id));
  }));
  admin.post('/orders/:id/farmer-confirm', (req, res) => {
    const o = adminOrder(req);
    const farms = req.body.farmer_id ? [req.body.farmer_id] : [...new Set(o.items.filter((i) => !i.farmer_confirmed_at).map((i) => i.farmer_id))];
    for (const f of farms) O.farmerConfirm(db, req.params.id, f, actor(req));
    res.json(O.getOrder(db, req.params.id));
  });
  admin.post('/orders/:id/assign', (req, res) => {
    adminOrder(req);
    O.assignRider(db, req.params.id, req.body.rider_id, { promisedBy: req.body.promised_by, actor: actor(req) });
    res.json(O.getOrder(db, req.params.id));
  });
  admin.post('/orders/:id/pickup', (req, res) => {
    adminOrder(req);
    O.pickUp(db, req.params.id, { actor: actor(req) });
    res.json(O.getOrder(db, req.params.id));
  });
  admin.post('/orders/:id/deliver', (req, res) => {
    adminOrder(req);
    O.deliver(db, req.params.id, { actor: actor(req) });
    res.json(O.getOrder(db, req.params.id));
  });
  // The buyer replied RECEIVED on WhatsApp.
  admin.post('/orders/:id/confirm', wrap(async (req, res) => {
    adminOrder(req);
    await O.buyerConfirm(db, req.params.id, { actor: actor(req) });
    res.json(O.getOrder(db, req.params.id));
  }));
  admin.post('/orders/:id/refund', (req, res) => {
    const o = adminOrder(req);
    const full = !!req.body.full;
    O.refund(db, req.params.id, { amount: full ? o.total_charged - o.refund : req.body.amount, full, note: req.body.note, actor: actor(req) });
    res.json(O.getOrder(db, req.params.id));
  });
  admin.post('/orders/:id/cancel', (req, res) => {
    adminOrder(req);
    O.cancelOrder(db, req.params.id, { actor: actor(req), reason: req.body.reason });
    res.json(O.getOrder(db, req.params.id));
  });
  admin.post('/orders/:id/problem', (req, res) => {
    adminOrder(req);
    O.reportProblem(db, req.params.id, { note: req.body.note, line: req.body.line, qtyRejected: req.body.qty_rejected, actor: actor(req) });
    res.json(O.getOrder(db, req.params.id));
  });

  // Payouts and refunds still to send.
  admin.get('/payments', (req, res) => {
    const status = req.query.status || 'open';
    const town = adminTown(req) || req.query.town;
    const rows = db.prepare(
      `SELECT p.*, o.town, o.date, o.status AS order_status,
         COALESCE(f.name, r.name, b.name) AS party_name
       FROM payments p JOIN orders o USING (order_id)
       LEFT JOIN farmers f ON p.kind = 'payout_farmer' AND f.farmer_id = p.party_id
       LEFT JOIN riders r ON p.kind = 'payout_rider' AND r.rider_id = p.party_id
       LEFT JOIN buyers b ON p.kind IN ('refund','collect') AND b.phone = p.party_id
       WHERE p.kind != 'collect' ${status === 'open' ? `AND p.status != 'completed'` : status === 'all' ? '' : 'AND p.status = ?'}
       ${town ? 'AND o.town = ?' : ''} ORDER BY p.created_at DESC LIMIT 500`,
    ).all(...[status !== 'open' && status !== 'all' ? status : null, town].filter((v) => v != null));
    res.json(rows);
  });
  admin.post('/payments/:id/send', wrap(async (req, res) => {
    await O.sendPayment(db, Number(req.params.id), { actor: actor(req) });
    res.json(db.prepare('SELECT * FROM payments WHERE id = ?').get(req.params.id));
  }));
  admin.post('/payments/:id/complete', (req, res) => {
    O.completePayment(db, Number(req.params.id), { code: (req.body.mpesa_code || '').trim().toUpperCase(), method: 'manual', actor: actor(req) });
    res.json(db.prepare('SELECT * FROM payments WHERE id = ?').get(req.params.id));
  });

  // People.
  const PEOPLE = {
    farmers: { id: 'farmer_id', next: nextFarmerId, cols: ['name', 'phone', 'town', 'farm_location', 'crops', 'notes'] },
    riders: { id: 'rider_id', next: nextRiderId, cols: ['name', 'phone', 'town', 'notes'] },
    buyers: { id: 'buyer_id', next: nextBuyerId, cols: ['name', 'phone', 'town', 'buyer_type', 'location', 'source', 'notes'] },
  };
  for (const [table, def] of Object.entries(PEOPLE)) {
    admin.get(`/${table}`, (req, res) => {
      const town = adminTown(req) || req.query.town;
      res.json(db.prepare(`SELECT * FROM ${table} ${town ? 'WHERE town = ?' : ''} ORDER BY ${def.id}`).all(...(town ? [town] : [])));
    });
    admin.post(`/${table}`, (req, res) => {
      const b = { ...req.body, phone: normalisePhone(req.body.phone) };
      if (!b.phone || !b.name || !b.town) throw httpError(400, 'Name, town and a phone like 07XXXXXXXX are needed');
      checkAdminTown(req, b.town);
      const id = b[def.id] || def.next(db, b.town);
      const cols = [def.id, ...def.cols, ...(table === 'buyers' ? ['joined'] : [])];
      const vals = [id, ...def.cols.map((c) => b[c] ?? null), ...(table === 'buyers' ? [today()] : [])];
      db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals);
      res.status(201).json(db.prepare(`SELECT * FROM ${table} WHERE ${def.id} = ?`).get(id));
    });
    admin.put(`/${table}/:id`, (req, res) => {
      const cur = db.prepare(`SELECT * FROM ${table} WHERE ${def.id} = ?`).get(req.params.id);
      if (!cur) throw httpError(404, 'Not found');
      checkAdminTown(req, cur.town);
      const b = { ...cur, ...req.body };
      b.phone = normalisePhone(b.phone);
      if (!b.phone) throw httpError(400, 'Phone must look like 07XXXXXXXX');
      // IDs never change (pilot rule 1). Town is fixed too because it is part of the ID.
      const cols = def.cols.filter((c) => c !== 'town');
      db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE ${def.id} = ?`).run(...cols.map((c) => b[c] ?? null), req.params.id);
      res.json(db.prepare(`SELECT * FROM ${table} WHERE ${def.id} = ?`).get(req.params.id));
    });
  }

  admin.get('/admins', (_req, res) => res.json(db.prepare('SELECT * FROM admins').all()));
  admin.post('/admins', (req, res) => {
    if (adminTown(req)) throw httpError(403, 'Only the owner can add helpers');
    const phone = normalisePhone(req.body.phone);
    if (!phone || !req.body.name) throw httpError(400, 'Name and phone needed');
    db.prepare('INSERT OR REPLACE INTO admins (phone, name, town) VALUES (?, ?, ?)').run(phone, req.body.name, req.body.town || null);
    res.status(201).json({ ok: true });
  });

  // Price list, entered for farmers on basic phones who send their list by SMS or WhatsApp.
  admin.get('/listings', (req, res) => {
    const town = adminTown(req) || req.query.town || 'EL';
    const date = req.query.date || tomorrow();
    res.json(db.prepare(`SELECT p.*, f.name AS farmer_name FROM daily_prices p JOIN farmers f USING (farmer_id) WHERE p.town = ? AND p.date = ? ORDER BY crop`).all(town, date)
      .map((p) => ({ ...p, remaining: O.remainingQty(db, p.id) })));
  });
  admin.post('/listings', (req, res) => {
    const farmer = db.prepare('SELECT * FROM farmers WHERE farmer_id = ?').get(req.body.farmer_id);
    if (!farmer) throw httpError(400, 'Pick a farmer');
    checkAdminTown(req, farmer.town);
    res.status(201).json(upsertListing(farmer, req.body));
  });

  admin.post('/crops', (req, res) => {
    if (!req.body.name) throw httpError(400, 'Crop name needed');
    db.prepare('INSERT OR REPLACE INTO crops (name, unit) VALUES (?, ?)').run(req.body.name.trim(), req.body.unit || 'kg');
    res.status(201).json({ ok: true });
  });

  admin.get('/settings', (_req, res) => res.json(getSettings(db)));
  admin.put('/settings', (req, res) => {
    if (adminTown(req)) throw httpError(403, 'Only the owner can change settings');
    const st = db.prepare('UPDATE settings SET value = ? WHERE key = ?');
    for (const [k, v] of Object.entries(req.body)) if (k in DEFAULT_SETTINGS) st.run(String(v), k);
    res.json(getSettings(db));
  });

  admin.get('/summary', (req, res) => res.json(goAheadSummary(db, { town: adminTown(req) || req.query.town })));

  admin.get('/export/:tab.csv', (req, res) => {
    if (!TABS.includes(req.params.tab)) throw httpError(404, 'Unknown tab');
    res.type('text/csv').attachment(`mboga-${req.params.tab}-${today()}.csv`).send(exportTab(db, req.params.tab));
  });
  admin.post('/import/:tab', (req, res) => {
    if (adminTown(req)) throw httpError(403, 'Only the owner can import');
    const text = typeof req.body === 'string' ? req.body : req.body.csv;
    if (!text) throw httpError(400, 'Send the CSV');
    res.json(importTab(db, req.params.tab, text));
  });

  api.use((_req, _res, next) => next(httpError(404, 'Not found')));

  // ---- Website -----------------------------------------------------------
  const webDist = process.env.WEB_DIST || join(here, '..', '..', 'web', 'dist');
  if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(join(webDist, 'index.html')));
  }

  app.use((err, _req, res, _next) => {
    const status = err.status || (err.code === 'ERR_SQLITE_ERROR' && /UNIQUE/.test(err.message) ? 409 : 500);
    if (status === 500) console.error(err);
    const message = status === 409 && /UNIQUE/.test(err.message) ? 'That phone number or ID is already registered' : err.message;
    res.status(status).json({ error: message, at: now() });
  });

  return app;
}
