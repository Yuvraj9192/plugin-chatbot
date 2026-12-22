import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmt, useLoad } from '../api.js';
import { Banner, BarChart, Loading } from '../components.jsx';

export default function Overview() {
  const { data, error, loading, reload } = useLoad(() => api.get('/analytics/overview?days=14'));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function toggle(on) {
    if (on && !window.confirm('Pause the assistant on every site? Visitors will no longer see the chat widget.')) return;
    setBusy(true);
    setErr('');
    try {
      await api.put('/settings', { killSwitch: on });
      await reload();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <Loading />;
  if (error) return <Banner>{error.message}</Banner>;
  const { totals: t, series, attention, killSwitch } = data;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <p>Last 14 days across all connected stores.</p>
        </div>
        <Link className="btn" to="/sites/new">Add a site</Link>
      </div>

      <Banner>{err}</Banner>
      <div className="pause">
        <span>{killSwitch ? <strong>All assistants are paused.</strong> : 'Assistants are running on every active site.'}</span>
        <button type="button" className={killSwitch ? 'btn' : 'btn danger'} disabled={busy} onClick={() => toggle(!killSwitch)}>
          {killSwitch ? 'Resume all sites' : 'Pause all sites'}
        </button>
      </div>

      <dl className="figures">
        <div><dt>Live sites</dt><dd>{t.active} <span className="muted" style={{ fontSize: 16 }}>of {t.sites}</span></dd></div>
        <div><dt>Messages</dt><dd>{fmt(t.messages)}</dd></div>
        <div><dt>Gemini tokens</dt><dd>{fmt(t.tokens)}</dd></div>
        <div><dt>Errors</dt><dd>{fmt(t.errors)}</dd></div>
      </dl>

      <section className="section">
        <h2>Messages per day</h2>
        <BarChart series={series} />
      </section>

      <section className="section">
        <h2>Needs attention</h2>
        {attention.length === 0 ? (
          <p className="muted">Nothing needs attention. Every connected site is responding.</p>
        ) : (
          <ul className="attention">
            {attention.map((a) => (
              <li key={a.id}>
                <Link to={`/sites/${a.id}`}>{a.name}</Link>
                <span>{a.reason}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
