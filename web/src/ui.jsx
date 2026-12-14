import photos from './photos.json';
import { useEffect, useState, useCallback } from 'react';
import { ksh } from './api.js';

export const FLOW = ['Ordered', 'Paid (held)', 'Farmer confirmed', 'Picked up', 'Delivered', 'Buyer confirmed', 'Paid out'];

/** Load data and keep an error message; reload() refetches. */
export function useLoad(fn, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => {
    setError(null);
    return fn().then(setData).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { load(); }, [load]);
  return [data, load, error];
}

/** Wrap an action: shows a busy state and any error. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try { return await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return { busy, error, run, setError };
}

export const Err = ({ msg }) => (msg ? <p className="error">{msg}</p> : null);

export function Status({ status }) {
  const cls = status === 'Paid out' ? 'ok' : status === 'Cancelled' || status === 'Refunded' ? 'bad' : 'mid';
  return <span className={`pill ${cls}`}>{status}</span>;
}

export function Steps({ status }) {
  if (status === 'Cancelled' || status === 'Refunded') return null;
  const at = FLOW.indexOf(status);
  return (
    <ol className="steps">
      {FLOW.map((s, i) => <li key={s} className={i <= at ? 'done' : ''} title={s}>{s}</li>)}
    </ol>
  );
}

/** The visible price split: the promise that makes Mboga Yetu different from brokers. */
export function Split({ order }) {
  const s = order.split;
  const names = Object.fromEntries(order.items.map((i) => [i.farmer_id, i.farmer_name]));
  return (
    <table className="split">
      <tbody>
        {Object.entries(s.farmers).map(([id, amt]) => (
          <tr key={id}><td>Farmer: {names[id] || id}</td><td>{ksh(amt)}</td></tr>
        ))}
        <tr><td>Rider</td><td>{ksh(s.rider)}</td></tr>
        <tr><td>Mboga Yetu</td><td>{ksh(s.platform)}</td></tr>
        {s.refund > 0 && <tr><td>Refunded to you</td><td>{ksh(s.refund)}</td></tr>}
        <tr className="total"><td>You paid</td><td>{ksh(order.total_charged)}</td></tr>
      </tbody>
    </table>
  );
}

export function Items({ items }) {
  return (
    <ul className="items">
      {items.map((i) => (
        <li key={i.line_no}>
          <b>{i.qty} {i.unit} {i.crop}</b> from {i.farmer_name || i.farmer_id}
          {i.farm_location ? `, ${i.farm_location}` : ''} · {ksh(i.buyer_price)}/{i.unit}
          {i.qty_rejected > 0 && <span className="warn"> · {i.qty_rejected} rejected</span>}
        </li>
      ))}
    </ul>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <nav className="tabs">
      {tabs.map(([k, label]) => (
        <button key={k} className={value === k ? 'active' : ''} onClick={() => onChange(k)}>{label}</button>
      ))}
    </nav>
  );
}


/** Path of a sample photo, or null if it hasn't been downloaded (see scripts/fetch-stock-photos.mjs). */
export function photo(slot) {
  return photos[slot] ? `./img/${slot}.jpg` : null;
}
export const cropPhoto = (crop) => photo('crop-' + crop.toLowerCase().trim().replace(/\s+/g, '-'));
