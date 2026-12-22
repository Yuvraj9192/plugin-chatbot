import React, { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { api, getToken, setToken } from './api.js';
import Login from './pages/Login.jsx';
import Overview from './pages/Overview.jsx';
import Sites from './pages/Sites.jsx';
import NewSite from './pages/NewSite.jsx';
import SiteDetail from './pages/SiteDetail.jsx';
import Audit from './pages/Audit.jsx';

export default function App() {
  const [admin, setAdmin] = useState(null);
  const [ready, setReady] = useState(!getToken());

  useEffect(() => {
    if (getToken()) {
      api.get('/auth/me').then((d) => setAdmin(d.admin)).catch(() => setToken(null)).finally(() => setReady(true));
    }
    const out = () => setAdmin(null);
    window.addEventListener('aisa:signout', out);
    return () => window.removeEventListener('aisa:signout', out);
  }, []);

  if (!ready) return null;
  if (!admin) return <Login onSignedIn={setAdmin} />;

  const signOut = () => {
    setToken(null);
    setAdmin(null);
  };

  return (
    <div className="shell">
      <aside className="rail">
        <div className="brand">
          Shop Assistant<small>Console</small>
        </div>
        <nav aria-label="Main">
          <NavLink to="/" end>Overview</NavLink>
          <NavLink to="/sites">Sites</NavLink>
          <NavLink to="/audit">Audit log</NavLink>
        </nav>
        <div className="rail-foot">
          {admin.email}
          <br />
          <button type="button" onClick={signOut}>Sign out</button>
        </div>
      </aside>
      <main className="main">
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/sites" element={<Sites />} />
          <Route path="/sites/new" element={<NewSite />} />
          <Route path="/sites/:id" element={<SiteDetail />} />
          <Route path="/audit" element={<Audit />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}
