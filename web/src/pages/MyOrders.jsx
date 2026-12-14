import { useEffect, useState } from 'react';
import { api, ksh, post } from '../api.js';
import { Err, Items, Split, Status, Steps, useAction, useLoad } from '../ui.jsx';

export default function MyOrders() {
  const [orders, reload, err] = useLoad(() => api('/orders/mine'));

  // While an M-PESA prompt is out, check back for the payment.
  const waiting = orders?.some((o) => o.status === 'Ordered' && o.payments.some((p) => p.kind === 'collect' && p.status === 'sent'));
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(reload, 5000);
    return () => clearInterval(t);
  }, [waiting, reload]);

  if (err) return <Err msg={err} />;
  if (!orders) return <p>Loading…</p>;
  if (!orders.length) return <section className="card"><p>No orders yet.</p></section>;
  return orders.map((o) => <BuyerOrder key={o.order_id} order={o} reload={reload} />);
}

function BuyerOrder({ order: o, reload }) {
  const { busy, error, run } = useAction();
  const [problem, setProblem] = useState(null);
  const act = (path, body) => run(async () => { await post(`/orders/${o.order_id}/${path}`, body); await reload(); });
  const prompt = o.payments.find((p) => p.kind === 'collect' && p.status === 'sent');
  const failed = o.status === 'Ordered' && o.payments.some((p) => p.kind === 'collect' && p.status === 'failed');

  return (
    <section className="card">
      <div className="row">
        <h2>{o.order_id} · {o.date}</h2>
        <Status status={o.status} />
      </div>
      <Steps status={o.status} />
      <Items items={o.items} />
      <Split order={o} />
      {o.rider && <p className="small">Rider: {o.rider.name} ({o.rider.phone}){o.promised_by ? `, by ${o.promised_by}` : ''}</p>}
      {o.problem && <p className="warn small">Problem reported: {o.problem}</p>}

      <div className="actions">
        {o.status === 'Ordered' && (
          <>
            {prompt && !failed ? <p className="small">Check your phone and enter your M-PESA PIN…</p> : null}
            {failed && <p className="warn small">The payment didn't go through.</p>}
            <button disabled={busy} onClick={() => act('pay')}>{prompt ? 'Send the prompt again' : `Pay ${ksh(o.total_charged)}`}</button>
          </>
        )}
        {o.status === 'Delivered' && <button disabled={busy} onClick={() => act('confirm')}>I received it, release payment</button>}
        {['Ordered', 'Paid (held)'].includes(o.status) && (
          <button className="secondary" disabled={busy} onClick={() => confirm('Cancel this order? If you paid, you will be refunded.') && act('cancel')}>Cancel order</button>
        )}
        {['Picked up', 'Delivered', 'Buyer confirmed'].includes(o.status) && problem === null && (
          <button className="secondary" onClick={() => setProblem('')}>Report a problem</button>
        )}
      </div>
      {problem !== null && (
        <form className="actions" onSubmit={(e) => { e.preventDefault(); act('problem', { note: problem }).then(() => setProblem(null)); }}>
          <input placeholder="What went wrong? e.g. 2 kg tomatoes bruised" value={problem} onChange={(e) => setProblem(e.target.value)} required />
          <button disabled={busy}>Send</button>
        </form>
      )}
      <Err msg={error} />
    </section>
  );
}
