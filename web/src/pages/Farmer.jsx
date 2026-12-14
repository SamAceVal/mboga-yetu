import { useState } from 'react';
import { api, ksh, post } from '../api.js';
import { useSession } from '../App.jsx';
import { Err, Status, Tabs, useAction, useLoad } from '../ui.jsx';

export default function Farmer() {
  const { me } = useSession();
  const [tab, setTab] = useState('orders');
  return (
    <>
      <h1>{me.roles.farmer.name} <span className="muted small">{me.roles.farmer.farmer_id}</span></h1>
      <Tabs value={tab} onChange={setTab} tabs={[['orders', 'Orders to harvest'], ['list', 'My price list'], ['pay', 'My payments']]} />
      {tab === 'orders' && <FarmerOrders />}
      {tab === 'list' && <Listings />}
      {tab === 'pay' && <Payments />}
    </>
  );
}

function FarmerOrders() {
  const [orders, reload, err] = useLoad(() => api('/farmer/orders'));
  const { busy, error, run } = useAction();
  if (err) return <Err msg={err} />;
  if (!orders) return <p>Loading…</p>;
  const open = orders.filter((o) => !['Paid out', 'Refunded', 'Buyer confirmed'].includes(o.status));
  if (!open.length) return <section className="card"><p>No orders waiting. Buyers have paid for every order you see here.</p></section>;

  // Harvest list: total per crop for each delivery day.
  const harvest = {};
  for (const o of open) for (const i of o.items) {
    const k = `${o.date}|${i.crop}|${i.unit}`;
    harvest[k] = (harvest[k] || 0) + i.qty;
  }
  return (
    <>
      <section className="card">
        <h2>Harvest list</h2>
        <ul>{Object.entries(harvest).map(([k, q]) => { const [d, c, u] = k.split('|'); return <li key={k}>{d}: <b>{q} {u} {c}</b></li>; })}</ul>
      </section>
      {open.map((o) => {
        const needs = o.items.some((i) => !i.farmer_confirmed_at);
        return (
          <section className="card" key={o.order_id}>
            <div className="row"><h2>{o.order_id} · {o.date}</h2><Status status={o.status} /></div>
            <ul>{o.items.map((i) => <li key={i.line_no}>{i.qty} {i.unit} {i.crop} at {ksh(i.farm_price)} = <b>{ksh(i.qty * i.farm_price)}</b></li>)}</ul>
            <p className="small">You get <b>{ksh(o.payout)}</b> by M-PESA when the buyer confirms delivery.</p>
            {o.rider && <p className="small">Rider: {o.rider.name}, {o.rider.phone}</p>}
            {needs ? (
              <button disabled={busy} onClick={() => run(async () => { await post(`/farmer/orders/${o.order_id}/confirm`); await reload(); })}>
                Confirm I will harvest this
              </button>
            ) : <p className="ok small">✓ You confirmed</p>}
          </section>
        );
      })}
      <Err msg={error} />
    </>
  );
}

export function ListingForm({ meta, onSaved, farmers }) {
  const [f, setF] = useState({ crop: meta.crops[0]?.name, qty_available: '', farm_price: '', broker_price: '', date: meta.tomorrow, farmer_id: farmers?.[0]?.farmer_id });
  const { busy, error, run } = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const unit = meta.crops.find((c) => c.name === f.crop)?.unit || 'kg';
  const step = 5;
  const preview = f.farm_price ? Math.ceil((Number(f.farm_price) * (1 + meta.commission_rate)) / step - 1e-9) * step : null;
  const submit = (e) => {
    e.preventDefault();
    run(async () => { await post(farmers ? '/admin/listings' : '/farmer/listings', f); setF({ ...f, qty_available: '', farm_price: '', broker_price: '' }); onSaved(); });
  };
  return (
    <form className="card grid" onSubmit={submit}>
      <h2>Add to the price list</h2>
      {farmers && (
        <label>Farmer<select value={f.farmer_id} onChange={set('farmer_id')}>{farmers.map((x) => <option key={x.farmer_id} value={x.farmer_id}>{x.farmer_id} {x.name}</option>)}</select></label>
      )}
      <label>Delivery day<input type="date" value={f.date} min={meta.today} onChange={set('date')} /></label>
      <label>Crop<select value={f.crop} onChange={set('crop')}>{meta.crops.map((c) => <option key={c.name}>{c.name}</option>)}</select></label>
      <label>How many {unit} can you harvest?<input type="number" min="0" step="0.5" value={f.qty_available} onChange={set('qty_available')} required /></label>
      <label>Your price per {unit} (KSh)<input type="number" min="1" value={f.farm_price} onChange={set('farm_price')} required /></label>
      <label>What brokers pay you per {unit} (optional)<input type="number" min="0" value={f.broker_price} onChange={set('broker_price')} /></label>
      {preview && <p className="small">Buyers will see <b>KSh {preview}</b> per {unit}: you get KSh {f.farm_price}, Mboga Yetu KSh {preview - f.farm_price}.</p>}
      <button disabled={busy}>Save</button>
      <Err msg={error} />
    </form>
  );
}

function Listings() {
  const { meta } = useSession();
  const [rows, reload, err] = useLoad(() => api('/farmer/listings'));
  const { error, run } = useAction();
  return (
    <>
      <ListingForm meta={meta} onSaved={reload} />
      <section className="card">
        <h2>Listed</h2>
        <Err msg={err || error} />
        {rows?.length === 0 && <p>Nothing listed yet.</p>}
        <table>
          <thead><tr><th>Day</th><th>Crop</th><th>Left</th><th>You get</th><th>Buyer pays</th><th></th></tr></thead>
          <tbody>
            {rows?.map((p) => (
              <tr key={p.id}>
                <td>{p.date}</td><td>{p.crop}</td><td>{p.remaining}/{p.qty_available} {p.unit}</td><td>{ksh(p.farm_price)}</td><td>{ksh(p.buyer_price)}</td>
                <td>{p.remaining === p.qty_available && <button className="link" onClick={() => run(async () => { await api(`/farmer/listings/${p.id}`, { method: 'DELETE' }); reload(); })}>Remove</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function Payments() {
  const [orders, , err] = useLoad(() => api('/farmer/orders'));
  if (err) return <Err msg={err} />;
  if (!orders) return <p>Loading…</p>;
  const paid = orders.filter((o) => o.payment?.status === 'completed');
  const owed = orders.filter((o) => o.payment && o.payment.status !== 'completed');
  const coming = orders.filter((o) => !o.payment && !['Refunded', 'Cancelled'].includes(o.status));
  const sum = (l) => l.reduce((a, o) => a + o.payout, 0);
  return (
    <section className="card">
      <div className="row"><span>On the way (not yet delivered)</span><b>{ksh(sum(coming))}</b></div>
      <div className="row"><span>Owed to you now</span><b>{ksh(sum(owed))}</b></div>
      <div className="row"><span>Paid to you</span><b>{ksh(sum(paid))}</b></div>
      <table>
        <thead><tr><th>Order</th><th>Day</th><th>Amount</th><th>M-PESA</th></tr></thead>
        <tbody>{paid.map((o) => <tr key={o.order_id}><td>{o.order_id}</td><td>{o.date}</td><td>{ksh(o.payout)}</td><td>{o.payment.mpesa_code}</td></tr>)}</tbody>
      </table>
    </section>
  );
}
