import React from 'react';
import { api, useLoad } from '../api.js';
import { Banner, Loading } from '../components.jsx';

const LABELS = {
  site_created: 'Added site',
  site_updated: 'Changed settings',
  site_deleted: 'Deleted site',
  health_checked: 'Checked connection',
  gemini_key_rotated: 'Replaced Gemini key',
  plugin_secret_rotated: 'Rotated plugin secret',
  plugin_downloaded: 'Downloaded plugin',
  all_sites_paused: 'Paused all sites',
  all_sites_resumed: 'Resumed all sites',
  password_changed: 'Changed password',
};

export default function Audit() {
  const { data, error, loading } = useLoad(() => api.get('/audit?limit=100'));
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Audit log</h1>
          <p>Who changed what in this console.</p>
        </div>
      </div>
      {loading && !data ? <Loading /> : null}
      {error ? <Banner>{error.message}</Banner> : null}
      {data ? (
        <table>
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Site</th></tr></thead>
          <tbody>
            {data.entries.map((e) => (
              <tr key={e._id}>
                <td>{new Date(e.at).toLocaleString()}</td>
                <td>{e.adminEmail}</td>
                <td>{LABELS[e.action] || e.action}</td>
                <td>{e.siteName || ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}
