import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Banner, Field } from '../components.jsx';

export const MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro', 'gemini-3-flash-preview'];

export default function NewSite() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', url: '', geminiKey: '', model: 'gemini-2.5-flash' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { site } = await api.post('/sites', form);
      navigate(`/sites/${site.id}?tab=setup`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Add a site</h1>
          <p>The Gemini key is tested right away, then stored encrypted.</p>
        </div>
      </div>
      <form onSubmit={submit}>
        <Banner>{error}</Banner>
        <Field label="Store name">
          <input value={form.name} onChange={set('name')} required minLength={2} maxLength={80} />
        </Field>
        <Field label="Store address" hint="The WordPress home URL, for example https://shop.example.com">
          <input type="url" value={form.url} onChange={set('url')} placeholder="https://" required />
        </Field>
        <Field label="Gemini API key" hint="The store owner's own key from Google AI Studio. It is never shown again.">
          <input type="password" value={form.geminiKey} onChange={set('geminiKey')} autoComplete="off" required minLength={20} />
        </Field>
        <Field label="Model" hint="Any Gemini model that supports function calling. You can change it later.">
          <input list="models" value={form.model} onChange={set('model')} required />
          <datalist id="models">{MODELS.map((m) => <option key={m} value={m} />)}</datalist>
        </Field>
        <div className="actions">
          <button className="btn" disabled={busy}>{busy ? 'Testing the key…' : 'Add site and get plugin'}</button>
          <button type="button" className="btn secondary" onClick={() => navigate('/sites')}>Cancel</button>
        </div>
      </form>
    </>
  );
}
