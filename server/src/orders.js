// The order flow. Status names are exactly the pilot tracker's, so pilot and app records line up:
// Ordered → Paid (held) → Farmer confirmed → Picked up → Delivered → Buyer confirmed → Paid out
// (or Refunded / Cancelled).

import { getSettings, num, now, tx } from './db.js';
import { httpError } from './auth.js';
import { deliveryFee, orderSplit } from './pricing.js';
import { nextOrderId } from './ids.js';
import * as mpesa from './mpesa.js';

export const S = {
  ORDERED: 'Ordered',
  PAID: 'Paid (held)',
  FARMER_CONFIRMED: 'Farmer confirmed',
  PICKED_UP: 'Picked up',
  DELIVERED: 'Delivered',
  BUYER_CONFIRMED: 'Buyer confirmed',
  PAID_OUT: 'Paid out',
  REFUNDED: 'Refunded',
  CANCELLED: 'Cancelled',
};
export const STATUSES = Object.values(S);

const NEXT = {
  [S.ORDERED]: [S.PAID, S.CANCELLED],
  [S.PAID]: [S.FARMER_CONFIRMED, S.REFUNDED],
  [S.FARMER_CONFIRMED]: [S.PICKED_UP, S.REFUNDED],
  [S.PICKED_UP]: [S.DELIVERED, S.REFUNDED],
  [S.DELIVERED]: [S.BUYER_CONFIRMED, S.REFUNDED],
  [S.BUYER_CONFIRMED]: [S.PAID_OUT],
  [S.PAID_OUT]: [],
  [S.REFUNDED]: [],
  [S.CANCELLED]: [],
};

const ACTIVE = `status NOT IN ('${S.CANCELLED}','${S.REFUNDED}')`;

export function getOrder(db, orderId) {
  const order = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId);
  if (!order) throw httpError(404, `No order ${orderId}`);
  const items = db
    .prepare(
      `SELECT i.*, f.name AS farmer_name, f.farm_location FROM order_items i
       JOIN farmers f ON f.farmer_id = i.farmer_id WHERE order_id = ? ORDER BY line_no`,
    )
    .all(orderId);
  const buyer = db.prepare('SELECT buyer_id, name, phone, location FROM buyers WHERE phone = ?').get(order.buyer_phone);
  const rider = order.rider_id ? db.prepare('SELECT rider_id, name, phone FROM riders WHERE rider_id = ?').get(order.rider_id) : null;
  const events = db.prepare('SELECT status, actor, note, at FROM order_events WHERE order_id = ? ORDER BY id').all(orderId);
  const payments = db.prepare('SELECT * FROM payments WHERE order_id = ? ORDER BY id').all(orderId);
  return { ...order, items, buyer, rider, events, payments, split: orderSplit(order, items) };
}

function setStatus(db, orderId, status, actor, note) {
  const order = db.prepare('SELECT status FROM orders WHERE order_id = ?').get(orderId);
  if (!order) throw httpError(404, `No order ${orderId}`);
  if (!NEXT[order.status].includes(status)) {
    throw httpError(409, `Order ${orderId} is "${order.status}" and can't move to "${status}"`);
  }
  db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE order_id = ?').run(status, now(), orderId);
  logEvent(db, orderId, status, actor, note);
}

function logEvent(db, orderId, status, actor, note) {
  db.prepare('INSERT INTO order_events (order_id, status, actor, note, at) VALUES (?, ?, ?, ?, ?)').run(orderId, status, actor ?? null, note ?? null, now());
}

/** How much of a price-list entry is still free to order. */
export function remainingQty(db, priceId) {
  const p = db.prepare('SELECT qty_available FROM daily_prices WHERE id = ?').get(priceId);
  const used = db
    .prepare(`SELECT COALESCE(SUM(i.qty),0) AS q FROM order_items i JOIN orders o USING (order_id) WHERE i.price_id = ? AND o.${ACTIVE}`)
    .get(priceId).q;
  return p ? p.qty_available - used : 0;
}

/**
 * Create an order. items: [{ price_id, qty }]. One order is one delivery to one buyer and can mix farms.
 * channel: 'app' | 'web' | 'whatsapp' (entered by the helper for a WhatsApp buyer).
 */
export function createOrder(db, { buyerPhone, items, deliveryLocation, deliveryMethod, promisedBy, channel = 'web', actor }) {
  if (!Array.isArray(items) || items.length === 0) throw httpError(400, 'Add at least one item');
  const buyer = db.prepare('SELECT * FROM buyers WHERE phone = ?').get(buyerPhone);
  if (!buyer) throw httpError(400, 'Register as a buyer first');
  const settings = getSettings(db);

  return tx(db, () => {
    const lines = items.map((it, i) => {
      const qty = Number(it.qty);
      if (!(qty > 0)) throw httpError(400, 'Quantities must be more than 0');
      const p = db.prepare('SELECT * FROM daily_prices WHERE id = ?').get(it.price_id);
      if (!p) throw httpError(400, 'That item is no longer on the price list');
      if (p.town !== buyer.town) throw httpError(400, `${p.crop} is listed for another town`);
      const left = remainingQty(db, p.id);
      if (qty > left) throw httpError(409, `Only ${left} ${p.unit} of ${p.crop} left from this farm`);
      return { line_no: i + 1, p, qty };
    });
    const dates = new Set(lines.map((l) => l.p.date));
    if (dates.size > 1) throw httpError(400, 'All items in one order must be for the same delivery day');

    const orderId = nextOrderId(db, buyer.town);
    const produceTotal = lines.reduce((a, l) => a + l.qty * l.p.buyer_price, 0);
    const fee = deliveryFee(buyer.buyer_type, settings);
    const t = now();
    db.prepare(
      `INSERT INTO orders (order_id, date, town, delivery_method, buyer_phone, buyer_type, delivery_location,
        produce_total, delivery_fee, total_charged, status, rider_pay, promised_by, channel, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      orderId, lines[0].p.date, buyer.town, deliveryMethod || 'Farm-to-buyer', buyer.phone, buyer.buyer_type,
      deliveryLocation || buyer.location || null, produceTotal, fee, produceTotal + fee, S.ORDERED,
      num(settings, 'rider_pay'), promisedBy || null, channel, t, t,
    );
    const ins = db.prepare(
      `INSERT INTO order_items (order_id, line_no, price_id, crop, farmer_id, qty, unit, farm_price, buyer_price)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const l of lines) ins.run(orderId, l.line_no, l.p.id, l.p.crop, l.p.farmer_id, l.qty, l.p.unit, l.p.farm_price, l.p.buyer_price);
    logEvent(db, orderId, S.ORDERED, actor, `via ${channel}`);
    return orderId;
  });
}

// ---- Money in -------------------------------------------------------------

/** Record that the buyer has paid. The money is held until they confirm delivery. */
export function markPaid(db, orderId, { code, method = 'manual', ref, actor }) {
  tx(db, () => {
    const o = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId);
    if (!o) throw httpError(404, `No order ${orderId}`);
    const t = now();
    const pending = ref && db.prepare(`SELECT id FROM payments WHERE request_ref = ? AND kind = 'collect'`).get(ref);
    if (pending) {
      db.prepare(`UPDATE payments SET status = 'completed', mpesa_code = ?, updated_at = ? WHERE id = ?`).run(code, t, pending.id);
    } else {
      db.prepare(
        `INSERT INTO payments (order_id, kind, party_id, phone, amount, status, method, mpesa_code, request_ref, created_at, updated_at)
         VALUES (?, 'collect', ?, ?, ?, 'completed', ?, ?, ?, ?, ?)`,
      ).run(orderId, o.buyer_phone, o.buyer_phone, o.total_charged, method, code, ref ?? null, t, t);
    }
    db.prepare('UPDATE orders SET mpesa_code = ? WHERE order_id = ?').run(code, orderId);
    setStatus(db, orderId, S.PAID, actor, `M-PESA ${code}`);
  });
}

/** Send the buyer an M-PESA PIN prompt (STK push) for the order total. */
export async function requestBuyerPayment(db, orderId, { phone, actor } = {}) {
  const o = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId);
  if (!o) throw httpError(404, `No order ${orderId}`);
  if (o.status !== S.ORDERED) throw httpError(409, `Order ${orderId} is already "${o.status}"`);
  const payPhone = phone || o.buyer_phone;
  const r = await mpesa.requestPayment({ phone: payPhone, amount: o.total_charged, accountRef: orderId, description: 'Mboga Yetu' });
  const t = now();
  db.prepare(
    `INSERT INTO payments (order_id, kind, party_id, phone, amount, status, method, request_ref, created_at, updated_at)
     VALUES (?, 'collect', ?, ?, ?, 'sent', ?, ?, ?, ?)`,
  ).run(orderId, o.buyer_phone, payPhone, o.total_charged, mpesa.mpesaMode() === 'mock' ? 'mock' : 'daraja', r.ref, t, t);
  if (r.completed) markPaid(db, orderId, { code: r.code, method: 'mock', ref: r.ref, actor: actor || 'mpesa' });
  return { ref: r.ref, completed: r.completed };
}

export function handleStkCallback(db, body) {
  const cb = mpesa.parseStkCallback(body);
  if (!cb) return;
  const pay = db.prepare(`SELECT * FROM payments WHERE request_ref = ? AND kind = 'collect'`).get(cb.ref);
  if (!pay || pay.status === 'completed') return;
  if (cb.ok) {
    markPaid(db, pay.order_id, { code: cb.code, method: 'daraja', ref: cb.ref, actor: 'mpesa' });
  } else {
    db.prepare(`UPDATE payments SET status = 'failed', note = ?, updated_at = ? WHERE id = ?`).run(cb.message, now(), pay.id);
  }
}

// ---- Fulfilment -----------------------------------------------------------

/** A farmer confirms they will harvest their lines. When every farm on the order has confirmed, the order moves on. */
export function farmerConfirm(db, orderId, farmerId, actor) {
  tx(db, () => {
    const o = db.prepare('SELECT status FROM orders WHERE order_id = ?').get(orderId);
    if (!o) throw httpError(404, `No order ${orderId}`);
    if (o.status !== S.PAID) throw httpError(409, o.status === S.ORDERED ? 'Wait until the buyer has paid' : `Order is "${o.status}"`);
    const r = db
      .prepare('UPDATE order_items SET farmer_confirmed_at = ? WHERE order_id = ? AND farmer_id = ? AND farmer_confirmed_at IS NULL')
      .run(now(), orderId, farmerId);
    if (r.changes === 0) throw httpError(409, 'Nothing to confirm for this farm');
    const left = db.prepare('SELECT COUNT(*) AS n FROM order_items WHERE order_id = ? AND farmer_confirmed_at IS NULL').get(orderId).n;
    if (left === 0) setStatus(db, orderId, S.FARMER_CONFIRMED, actor);
    else logEvent(db, orderId, S.PAID, actor, `${farmerId} confirmed; waiting for ${left} more line(s)`);
  });
}

export function assignRider(db, orderId, riderId, { promisedBy, actor } = {}) {
  const o = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId);
  if (!o) throw httpError(404, `No order ${orderId}`);
  if (![S.ORDERED, S.PAID, S.FARMER_CONFIRMED].includes(o.status)) throw httpError(409, `Order is "${o.status}"`);
  const rider = db.prepare('SELECT * FROM riders WHERE rider_id = ?').get(riderId);
  if (!rider) throw httpError(400, `No rider ${riderId}`);
  if (rider.town !== o.town) throw httpError(400, 'Rider works in another town');
  db.prepare('UPDATE orders SET rider_id = ?, promised_by = COALESCE(?, promised_by), updated_at = ? WHERE order_id = ?').run(riderId, promisedBy || null, now(), orderId);
  logEvent(db, orderId, o.status, actor, `Rider ${riderId} assigned`);
}

function requireRider(db, orderId, riderId) {
  const o = db.prepare('SELECT rider_id FROM orders WHERE order_id = ?').get(orderId);
  if (!o) throw httpError(404, `No order ${orderId}`);
  if (riderId && o.rider_id !== riderId) throw httpError(403, 'This order is assigned to another rider');
}

export function pickUp(db, orderId, { riderId, actor } = {}) {
  requireRider(db, orderId, riderId);
  if (!db.prepare('SELECT rider_id FROM orders WHERE order_id = ?').get(orderId).rider_id) throw httpError(409, 'Assign a rider first');
  setStatus(db, orderId, S.PICKED_UP, actor);
}

export function deliver(db, orderId, { riderId, actor } = {}) {
  requireRider(db, orderId, riderId);
  tx(db, () => {
    setStatus(db, orderId, S.DELIVERED, actor);
    db.prepare('UPDATE orders SET delivered_at = ? WHERE order_id = ?').run(now(), orderId);
  });
}

// ---- Confirmation and payouts --------------------------------------------

/** The buyer confirms they received the order. This releases the held money as payouts to farmers and the rider. */
export async function buyerConfirm(db, orderId, { actor } = {}) {
  const ids = tx(db, () => {
    setStatus(db, orderId, S.BUYER_CONFIRMED, actor);
    const order = getOrder(db, orderId);
    const t = now();
    const ins = db.prepare(
      `INSERT INTO payments (order_id, kind, party_id, phone, amount, status, method, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', 'manual', ?, ?)`,
    );
    const created = [];
    for (const [farmerId, amount] of Object.entries(order.split.farmers)) {
      const f = db.prepare('SELECT phone FROM farmers WHERE farmer_id = ?').get(farmerId);
      created.push(Number(ins.run(orderId, 'payout_farmer', farmerId, f.phone, amount, t, t).lastInsertRowid));
    }
    if (order.rider_id && order.rider_pay > 0) {
      const r = db.prepare('SELECT phone FROM riders WHERE rider_id = ?').get(order.rider_id);
      created.push(Number(ins.run(orderId, 'payout_rider', order.rider_id, r.phone, order.rider_pay, t, t).lastInsertRowid));
    }
    return created;
  });
  if (getSettings(db).payout_mode === 'auto') {
    for (const id of ids) await sendPayment(db, id, { actor: 'auto' });
  }
  maybePaidOut(db, orderId);
  return ids;
}

/** Report a problem (bad quality, short weight, late). The helper decides on a refund or replacement. */
export function reportProblem(db, orderId, { note, qtyRejected, line, actor }) {
  const o = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId);
  if (!o) throw httpError(404, `No order ${orderId}`);
  tx(db, () => {
    db.prepare('UPDATE orders SET problem = ?, updated_at = ? WHERE order_id = ?').run(note, now(), orderId);
    if (line && qtyRejected) {
      db.prepare('UPDATE order_items SET qty_rejected = ? WHERE order_id = ? AND line_no = ?').run(Number(qtyRejected), orderId, line);
    }
    logEvent(db, orderId, o.status, actor, `Problem: ${note}`);
  });
}

/** Buyer cancels before paying, or anyone cancels/refunds before payout. */
export function cancelOrder(db, orderId, { actor, reason } = {}) {
  const o = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId);
  if (!o) throw httpError(404, `No order ${orderId}`);
  if (o.status === S.ORDERED) return setStatus(db, orderId, S.CANCELLED, actor, reason);
  return refund(db, orderId, { amount: o.total_charged - o.refund, full: true, actor, note: reason });
}

/**
 * Refund the buyer. A full refund ends the order as Refunded. A partial refund (for example for a
 * rejected crate) is recorded and comes out of Mboga Yetu's share, as on the tracker.
 */
export function refund(db, orderId, { amount, full = false, actor, note }) {
  const o = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId);
  if (!o) throw httpError(404, `No order ${orderId}`);
  amount = Number(amount);
  if (!(amount > 0) || amount > o.total_charged - o.refund) throw httpError(400, 'Refund must be more than 0 and no more than what was paid');
  if ([S.PAID_OUT, S.CANCELLED, S.REFUNDED].includes(o.status)) throw httpError(409, `Order is "${o.status}"`);
  if (o.status === S.ORDERED) throw httpError(409, 'Nothing has been paid yet; cancel instead');
  tx(db, () => {
    const t = now();
    db.prepare('UPDATE orders SET refund = refund + ?, updated_at = ? WHERE order_id = ?').run(amount, t, orderId);
    db.prepare(
      `INSERT INTO payments (order_id, kind, party_id, phone, amount, status, method, note, created_at, updated_at)
       VALUES (?, 'refund', ?, ?, ?, 'pending', 'manual', ?, ?, ?)`,
    ).run(orderId, o.buyer_phone, o.buyer_phone, amount, note ?? null, t, t);
    if (full) setStatus(db, orderId, S.REFUNDED, actor, note);
    else logEvent(db, orderId, o.status, actor, `Partial refund KSh ${amount}${note ? ': ' + note : ''}`);
  });
}

/** Pay out one pending payment by M-PESA B2C (or instantly in mock mode). */
export async function sendPayment(db, paymentId, { actor } = {}) {
  const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  if (!p) throw httpError(404, 'No such payment');
  if (p.kind === 'collect') throw httpError(400, 'Buyer payments are collected, not sent');
  if (p.status !== 'pending' && p.status !== 'failed') throw httpError(409, `Payment is ${p.status}`);
  const r = await mpesa.sendPayout({ phone: p.phone, amount: p.amount, remarks: `Mboga Yetu ${p.order_id}` });
  db.prepare(`UPDATE payments SET status = 'sent', method = ?, request_ref = ?, updated_at = ? WHERE id = ?`).run(mpesa.mpesaMode() === 'mock' ? 'mock' : 'daraja', r.ref, now(), paymentId);
  if (r.completed) completePayment(db, paymentId, { code: r.code, actor });
}

/** Mark a payout or refund done. Used by the B2C result callback, or by hand when the helper sent it from the float. */
export function completePayment(db, paymentId, { code, method, actor }) {
  const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  if (!p) throw httpError(404, 'No such payment');
  if (!code) throw httpError(400, 'Enter the M-PESA code');
  db.prepare(`UPDATE payments SET status = 'completed', mpesa_code = ?, method = COALESCE(?, method), updated_at = ? WHERE id = ?`).run(code, method ?? null, now(), paymentId);
  logEvent(db, p.order_id, db.prepare('SELECT status FROM orders WHERE order_id = ?').get(p.order_id).status, actor, `${p.kind.replace('_', ' ')} KSh ${p.amount} to ${p.party_id}: ${code}`);
  maybePaidOut(db, p.order_id);
}

export function handleB2cResult(db, body) {
  const r = mpesa.parseB2cResult(body);
  if (!r) return;
  const p = db.prepare('SELECT * FROM payments WHERE request_ref = ?').get(r.ref);
  if (!p || p.status === 'completed') return;
  if (r.ok) completePayment(db, p.id, { code: r.code, actor: 'mpesa' });
  else db.prepare(`UPDATE payments SET status = 'failed', note = ?, updated_at = ? WHERE id = ?`).run(r.message, now(), p.id);
}

function maybePaidOut(db, orderId) {
  const o = db.prepare('SELECT status FROM orders WHERE order_id = ?').get(orderId);
  if (o.status !== S.BUYER_CONFIRMED) return;
  const open = db
    .prepare(`SELECT COUNT(*) AS n FROM payments WHERE order_id = ? AND kind IN ('payout_farmer','payout_rider') AND status != 'completed'`)
    .get(orderId).n;
  if (open === 0) setStatus(db, orderId, S.PAID_OUT, 'system');
}
