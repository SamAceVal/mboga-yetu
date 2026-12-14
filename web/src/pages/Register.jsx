import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { post } from '../api.js';
import { useSession } from '../App.jsx';
import { Err, useAction } from '../ui.jsx';

export default function Register() {
  const { me, meta, refreshMe } = useSession();
  const nav = useNavigate();
  const [f, setF] = useState({ name: '', town: meta.towns[0]?.code || '', buyer_type: 'Household', location: '' });
  const { busy, error, run } = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  if (me.roles.buyer) return <section className="card narrow"><p>You are registered as a buyer ({me.roles.buyer.buyer_id}).</p></section>;

  const submit = (e) => {
    e.preventDefault();
    run(async () => { await post('/buyers/register', f); await refreshMe(); nav('/shop'); });
  };

  return (
    <section className="card narrow">
      <h1>Start buying</h1>
      {Object.keys(me.roles).length > 0 && <p className="muted">You can also buy produce with this number.</p>}
      <form onSubmit={submit}>
        <label>Name or business name<input value={f.name} onChange={set('name')} required /></label>
        <label>Town
          <select value={f.town} onChange={set('town')}>{meta.towns.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select>
        </label>
        <label>I am buying for
          <select value={f.buyer_type} onChange={set('buyer_type')}>
            <option value="Household">My home (delivery {`KSh ${meta.fees.Household}`})</option>
            <option value="Vendor">My shop or kiosk: mama mboga, hotel, school (delivery {`KSh ${meta.fees.Vendor}`})</option>
          </select>
        </label>
        <label>Where should the rider deliver? (estate, landmark, stall)<input value={f.location} onChange={set('location')} required /></label>
        <button disabled={busy}>Register</button>
      </form>
      <Err msg={error} />
    </section>
  );
}
