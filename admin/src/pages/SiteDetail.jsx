import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ago, api, downloadPlugin, fmt, useLoad } from '../api.js';
import { Banner, BarChart, Field, Lamp, Loading, siteStatus } from '../components.jsx';
import { MODELS } from './NewSite.jsx';

const TABS = [
  ['overview', 'Overview'],
  ['setup', 'Install plugin'],
  ['settings', 'Settings'],
  ['conversations', 'Conversations'],
  ['keys', 'Keys and danger zone'],
];

export default function SiteDetail() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useLoad(() => api.get(`/sites/${id}`), [id]);
  const [msg, setMsg] = useState(null); // { kind, text }
  const [busy, setBusy] = useState(false);

  if (loading && !data) return <Loading />;
  if (error) return <Banner>{error.message}</Banner>;
  const site = data.site;
  const st = siteStatus(site);
  const tab = params.get('tab') || (site.status === 'pending' ? 'setup' : 'overview');
  const goTab = (t) => setParams({ tab: t }, { replace: true });

  async function run(fn, okText) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fn();
      if (okText) setMsg({ kind: 'ok', text: typeof okText === 'function' ? okText(res) : okText });
      await reload();
      return res;
    } catch (e) {
      setMsg({ kind: 'error', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  const check = () =>
    run(() => api.post(`/sites/${id}/health`), (r) => (r.ok ? 'Connected. The plugin responded and the store is live.' : null)).then(() => {});
  const setStatus = (status) => run(() => api.patch(`/sites/${id}`, { status }), status === 'active' ? 'The assistant is live again.' : 'The assistant is paused on this site.');

  const reached = [true, site.health?.ok === true, site.status === 'active'];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{site.name}</h1>
          <p>
            <a href={site.url} target="_blank" rel="noopener noreferrer">{site.url.replace(/^https?:\/\//, '')}</a>
            {'  '}
            <span className="status-cell" style={{ display: 'inline-flex', marginLeft: 12 }}><Lamp state={st.state} />{st.label}</span>
          </p>
        </div>
        <div className="actions">
          <button className="btn secondary" disabled={busy} onClick={check}>Check connection</button>
          {site.status === 'active' ? (
            <button className="btn secondary" disabled={busy} onClick={() => setStatus('suspended')}>Pause</button>
          ) : site.status === 'suspended' ? (
            <button className="btn" disabled={busy} onClick={() => setStatus('active')}>Resume</button>
          ) : null}
        </div>
      </div>

      <ol className="tracker" aria-label="Setup progress">
        {['Key verified', 'Plugin connected', 'Live'].map((label, i) => (
          <li key={label} className={reached[i] ? 'reached' : ''}>
            <Lamp state={reached[i] ? 'ok' : i === 1 && site.health?.ok === false ? 'bad' : 'off'} label={reached[i] ? 'Done' : 'Not yet'} />
            {label}
          </li>
        ))}
      </ol>

      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      {!msg && site.health?.ok === false && site.health.error ? <Banner kind="warn">Last connection check failed: {site.health.error}</Banner> : null}

      <div className="tabs" role="tablist">
        {TABS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => goTab(key)}>{label}</button>
        ))}
      </div>

      {tab === 'overview' ? <OverviewTab site={site} /> : null}
      {tab === 'setup' ? <SetupTab site={site} busy={busy} check={check} run={run} /> : null}
      {tab === 'settings' ? <SettingsTab site={site} run={run} busy={busy} /> : null}
      {tab === 'conversations' ? <ConversationsTab site={site} /> : null}
      {tab === 'keys' ? <KeysTab site={site} run={run} busy={busy} goTab={goTab} navigate={navigate} /> : null}
    </>
  );
}

/* ------------------------------------------------------------------ overview */

function OverviewTab({ site }) {
  const { data } = useLoad(() => api.get(`/sites/${site.id}/usage?days=14`), [site.id]);
  const h = site.health || {};
  const sum = (k) => (data ? data.series.reduce((a, r) => a + r[k], 0) : 0);
  return (
    <>
      {data ? (
        <>
          <dl className="figures">
            <div><dt>Messages (14 days)</dt><dd>{fmt(sum('messages'))}</dd></div>
            <div><dt>Gemini tokens</dt><dd>{fmt(sum('tokensIn') + sum('tokensOut'))}</dd></div>
            <div><dt>Tool calls</dt><dd>{fmt(sum('toolCalls'))}</dd></div>
            <div><dt>Errors</dt><dd>{fmt(sum('errors'))}</dd></div>
          </dl>
          <section className="section"><h2>Messages per day</h2><BarChart series={data.series} /></section>
        </>
      ) : <Loading />}

      <h2 style={{ marginBottom: 12 }}>Connection</h2>
      <dl className="kv">
        <dt>Last checked</dt><dd>{h.checkedAt ? ago(h.checkedAt) : 'Never'}</dd>
        <dt>Store name</dt><dd>{h.storeName || '-'}</dd>
        <dt>WordPress</dt><dd>{h.wpVersion || '-'}</dd>
        <dt>WooCommerce</dt><dd>{h.wcVersion || '-'}</dd>
        <dt>Plugin version</dt><dd>{h.pluginVersion || '-'}</dd>
        <dt>Currency</dt><dd>{h.currency || '-'}</dd>
        <dt>Model</dt><dd>{site.model}</dd>
        <dt>Last Gemini error</dt>
        <dd>{site.lastError?.code ? `${site.lastError.code}: ${site.lastError.message} (${ago(site.lastError.at)})` : 'None'}</dd>
      </dl>
    </>
  );
}

/* ------------------------------------------------------------------ setup */

function SetupTab({ site, busy, check, run }) {
  return (
    <>
      <ol className="steps">
        <li>
          <strong>Download the plugin.</strong> It is built for this store and already contains its connection secret, so send it to the owner through a private channel.
          <div className="actions" style={{ marginTop: 8 }}>
            <button className="btn" disabled={busy} onClick={() => run(() => downloadPlugin(site.id), 'Plugin downloaded.')}>Download ai-shop-assistant.zip</button>
          </div>
        </li>
        <li>
          <strong>Install it on WordPress.</strong> In the store's admin go to Plugins, Add New Plugin, Upload Plugin, choose the zip and activate it. WooCommerce must be active.
        </li>
        <li>
          <strong>Check the connection.</strong> The platform calls the plugin and, if it answers, switches the assistant on for visitors.
          <div className="actions" style={{ marginTop: 8 }}>
            <button className="btn" disabled={busy} onClick={check}>Check connection</button>
          </div>
        </li>
      </ol>
      <p className="muted" style={{ maxWidth: 640 }}>
        If the check fails: confirm the site address matches exactly (https and www), that the REST API is not blocked by a security plugin or firewall, and that the server clock is accurate.
      </p>
    </>
  );
}

/* ------------------------------------------------------------------ settings */

function SettingsTab({ site, run, busy }) {
  const s = site.settings;
  const [f, setF] = useState({
    name: site.name,
    model: site.model,
    botName: s.botName,
    welcomeMessage: s.welcomeMessage,
    persona: s.persona || '',
    themeColor: s.themeColor,
    position: s.position,
    rateLimitPerMin: String(s.rateLimitPerMin),
    dailyMessageCap: String(s.dailyMessageCap),
    maxMessageChars: String(s.maxMessageChars),
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  function save(e) {
    e.preventDefault();
    const body = {
      name: f.name,
      model: f.model,
      settings: {
        botName: f.botName,
        welcomeMessage: f.welcomeMessage,
        persona: f.persona,
        themeColor: f.themeColor,
        position: f.position,
        rateLimitPerMin: Number(f.rateLimitPerMin),
        dailyMessageCap: Number(f.dailyMessageCap),
        maxMessageChars: Number(f.maxMessageChars),
      },
    };
    run(() => api.patch(`/sites/${site.id}`, body), 'Settings saved. Visitors see the changes on their next page load.');
  }

  return (
    <form onSubmit={save}>
      <div className="grid-2">
        <Field label="Store name"><input value={f.name} onChange={set('name')} required minLength={2} maxLength={80} /></Field>
        <Field label="Model" hint="A changed model is tested with the stored key before saving.">
          <input list="models-edit" value={f.model} onChange={set('model')} required />
          <datalist id="models-edit">{MODELS.map((m) => <option key={m} value={m} />)}</datalist>
        </Field>
        <Field label="Assistant name"><input value={f.botName} onChange={set('botName')} required maxLength={40} /></Field>
        <Field label="Chat button position">
          <select value={f.position} onChange={set('position')}><option value="right">Bottom right</option><option value="left">Bottom left</option></select>
        </Field>
      </div>
      <Field label="Welcome message"><input value={f.welcomeMessage} onChange={set('welcomeMessage')} maxLength={300} /></Field>
      <Field label="Extra instructions" hint="Tone, store policies, things to promote or avoid. Added to the assistant's base rules, which cannot be overridden.">
        <textarea value={f.persona} onChange={set('persona')} maxLength={1500} />
      </Field>
      <Field label="Brand colour">
        <span className="row">
          <input type="color" value={f.themeColor} onChange={set('themeColor')} aria-label="Pick colour" />
          <input value={f.themeColor} onChange={set('themeColor')} pattern="^#[0-9a-fA-F]{6}$" style={{ maxWidth: 140 }} />
        </span>
      </Field>
      <div className="grid-2">
        <Field label="Messages per minute, per visitor"><input type="number" min="1" max="600" value={f.rateLimitPerMin} onChange={set('rateLimitPerMin')} /></Field>
        <Field label="Daily message cap" hint="0 means no cap."><input type="number" min="0" value={f.dailyMessageCap} onChange={set('dailyMessageCap')} /></Field>
        <Field label="Longest message (characters)"><input type="number" min="50" max="4000" value={f.maxMessageChars} onChange={set('maxMessageChars')} /></Field>
      </div>
      <button className="btn" disabled={busy}>Save changes</button>
    </form>
  );
}

/* ------------------------------------------------------------------ conversations */

const WHO = { user: 'Customer', assistant: 'Assistant', tool: 'Tool call', system: 'Event' };

function ConversationsTab({ site }) {
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState(null);
  const list = useLoad(() => api.get(`/sites/${site.id}/conversations?page=${page}`), [site.id, page]);
  const convo = useLoad(() => (sel ? api.get(`/sites/${site.id}/conversations/${sel}`) : Promise.resolve(null)), [site.id, sel]);

  useEffect(() => setSel(null), [page]);
  if (list.loading && !list.data) return <Loading />;
  if (list.error) return <Banner>{list.error.message}</Banner>;
  const { conversations, pages, total } = list.data;
  if (!total) return <p className="muted">No conversations yet. They appear here as visitors chat.</p>;

  return (
    <div className="split">
      <div>
        <ul className="convo-list">
          {conversations.map((c) => (
            <li key={c.id}>
              <button type="button" aria-current={sel === c.id} onClick={() => setSel(c.id)}>
                <div>{c.preview || '(no message)'}</div>
                <div className="meta">{c.subject === 'guest' ? 'Guest' : 'Logged-in customer'} · {c.messageCount} messages · {ago(c.lastMessageAt)}</div>
              </button>
            </li>
          ))}
        </ul>
        {pages > 1 ? (
          <div className="actions" style={{ marginTop: 12 }}>
            <button className="btn secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</button>
            <span className="muted">Page {page} of {pages}</span>
            <button className="btn secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Older</button>
          </div>
        ) : null}
      </div>
      <div className="transcript" aria-live="polite">
        {!sel ? <p className="muted">Select a conversation to read it.</p> : null}
        {sel && convo.loading ? <Loading /> : null}
        {convo.data?.conversation
          ? convo.data.conversation.transcript.map((t, i) => (
              <div key={i} className={`t-row ${t.role}`}>
                <div className="t-who">{WHO[t.role] || t.role}{t.at ? ` · ${new Date(t.at).toLocaleTimeString()}` : ''}</div>
                <div className="t-text">{t.text}</div>
              </div>
            ))
          : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ keys + danger zone */

function KeysTab({ site, run, busy, goTab, navigate }) {
  const [key, setKey] = useState('');

  async function replaceKey(e) {
    e.preventDefault();
    const r = await run(() => api.post(`/sites/${site.id}/gemini-key`, { geminiKey: key }), 'Gemini key replaced and tested.');
    if (r) setKey('');
  }
  async function rotate() {
    if (!window.confirm('Rotate the plugin secret? The current plugin stops working until the owner installs the newly downloaded build.')) return;
    const r = await run(() => api.post(`/sites/${site.id}/rotate-secret`), 'Secret rotated. Download and install the new plugin build.');
    if (r) goTab('setup');
  }
  async function remove() {
    if (!window.confirm(`Delete ${site.name}? Its conversations and usage history are removed permanently.`)) return;
    const r = await run(() => api.del(`/sites/${site.id}`));
    if (r) navigate('/sites');
  }

  return (
    <>
      <h2 style={{ marginBottom: 6 }}>Gemini key</h2>
      <p className="muted">Stored encrypted. Current key ends in <strong>{site.geminiKeyLast4}</strong>.</p>
      <form onSubmit={replaceKey}>
        <Field label="New Gemini API key"><input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" minLength={20} required /></Field>
        <button className="btn" disabled={busy}>Test and replace key</button>
      </form>

      <div className="danger-zone">
        <h2 style={{ marginBottom: 6 }}>Plugin secret</h2>
        <p className="muted">Rotate it if the plugin zip may have been shared with the wrong person.</p>
        <button className="btn danger" disabled={busy} onClick={rotate}>Rotate plugin secret</button>
      </div>
      <div className="danger-zone">
        <h2 style={{ marginBottom: 6 }}>Delete site</h2>
        <p className="muted">Removes the site, its conversations and its usage history.</p>
        <button className="btn danger" disabled={busy} onClick={remove}>Delete {site.name}</button>
      </div>
    </>
  );
}
