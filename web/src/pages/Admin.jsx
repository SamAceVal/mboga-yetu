import { useState } from 'react';
import { api, downloadCsv, ksh, pct, post } from '../api.js';
import { useSession } from '../App.jsx';
import { Err, Items, Split, Status, Steps, Tabs, useAction, useLoad } from '../ui.jsx';
import { ListingForm } from './Farmer.jsx';

export default function Admin() {
  const { me } = useSession();
  const owner = !me.roles.admin.town;
  const [tab, setTab] = useState('orders');
  const tabs = [['orders', 'Orders'], ['new', 'New WhatsApp order'], ['prices', 'Price list'], ['payouts', 'Payouts'], ['people', 'People'], ['summary', 'Go-ahead check']];
  if (owner) tabs.push(['settings', 'Settings'], ['data', 'Tracker import/export']);
  return (
    <>
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'orders' && <Orders />}
      {tab === 'new' && <NewOrder onDone={() => setTab('orders')} />}
      {tab === 'prices' && <Prices />}
      {tab === 'payouts' && <Payouts />}
      {tab === 'people' && <People />}
      {tab === 'summary' && <Summary />}
      {tab === 'settings' && <Settings />}
      {tab === 'data' && <Data />}
    </>
  );
}

function TownPicker({ value, onChange, all = true }) {
  const { me, meta } = useSession();
  if (me.roles.admin.town) return null;
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {all && <option value="">All towns</option>}
      {meta.towns.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
    </select>
  );
}

function Orders() {
  const { meta } = useSession();
  const [f, setF] = useState({ town: '', date: meta.tomorrow, status: '' });
  const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const [orders, reload, err] = useLoad(() => api(`/admin/orders?${q}`), [q]);
  const [riders] = useLoad(() => api('/admin/riders'));
  return (
    <>
      <div className="card row filters">
        <TownPicker value={f.town} onChange={(town) => setF({ ...f, town })} />
        <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
          <option value="">Any status</option>
          {meta.statuses.map((s) => <option key={s}>{s}</option>)}
        </select>
        <button className="secondary" onClick={reload}>Refresh</button>
      </div>
      <Err msg={err} />
      {orders?.length === 0 && <p>No orders.</p>}
      {orders?.map((o) => <AdminOrder key={o.order_id} o={o} riders={riders || []} reload={reload} />)}
    </>
  );
}

function AdminOrder({ o, riders, reload }) {
  const { busy, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [rider, setRider] = useState(o.rider_id || '');
  const [promised, setPromised] = useState(o.promised_by || '08:00');
  const [refund, setRefund] = useState('');
  const act = (path, body) => run(async () => { await post(`/admin/orders/${o.order_id}/${path}`, body); await reload(); });
  const townRiders = riders.filter((r) => r.town === o.town);

  return (
    <section className="card">
      <div className="row" onClick={() => setOpen(!open)} style={{ cursor: 'pointer' }}>
        <h2>{o.order_id} · {o.buyer.name} <span className="muted small">{o.buyer_type} · {o.channel}</span></h2>
        <span>{ksh(o.total_charged)} <Status status={o.status} /></span>
      </div>
      <Steps status={o.status} />
      <Items items={o.items} />
      <p className="small">
        {o.buyer.phone} · {o.delivery_location || o.buyer.location}
        {o.mpesa_code && ` · M-PESA ${o.mpesa_code}`}
        {o.rider && ` · Rider ${o.rider.name}`}{o.promised_by && ` by ${o.promised_by}`}
      </p>
      {o.problem && <p className="warn small">Problem: {o.problem}</p>}

      <div className="actions">
        {o.status === 'Ordered' && (
          <>
            <input placeholder="Buyer's M-PESA code" value={code} onChange={(e) => setCode(e.target.value)} />
            <button disabled={busy || !code} onClick={() => act('mark-paid', { mpesa_code: code })}>Mark paid</button>
            <button className="secondary" disabled={busy} onClick={() => act('request-payment')}>Send M-PESA prompt</button>
          </>
        )}
        {o.status === 'Paid (held)' && <button disabled={busy} onClick={() => act('farmer-confirm')}>Farmers confirmed (by phone)</button>}
        {['Ordered', 'Paid (held)', 'Farmer confirmed'].includes(o.status) && (
          <>
            <select value={rider} onChange={(e) => setRider(e.target.value)}>
              <option value="">Rider…</option>
              {townRiders.map((r) => <option key={r.rider_id} value={r.rider_id}>{r.rider_id} {r.name}</option>)}
            </select>
            <input type="time" value={promised} onChange={(e) => setPromised(e.target.value)} title="Promised by" />
            <button className="secondary" disabled={busy || !rider} onClick={() => act('assign', { rider_id: rider, promised_by: promised })}>Assign</button>
          </>
        )}
        {o.status === 'Farmer confirmed' && <button disabled={busy} onClick={() => act('pickup')}>Picked up</button>}
        {o.status === 'Picked up' && <button disabled={busy} onClick={() => act('deliver')}>Delivered</button>}
        {o.status === 'Delivered' && <button disabled={busy} onClick={() => act('confirm')}>Buyer said RECEIVED</button>}
      </div>

      {open && (
        <>
          <Split order={o} />
          {!['Ordered', 'Paid out', 'Refunded', 'Cancelled'].includes(o.status) && (
            <div className="actions">
              <input type="number" placeholder="Partial refund KSh" value={refund} onChange={(e) => setRefund(e.target.value)} />
              <button className="secondary" disabled={busy || !refund} onClick={() => act('refund', { amount: Number(refund), note: 'Partial refund' })}>Refund part</button>
              <button className="danger" disabled={busy} onClick={() => confirm(`Refund all ${ksh(o.total_charged - o.refund)} and close the order?`) && act('refund', { full: true, note: 'Full refund' })}>Full refund</button>
            </div>
          )}
          {o.status === 'Ordered' && <button className="danger" disabled={busy} onClick={() => act('cancel', { reason: 'Cancelled by helper' })}>Cancel</button>}
          <h3>History</h3>
          <ul className="small">{o.events.map((e, i) => <li key={i}>{new Date(e.at).toLocaleString('en-KE')}: {e.status}{e.note ? `: ${e.note}` : ''}</li>)}</ul>
        </>
      )}
      <Err msg={error} />
    </section>
  );
}

function NewOrder({ onDone }) {
  const { meta, me } = useSession();
  const [b, setB] = useState({ buyer_phone: '', buyer_name: '', town: me.roles.admin.town || meta.towns[0]?.code, buyer_type: 'Household', location: '', mpesa_code: '', promised_by: '08:00', date: meta.tomorrow });
  const [qty, setQty] = useState({});
  const [cat] = useLoad(() => api(`/catalogue?town=${b.town}&date=${b.date}`), [b.town, b.date]);
  const { busy, error, run } = useAction();
  const set = (k) => (e) => setB({ ...b, [k]: e.target.value });
  const items = (cat?.items || []).filter((i) => qty[i.id] > 0).map((i) => ({ price_id: i.id, qty: qty[i.id] }));
  const submit = (e) => {
    e.preventDefault();
    run(async () => { await post('/admin/orders', { ...b, items }); onDone(); });
  };
  return (
    <form className="card grid" onSubmit={submit}>
      <h2>Order taken on WhatsApp or by phone</h2>
      <p className="muted small">New buyers are registered automatically with the next buyer ID.</p>
      <label>Buyer phone<input inputMode="tel" value={b.buyer_phone} onChange={set('buyer_phone')} required /></label>
      <label>Name (new buyers)<input value={b.buyer_name} onChange={set('buyer_name')} /></label>
      <label>Town<TownPicker all={false} value={b.town} onChange={(town) => setB({ ...b, town })} /></label>
      <label>Buyer type<select value={b.buyer_type} onChange={set('buyer_type')}><option>Household</option><option>Vendor</option></select></label>
      <label>Location / landmark<input value={b.location} onChange={set('location')} /></label>
      <label>Delivery day<input type="date" value={b.date} onChange={set('date')} /></label>
      <label>Promised by<input type="time" value={b.promised_by} onChange={set('promised_by')} /></label>
      <label>M-PESA code (if already paid)<input value={b.mpesa_code} onChange={set('mpesa_code')} /></label>
      <h3>Items</h3>
      {cat?.items.length === 0 && <p>No price list for this day yet.</p>}
      {cat?.items.map((i) => (
        <div className="listing" key={i.id}>
          <span>{i.crop} · {i.farmer_name} · {ksh(i.buyer_price)}/{i.unit} · {i.remaining} left</span>
          <input type="number" className="qty" min="0" max={i.remaining} step="0.5" value={qty[i.id] || ''} onChange={(e) => setQty({ ...qty, [i.id]: Number(e.target.value) })} />
        </div>
      ))}
      <button disabled={busy || !items.length}>Create order</button>
      <Err msg={error} />
    </form>
  );
}

function Prices() {
  const { meta, me } = useSession();
  const [town, setTown] = useState(me.roles.admin.town || meta.towns[0]?.code);
  const [date, setDate] = useState(meta.tomorrow);
  const [rows, reload, err] = useLoad(() => api(`/admin/listings?town=${town}&date=${date}`), [town, date]);
  const [farmers] = useLoad(() => api(`/admin/farmers?town=${town}`), [town]);
  return (
    <>
      <div className="card row filters">
        <TownPicker all={false} value={town} onChange={setTown} />
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      {farmers?.length > 0 && <ListingForm key={town} meta={meta} farmers={farmers} onSaved={reload} />}
      <section className="card">
        <h2>Price list for {date}</h2>
        <Err msg={err} />
        <p className="muted small">Copy this into the WhatsApp price list. Each line shows the farmer's share.</p>
        <pre className="wa">{rows?.map((p) => `${p.crop}, 1 ${p.unit}: KSh ${p.buyer_price}\n  Farmer (${p.farmer_name}) KSh ${p.farm_price} · Mboga Yetu KSh ${p.commission} · ${p.remaining} ${p.unit} left`).join('\n')}</pre>
      </section>
    </>
  );
}

function Payouts() {
  const [rows, reload, err] = useLoad(() => api('/admin/payments'));
  const { busy, error, run } = useAction();
  const [codes, setCodes] = useState({});
  const KIND = { payout_farmer: 'Farmer', payout_rider: 'Rider', refund: 'Refund' };
  return (
    <section className="card">
      <h2>Payouts and refunds to send</h2>
      <p className="muted small">Send from the float by M-PESA and enter the code, or use “Send by M-PESA” once B2C is set up.</p>
      <Err msg={err || error} />
      {rows?.length === 0 && <p>Everyone is paid.</p>}
      <table>
        <thead><tr><th>Order</th><th>To</th><th>Phone</th><th>Amount</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {rows?.map((p) => (
            <tr key={p.id}>
              <td>{p.order_id}</td>
              <td>{KIND[p.kind]}: {p.party_name || p.party_id}</td>
              <td>{p.phone}</td>
              <td>{ksh(p.amount)}</td>
              <td>{p.status}{p.note ? ` (${p.note})` : ''}</td>
              <td className="actions">
                <input placeholder="M-PESA code" value={codes[p.id] || ''} onChange={(e) => setCodes({ ...codes, [p.id]: e.target.value })} />
                <button disabled={busy || !codes[p.id]} onClick={() => run(async () => { await post(`/admin/payments/${p.id}/complete`, { mpesa_code: codes[p.id] }); reload(); })}>Paid</button>
                <button className="secondary" disabled={busy || p.status === 'sent'} onClick={() => run(async () => { await post(`/admin/payments/${p.id}/send`); reload(); })}>Send by M-PESA</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function People() {
  const [kind, setKind] = useState('farmers');
  return (
    <>
      <Tabs value={kind} onChange={setKind} tabs={[['farmers', 'Farmers'], ['riders', 'Riders'], ['buyers', 'Buyers']]} />
      <PeopleList key={kind} kind={kind} />
    </>
  );
}

const FIELDS = {
  farmers: [['name', 'Name'], ['phone', 'M-PESA phone'], ['farm_location', 'Farm location'], ['crops', 'Crops']],
  riders: [['name', 'Name'], ['phone', 'M-PESA phone']],
  buyers: [['name', 'Name'], ['phone', 'Phone'], ['location', 'Location / landmark']],
};

function PeopleList({ kind }) {
  const { meta, me } = useSession();
  const [rows, reload, err] = useLoad(() => api(`/admin/${kind}`));
  const [f, setF] = useState({ town: me.roles.admin.town || meta.towns[0]?.code, buyer_type: 'Household' });
  const { busy, error, run } = useAction();
  const idKey = { farmers: 'farmer_id', riders: 'rider_id', buyers: 'buyer_id' }[kind];
  return (
    <>
      <form className="card grid" onSubmit={(e) => { e.preventDefault(); run(async () => { await post(`/admin/${kind}`, f); setF({ town: f.town, buyer_type: f.buyer_type }); reload(); }); }}>
        <h2>Add {kind.slice(0, -1)}</h2>
        {FIELDS[kind].map(([k, label]) => <label key={k}>{label}<input value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} required={k === 'name' || k === 'phone'} /></label>)}
        <label>Town<TownPicker all={false} value={f.town} onChange={(town) => setF({ ...f, town })} /></label>
        {kind === 'buyers' && <label>Type<select value={f.buyer_type} onChange={(e) => setF({ ...f, buyer_type: e.target.value })}><option>Household</option><option>Vendor</option></select></label>}
        <button disabled={busy}>Add</button>
        <Err msg={error} />
      </form>
      <section className="card">
        <Err msg={err} />
        <table>
          <thead><tr><th>ID</th>{FIELDS[kind].map(([k, l]) => <th key={k}>{l}</th>)}{kind === 'buyers' && <th>Type</th>}</tr></thead>
          <tbody>{rows?.map((r) => <tr key={r[idKey]}><td>{r[idKey]}</td>{FIELDS[kind].map(([k]) => <td key={k}>{r[k]}</td>)}{kind === 'buyers' && <td>{r.buyer_type}</td>}</tr>)}</tbody>
        </table>
      </section>
    </>
  );
}

const METRIC_LABEL = {
  farmer_gain_vs_broker: 'Farmer gain vs broker price',
  buyer_price_vs_market: 'Buyer price vs market price',
  delivery_cost_covered: 'Delivery fees minus rider pay',
  repeat_buyers: 'Repeat buyers',
  spoilage: 'Spoilage',
  on_time_delivery: 'On-time delivery',
};

function Summary() {
  const { meta } = useSession();
  const [rows, , err] = useLoad(() => api('/admin/summary'));
  const name = (c) => meta.towns.find((t) => t.code === c)?.name || c;
  return (
    <>
      <Err msg={err} />
      {rows?.map((t) => (
        <section className="card" key={t.town}>
          <h2>{name(t.town)}</h2>
          <p>{t.orders} orders · {t.buyers} buyers · {ksh(t.sales)} sales</p>
          <table>
            <thead><tr><th>Measure</th><th>Now</th><th>Target</th><th></th></tr></thead>
            <tbody>
              {Object.entries(t.metrics).map(([k, m]) => (
                <tr key={k}>
                  <td>{METRIC_LABEL[k]}</td>
                  <td>{m.unit === 'KSh' ? (m.value == null ? '–' : ksh(m.value)) : pct(m.value)}</td>
                  <td>{m.better === 'higher' ? '≥ ' : '≤ '}{m.unit === 'KSh' ? ksh(m.target) : pct(m.target)}</td>
                  <td>{m.met == null ? '' : m.met ? '✅' : '❌'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}

const SETTING_LABEL = {
  commission_rate: 'Commission (fraction of farm price, 0.10 = 10%)',
  delivery_fee_vendor: 'Delivery fee: vendor (KSh)',
  delivery_fee_household: 'Delivery fee: household (KSh)',
  rider_pay: 'Rider pay per delivery (KSh)',
  price_rounding: 'Round buyer prices up to (KSh)',
  payout_mode: 'Payouts: manual or auto (auto sends M-PESA B2C on confirmation)',
  week1_start: 'Pilot week 1 starts',
};

function Settings() {
  const [s, setS] = useState(null);
  useLoad(() => api('/admin/settings').then(setS));
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);
  if (!s) return <p>Loading…</p>;
  return (
    <form className="card grid" onSubmit={(e) => { e.preventDefault(); run(async () => { setS(await api('/admin/settings', { method: 'PUT', body: s })); setSaved(true); }); }}>
      <h2>Settings</h2>
      <p className="muted small">These start as the pilot tracker's placeholders. New prices use them from the next listing; existing orders keep their prices.</p>
      {Object.entries(SETTING_LABEL).map(([k, label]) => (
        <label key={k}>{label}<input value={s[k] ?? ''} onChange={(e) => { setSaved(false); setS({ ...s, [k]: e.target.value }); }} /></label>
      ))}
      <button disabled={busy}>Save</button>
      {saved && <p className="ok">Saved.</p>}
      <Err msg={error} />
    </form>
  );
}

function Data() {
  const { busy, error, run } = useAction();
  const [msg, setMsg] = useState(null);
  const TABS = [['buyers', 'Buyers'], ['farmers', 'Farmers'], ['riders', 'Riders'], ['price-list', 'Price list'], ['orders', 'Orders']];
  const upload = (tab) => (e) => {
    const file = e.target.files[0];
    if (!file) return;
    run(async () => {
      const r = await api(`/admin/import/${tab}`, { method: 'POST', body: await file.text() });
      setMsg(`${r.imported} rows imported into ${tab}.`);
      e.target.value = '';
    });
  };
  return (
    <section className="card">
      <h2>Pilot tracker</h2>
      <p className="muted small">
        The WhatsApp pilot and the app share one set of IDs. Save a tracker tab as CSV and import it here (people first, then price list, then orders).
        Export gives the same columns as the tracker, so you can paste app orders back into the spreadsheet.
      </p>
      <table>
        <thead><tr><th>Tab</th><th>Import CSV</th><th>Export CSV</th></tr></thead>
        <tbody>
          {TABS.map(([k, label]) => (
            <tr key={k}>
              <td>{label}</td>
              <td><input type="file" accept=".csv,text/csv" disabled={busy} onChange={upload(k)} /></td>
              <td><button className="secondary" onClick={() => run(() => downloadCsv(`/admin/export/${k}.csv`, `mboga-${k}.csv`))}>Download</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {msg && <p className="ok">{msg}</p>}
      <Err msg={error} />
    </section>
  );
}
