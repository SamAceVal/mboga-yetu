import { useState } from 'react';
import { post, setToken } from '../api.js';
import { Err, useAction } from '../ui.jsx';

export default function Login({ onDone }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(null);
  const { busy, error, run } = useAction();

  const ask = (e) => { e.preventDefault(); run(async () => setSent(await post('/auth/otp', { phone }))); };
  const verify = (e) => {
    e.preventDefault();
    run(async () => {
      const r = await post('/auth/verify', { phone: sent.phone, code });
      setToken(r.token);
      await onDone();
    });
  };

  return (
    <section className="card narrow">
      <h1>Karibu Mboga Yetu</h1>
      <p className="muted">Fresh produce from named farms near you, delivered by boda. You pay by M-PESA and the farmer is only paid once you confirm delivery.</p>
      {!sent ? (
        <form onSubmit={ask}>
          <label>Your M-PESA phone number
            <input inputMode="tel" placeholder="07XX XXX XXX" value={phone} onChange={(e) => setPhone(e.target.value)} required />
          </label>
          <button disabled={busy}>Send me a code</button>
        </form>
      ) : (
        <form onSubmit={verify}>
          <p>We sent a 6-digit code to {sent.phone}.</p>
          {sent.dev_code && <p className="banner">Test mode code: <b>{sent.dev_code}</b></p>}
          <label>Code
            <input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required />
          </label>
          <button disabled={busy}>Log in</button>
          <button type="button" className="link" onClick={() => setSent(null)}>Use another number</button>
        </form>
      )}
      <Err msg={error} />
    </section>
  );
}
