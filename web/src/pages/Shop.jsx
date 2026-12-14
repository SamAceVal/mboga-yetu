import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ksh, post } from '../api.js';
import { useSession } from '../App.jsx';
import { cropPhoto, Err, useAction, useLoad } from '../ui.jsx';

export default function Shop() {
  const { me, meta } = useSession();
  const buyer = me.roles.buyer;
  const [date, setDate] = useState(meta.tomorrow);
  const [cart, setCart] = useState({});
  const [cat, , loadErr] = useLoad(() => api(`/catalogue?town=${buyer.town}&date=${date}`), [date]);
  const { busy, error, run } = useAction();
  const nav = useNavigate();

  const items = cat?.items || [];
  const lines = items.filter((i) => cart[i.id] > 0);
  const produce = lines.reduce((a, i) => a + cart[i.id] * i.buyer_price, 0);
  const fee = meta.fees[buyer.buyer_type] || 0;
  const town = meta.towns.find((t) => t.code === buyer.town)?.name;

  const byCrop = {};
  for (const i of items) (byCrop[i.crop] ||= []).push(i);

  const place = () =>
    run(async () => {
      const order = await post('/orders', { items: lines.map((i) => ({ price_id: i.id, qty: cart[i.id] })), channel: window.Capacitor ? 'app' : 'web' });
      await post(`/orders/${order.order_id}/pay`);
      setCart({});
      nav('/orders');
    });

  return (
    <>
      <section className="card">
        <div className="row">
          <h1>Fresh in {town}</h1>
          <label className="inline">Delivery day
            <input type="date" value={date} min={meta.today} onChange={(e) => { setDate(e.target.value); setCart({}); }} />
          </label>
        </div>
        <p className="muted">Every price shows what the farmer gets. Prices are set each evening for the next day.</p>
        <Err msg={loadErr} />
        {cat && items.length === 0 && <p>No produce listed for this day yet. Check back after 5 pm.</p>}
        {Object.entries(byCrop).map(([crop, list]) => (
          <div key={crop} className="crop">
            <div className="crop-head">
              {cropPhoto(crop) ? <img src={cropPhoto(crop)} alt="" loading="lazy" /> : <span className="crop-dot">🥬</span>}
              <h2>{crop}</h2>
            </div>
            {list.map((i) => (
              <div key={i.id} className="listing">
                <div>
                  <b>{ksh(i.buyer_price)}</b> / {i.unit}
                  <div className="muted small">
                    {i.farmer_name}, {i.farm_location} · Farmer {ksh(i.farm_price)} · Mboga Yetu {ksh(i.commission)}
                    {i.market_price ? ` · Market ${ksh(i.market_price)}` : ''}
                  </div>
                  <div className="muted small">{i.remaining} {i.unit} left</div>
                </div>
                <input type="number" min="0" max={i.remaining} step="0.5" className="qty" aria-label={`${crop} quantity`}
                  value={cart[i.id] || ''} placeholder="0"
                  onChange={(e) => setCart({ ...cart, [i.id]: Math.min(Number(e.target.value), i.remaining) })} />
              </div>
            ))}
          </div>
        ))}
      </section>
      {lines.length > 0 && (
        <section className="card sticky">
          <div className="row"><span>Produce</span><b>{ksh(produce)}</b></div>
          <div className="row"><span>Delivery ({buyer.buyer_type.toLowerCase()})</span><b>{ksh(fee)}</b></div>
          <div className="row total"><span>Total</span><b>{ksh(produce + fee)}</b></div>
          <p className="muted small">You will get an M-PESA prompt on {me.phone}. We hold the money until you confirm delivery.</p>
          <button disabled={busy} onClick={place}>Order and pay {ksh(produce + fee)}</button>
          <Err msg={error} />
        </section>
      )}
    </>
  );
}
