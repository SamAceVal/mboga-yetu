import { api, ksh, post } from '../api.js';
import { useSession } from '../App.jsx';
import { Err, Status, useAction, useLoad } from '../ui.jsx';

export default function Rider() {
  const { me } = useSession();
  const [orders, reload, err] = useLoad(() => api('/rider/orders'));
  const { busy, error, run } = useAction();
  const act = (id, step) => run(async () => { await post(`/rider/orders/${id}/${step}`); await reload(); });

  if (err) return <Err msg={err} />;
  if (!orders) return <p>Loading…</p>;
  const open = orders.filter((o) => ['Paid (held)', 'Farmer confirmed', 'Picked up', 'Delivered'].includes(o.status));
  const done = orders.filter((o) => ['Buyer confirmed', 'Paid out'].includes(o.status));
  const earned = (l) => l.reduce((a, o) => a + o.rider_pay, 0);
  const paid = done.filter((o) => o.payments.some((p) => p.kind === 'payout_rider' && p.status === 'completed'));

  return (
    <>
      <h1>{me.roles.rider.name} <span className="muted small">{me.roles.rider.rider_id}</span></h1>
      <section className="card">
        <div className="row"><span>Trips waiting for pay</span><b>{ksh(earned(done) - earned(paid))}</b></div>
        <div className="row"><span>Paid to you</span><b>{ksh(earned(paid))}</b></div>
      </section>
      {open.length === 0 && <section className="card"><p>No deliveries assigned right now.</p></section>}
      {open.map((o) => {
        const farms = {};
        for (const i of o.items) (farms[i.farmer_id] ||= { name: i.farmer_name, where: i.farm_location, items: [] }).items.push(i);
        return (
          <section className="card" key={o.order_id}>
            <div className="row"><h2>{o.order_id} · {o.date}{o.promised_by ? ` · by ${o.promised_by}` : ''}</h2><Status status={o.status} /></div>
            <h3>Collect</h3>
            <ul>
              {Object.values(farms).map((f) => (
                <li key={f.name}><b>{f.name}</b>, {f.where}: {f.items.map((i) => `${i.qty} ${i.unit} ${i.crop}`).join(', ')}</li>
              ))}
            </ul>
            <h3>Deliver to</h3>
            <p><b>{o.buyer.name}</b>, {o.delivery_location || o.buyer.location} · <a href={`tel:${o.buyer.phone}`}>{o.buyer.phone}</a></p>
            {o.status === 'Paid (held)' && <p className="muted small">Waiting for the farm to confirm the harvest.</p>}
            {o.status === 'Farmer confirmed' && <button disabled={busy} onClick={() => act(o.order_id, 'pickup')}>Picked up, weighed and packed</button>}
            {o.status === 'Picked up' && <button disabled={busy} onClick={() => act(o.order_id, 'deliver')}>Delivered</button>}
            {o.status === 'Delivered' && <p className="muted small">Waiting for the buyer to confirm. You are paid {ksh(o.rider_pay)} once they do.</p>}
          </section>
        );
      })}
      <Err msg={error} />
    </>
  );
}
