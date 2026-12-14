import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { buyerPrice } from '../src/pricing.js';
import { parseCsv } from '../src/csv.js';
import { normalisePhone } from '../src/db.js';

process.env.MPESA_MODE = 'mock';
process.env.SMS_MODE = 'dev';

let server, base, db;
const tokens = {};

async function call(method, path, body, who) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': typeof body === 'string' ? 'text/csv' : 'application/json', ...(who ? { Authorization: `Bearer ${tokens[who]}` } : {}) },
    body: body == null ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

async function login(who, phone) {
  const otp = await call('POST', '/api/auth/otp', { phone });
  const v = await call('POST', '/api/auth/verify', { phone, code: otp.data.dev_code });
  assert.equal(v.status, 200);
  tokens[who] = v.data.token;
}

before(async () => {
  db = openDb(':memory:');
  db.prepare(`INSERT INTO admins (phone, name) VALUES ('0700000001', 'Owner')`).run();
  db.prepare(`INSERT INTO admins (phone, name, town) VALUES ('0700000002', 'Bomet helper', 'BO')`).run();
  server = createApp(db).listen(0);
  base = `http://localhost:${server.address().port}`;
  await login('admin', '0700000001');
  await login('boHelper', '0700000002');
});
after(() => server.close());

test('phone numbers are normalised to the pilot format', () => {
  assert.equal(normalisePhone('+254 712 345 678'), '0712345678');
  assert.equal(normalisePhone('712345678'), '0712345678');
  assert.equal(normalisePhone('0112345678'), '0112345678');
  assert.equal(normalisePhone('12345'), null);
});

test('buyer price rounds up like the tracker', () => {
  const s = { commission_rate: '0.10', price_rounding: '5' };
  assert.equal(buyerPrice(35, s), 40); // 38.5 -> 40
  assert.equal(buyerPrice(25, s), 30); // 27.5 -> 30
  assert.equal(buyerPrice(50, s), 55); // 55 exactly stays 55
});

test('full order: order, held payment, farmer confirm, deliver, buyer confirm, payouts', async () => {
  // Owner registers a farmer and a rider; IDs follow the pilot format.
  const f = await call('POST', '/api/admin/farmers', { name: 'Test Farmer', phone: '0711111111', town: 'EL', farm_location: 'Kapseret' }, 'admin');
  assert.equal(f.status, 201);
  assert.equal(f.data.farmer_id, 'F-EL-01');
  const f2 = await call('POST', '/api/admin/farmers', { name: 'Second Farmer', phone: '0711111112', town: 'EL' }, 'admin');
  assert.equal(f2.data.farmer_id, 'F-EL-02');
  const r = await call('POST', '/api/admin/riders', { name: 'Test Rider', phone: '0722222222', town: 'EL' }, 'admin');
  assert.equal(r.data.rider_id, 'R-EL-01');

  // A town helper can't manage another town.
  const denied = await call('POST', '/api/admin/riders', { name: 'X', phone: '0722222223', town: 'EL' }, 'boHelper');
  assert.equal(denied.status, 403);

  await login('farmer', '0711111111');
  await login('farmer2', '0711111112');
  await login('rider', '0722222222');
  await login('buyer', '0733333333');

  const meta = (await call('GET', '/api/meta')).data;
  const date = meta.tomorrow;

  // Farmers list tomorrow's harvest; the buyer price is worked out for them.
  const l1 = await call('POST', '/api/farmer/listings', { crop: 'Sukuma wiki', qty_available: 40, farm_price: 35, broker_price: 25, market_price: 60, date }, 'farmer');
  assert.equal(l1.status, 201);
  assert.equal(l1.data.buyer_price, 40);
  assert.equal(l1.data.commission, 5);
  const l2 = await call('POST', '/api/farmer/listings', { crop: 'Tomatoes', qty_available: 20, farm_price: 60, date }, 'farmer2');
  assert.equal(l2.data.buyer_price, 70); // 66 -> 70

  // Buyer signs up and gets the next buyer ID.
  const reg = await call('POST', '/api/buyers/register', { name: 'Mama Test', town: 'EL', buyer_type: 'Vendor', location: 'Langas' }, 'buyer');
  assert.equal(reg.data.buyer_id, 'B-EL-001');

  const cat = await call('GET', `/api/catalogue?town=EL&date=${date}`);
  assert.equal(cat.data.items.length, 2);
  assert.equal(cat.data.items[0].farmer_name !== undefined, true);

  // Can't order more than is listed.
  const tooMuch = await call('POST', '/api/orders', { items: [{ price_id: l2.data.id, qty: 21 }] }, 'buyer');
  assert.equal(tooMuch.status, 409);

  const ord = await call('POST', '/api/orders', { items: [{ price_id: l1.data.id, qty: 10 }, { price_id: l2.data.id, qty: 5 }] }, 'buyer');
  assert.equal(ord.status, 201);
  const id = ord.data.order_id;
  assert.equal(id, 'EL-0001');
  assert.equal(ord.data.produce_total, 10 * 40 + 5 * 70);
  assert.equal(ord.data.delivery_fee, 150);
  assert.equal(ord.data.total_charged, 900);
  assert.equal(ord.data.status, 'Ordered');

  // Farmers can't confirm before payment.
  assert.equal((await call('POST', `/api/farmer/orders/${id}/confirm`, {}, 'farmer')).status, 409);

  // Pay (mock STK push completes at once). Money is held.
  const pay = await call('POST', `/api/orders/${id}/pay`, {}, 'buyer');
  assert.equal(pay.data.order.status, 'Paid (held)');
  assert.match(pay.data.order.mpesa_code, /^MOCK/);

  // Both farms confirm; the order moves on only after the second.
  await call('POST', `/api/farmer/orders/${id}/confirm`, {}, 'farmer');
  let o = (await call('GET', `/api/orders/${id}`, null, 'buyer')).data;
  assert.equal(o.status, 'Paid (held)');
  await call('POST', `/api/farmer/orders/${id}/confirm`, {}, 'farmer2');
  o = (await call('GET', `/api/orders/${id}`, null, 'buyer')).data;
  assert.equal(o.status, 'Farmer confirmed');

  // Farmers see only their own lines.
  const fo = (await call('GET', '/api/farmer/orders', null, 'farmer')).data;
  assert.equal(fo[0].items.length, 1);
  assert.equal(fo[0].payout, 350);

  await call('POST', `/api/admin/orders/${id}/assign`, { rider_id: 'R-EL-01', promised_by: '23:59' }, 'admin');
  assert.equal((await call('POST', `/api/rider/orders/${id}/pickup`, {}, 'rider')).data.status, 'Picked up');
  assert.equal((await call('POST', `/api/rider/orders/${id}/deliver`, {}, 'rider')).data.status, 'Delivered');

  // Buyer confirms. Payout mode is manual by default, so payouts wait for the helper.
  o = (await call('POST', `/api/orders/${id}/confirm`, {}, 'buyer')).data;
  assert.equal(o.status, 'Buyer confirmed');
  assert.deepEqual(o.split.farmers, { 'F-EL-01': 350, 'F-EL-02': 300 });
  assert.equal(o.split.rider, 100);
  assert.equal(o.split.platform, 900 - 650 - 100);

  const open = (await call('GET', '/api/admin/payments', null, 'admin')).data;
  assert.equal(open.length, 3);
  // One sent by hand from the float, two by (mock) B2C.
  await call('POST', `/api/admin/payments/${open[0].id}/complete`, { mpesa_code: 'sab12cd34e' }, 'admin');
  await call('POST', `/api/admin/payments/${open[1].id}/send`, {}, 'admin');
  o = (await call('GET', `/api/orders/${id}`, null, 'admin')).data;
  assert.equal(o.status, 'Buyer confirmed');
  await call('POST', `/api/admin/payments/${open[2].id}/send`, {}, 'admin');
  o = (await call('GET', `/api/orders/${id}`, null, 'admin')).data;
  assert.equal(o.status, 'Paid out');
  assert.ok(o.payments.some((p) => p.mpesa_code === 'SAB12CD34E'));

  // Export matches the tracker's Orders tab.
  const csv = (await call('GET', '/api/admin/export/orders.csv', null, 'admin')).data;
  const rows = parseCsv(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]['Order ID'], 'EL-0001');
  assert.equal(rows[0]['Status'], 'Paid out');
  assert.equal(rows[0]['Total charged (KSh)'], '550'); // 400 produce + 150 delivery
  assert.equal(rows[0]['Mboga Yetu earns (KSh)'], '100'); // 550 - 350 - 100
  assert.equal(rows[1]['Mboga Yetu earns (KSh)'], '50'); // 350 - 300

  const summary = (await call('GET', '/api/admin/summary?town=EL', null, 'admin')).data[0];
  assert.equal(summary.orders, 1);
  assert.equal(summary.metrics.on_time_delivery.value, 1);
});

test('WhatsApp order entered by the helper, then a full refund', async () => {
  const date = (await call('GET', '/api/meta')).data.tomorrow;
  const cat = (await call('GET', `/api/catalogue?town=EL&date=${date}`)).data.items;
  const o = await call('POST', '/api/admin/orders', {
    buyer_phone: '+254 744 444 444', buyer_name: 'WhatsApp Household', town: 'EL', buyer_type: 'Household',
    items: [{ price_id: cat[0].id, qty: 2 }], mpesa_code: 'qwe123rty9',
  }, 'admin');
  assert.equal(o.status, 201);
  assert.equal(o.data.order_id, 'EL-0002');
  assert.equal(o.data.status, 'Paid (held)');
  assert.equal(o.data.channel, 'whatsapp');
  assert.equal(o.data.delivery_fee, 100);
  assert.equal(o.data.buyer.buyer_id, 'B-EL-002');

  const r = (await call('POST', `/api/admin/orders/${o.data.order_id}/refund`, { full: true, note: 'Farmer could not harvest' }, 'admin')).data;
  assert.equal(r.status, 'Refunded');
  assert.equal(r.refund, r.total_charged);
  // Refunded quantity goes back on the price list.
  const after = (await call('GET', `/api/catalogue?town=EL&date=${date}`)).data.items.find((i) => i.id === cat[0].id);
  assert.equal(after.remaining, cat[0].remaining);
});

test('unpaid order can be cancelled, IDs are not reused, buyers only see their own orders', async () => {
  const date = (await call('GET', '/api/meta')).data.tomorrow;
  const cat = (await call('GET', `/api/catalogue?town=EL&date=${date}`)).data.items;
  const o = (await call('POST', '/api/orders', { items: [{ price_id: cat[0].id, qty: 1 }] }, 'buyer')).data;
  assert.equal((await call('POST', `/api/orders/${o.order_id}/cancel`, {}, 'buyer')).data.status, 'Cancelled');
  // IDs are never reused.
  const o2 = (await call('POST', '/api/orders', { items: [{ price_id: cat[0].id, qty: 1 }] }, 'buyer')).data;
  assert.equal(o2.order_id, 'EL-0004');
  // Another buyer can't see it.
  await login('other', '0755555555');
  assert.equal((await call('GET', `/api/orders/${o2.order_id}`, null, 'other')).status, 403);
});

test('import the pilot tracker tabs', async () => {
  const buyers = 'Buyer ID,Name,Phone,Town,Buyer type,Location / landmark,Joined,How we found them,Orders,Repeat buyer?,Total spent (KSh),Notes\r\n' +
    'B-EL-001,Example Buyer,0700000000,Eldoret,Vendor,"Langas market, stall 12",21/12/2026,Week 1 interview,1,No,550,EXAMPLE: delete this row\r\n' +
    'B-BO-001,Pilot Vendor,722000999,Bomet,Vendor,Bomet market,21/12/2026,Week 1 interview,,,,\r\n';
  const farmers = 'Farmer ID,Name,M-PESA phone,Town,Farm location,Crops,Order lines,Payout owed now (KSh),Paid out so far (KSh),Notes\r\nF-BO-01,Pilot Farmer,0711999999,Bomet,Silibwet,Sukuma wiki,,,,\r\n';
  const orders = 'Order ID,Line #,Date,Town,Pilot week,Delivery method,Buyer name,Buyer phone,Buyer type,Crop,Farmer ID,Qty,Unit,Farm price / unit (KSh),Buyer price / unit (KSh),Produce total (KSh),Delivery fee (KSh),Total charged (KSh),Buyer M-PESA code,Status,Farmer payout (KSh),Rider pay (KSh),Refund (KSh),Mboga Yetu earns (KSh),Rider ID,Promised by (time),Delivered at (time),On time?,Qty rejected / spoiled,Problem\r\n' +
    'BO-0001,1,28/12/2026,Bomet,3,Farm-to-buyer,Pilot Vendor,0722000999,Vendor,Sukuma wiki,F-BO-01,10,kg,35,40,400,150,550,ABC123XYZ0,Paid out,350,100,0,100,,08:00,07:40,Yes,0,None\r\n';
  assert.equal((await call('POST', '/api/admin/import/buyers', buyers, 'admin')).data.imported, 1); // example row skipped
  assert.equal((await call('POST', '/api/admin/import/farmers', farmers, 'admin')).data.imported, 1);
  assert.equal((await call('POST', '/api/admin/import/orders', orders, 'admin')).data.imported, 1);
  const o = (await call('GET', '/api/orders/BO-0001', null, 'admin')).data;
  assert.equal(o.buyer_phone, '0722000999');
  assert.equal(o.date, '2026-12-28');
  assert.equal(o.status, 'Paid out');
  // The next app order in Bomet continues the pilot's numbering.
  const ids = await import('../src/ids.js');
  assert.equal(ids.nextOrderId(db, 'BO'), 'BO-0002');
  // Town helpers can't import.
  assert.equal((await call('POST', '/api/admin/import/buyers', buyers, 'boHelper')).status, 403);
});
