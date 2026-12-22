import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ago, api, fmt, useLoad } from '../api.js';
import { Banner, Lamp, Loading, siteStatus } from '../components.jsx';

export default function Sites() {
  const { data, error, loading } = useLoad(() => api.get('/sites'));
  const navigate = useNavigate();

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Sites</h1>
          <p>Every store using the assistant.</p>
        </div>
        <Link className="btn" to="/sites/new">Add a site</Link>
      </div>

      {loading && !data ? <Loading /> : null}
      {error ? <Banner>{error.message}</Banner> : null}
      {data && data.sites.length === 0 ? (
        <div className="empty">
          <h3>No sites yet</h3>
          <p>Add a store with its Gemini key to generate the WordPress plugin for it.</p>
          <Link className="btn" to="/sites/new">Add the first site</Link>
        </div>
      ) : null}
      {data && data.sites.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th>Store</th>
              <th>Status</th>
              <th>Model</th>
              <th className="num">Messages (7 days)</th>
              <th>Last active</th>
            </tr>
          </thead>
          <tbody>
            {data.sites.map((s) => {
              const st = siteStatus(s);
              return (
                <tr key={s.id} className="click" onClick={() => navigate(`/sites/${s.id}`)}>
                  <td>
                    <Link to={`/sites/${s.id}`} className="site-name" onClick={(e) => e.stopPropagation()}>{s.name}</Link>
                    <div className="site-url">{s.url.replace(/^https?:\/\//, '')}</div>
                  </td>
                  <td><span className="status-cell"><Lamp state={st.state} />{st.label}</span></td>
                  <td>{s.model}</td>
                  <td className="num">{fmt(s.usage7d.messages)}</td>
                  <td>{ago(s.lastActiveAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
    </>
  );
}
