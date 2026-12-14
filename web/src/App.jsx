import { createContext, useContext, useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, hasToken, setToken } from './api.js';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import Shop from './pages/Shop.jsx';
import MyOrders from './pages/MyOrders.jsx';
import Farmer from './pages/Farmer.jsx';
import Rider from './pages/Rider.jsx';
import Admin from './pages/Admin.jsx';

const Ctx = createContext(null);
export const useSession = () => useContext(Ctx);

const ROLE_HOME = { admin: '/admin', farmer: '/farmer', rider: '/rider', buyer: '/shop' };
const ROLE_LABEL = { buyer: 'Buy', farmer: 'Farm', rider: 'Deliver', admin: 'Manage' };

export default function App() {
  const [me, setMe] = useState(null);
  const [meta, setMeta] = useState(null);
  const [ready, setReady] = useState(false);
  const loc = useLocation();

  const refreshMe = () =>
    (hasToken() ? api('/me').then(setMe).catch(() => setMe(null)) : Promise.resolve(setMe(null))).finally(() => setReady(true));

  useEffect(() => {
    api('/meta').then(setMeta).catch(() => setMeta({ towns: [], crops: [], error: true }));
    refreshMe();
  }, []);

  const logout = () => { setToken(null); setMe(null); };
  if (!ready || !meta) return <div className="center">Loading…</div>;
  if (meta.error) return <div className="center">Can't reach the Mboga Yetu server. Check your internet and try again.</div>;

  const roles = me ? Object.keys(me.roles) : [];
  const home = roles.length ? ROLE_HOME[['admin', 'farmer', 'rider', 'buyer'].find((r) => me.roles[r])] : '/register';

  return (
    <Ctx.Provider value={{ me, meta, refreshMe, logout }}>
      <header className="top">
        <Link to="/" className="brand">🥬 Mboga Yetu</Link>
        {me && (
          <nav>
            {roles.filter((r) => r !== 'buyer').map((r) => (
              <Link key={r} to={ROLE_HOME[r]} className={loc.pathname.startsWith(ROLE_HOME[r]) ? 'active' : ''}>{ROLE_LABEL[r]}</Link>
            ))}
            {me.roles.buyer && <Link to="/shop" className={loc.pathname === '/shop' ? 'active' : ''}>Shop</Link>}
            {me.roles.buyer && <Link to="/orders" className={loc.pathname === '/orders' ? 'active' : ''}>My orders</Link>}
            <button className="link" onClick={logout}>Log out</button>
          </nav>
        )}
      </header>
      <main>
        {meta.mpesa_mode === 'mock' && <p className="banner">Test mode: M-PESA payments are simulated.</p>}
        <Routes>
          {!me ? (
            <Route path="*" element={<Login onDone={refreshMe} />} />
          ) : (
            <>
              <Route path="/" element={<Navigate to={home} replace />} />
              <Route path="/register" element={<Register />} />
              <Route path="/shop" element={me.roles.buyer ? <Shop /> : <Navigate to="/register" />} />
              <Route path="/orders" element={me.roles.buyer ? <MyOrders /> : <Navigate to="/register" />} />
              {me.roles.farmer && <Route path="/farmer" element={<Farmer />} />}
              {me.roles.rider && <Route path="/rider" element={<Rider />} />}
              {me.roles.admin && <Route path="/admin" element={<Admin />} />}
              <Route path="*" element={<Navigate to={home} replace />} />
            </>
          )}
        </Routes>
      </main>
      <footer>Fresh from named farms · Pay by M-PESA · Farmers paid when you confirm delivery</footer>
    </Ctx.Provider>
  );
}
