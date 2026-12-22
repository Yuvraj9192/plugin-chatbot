import React from 'react';

/** Status lamp: ok (green), warn (amber), bad (red), off (grey). */
export function Lamp({ state = 'off', label }) {
  return (
    <span className={`lamp lamp-${state}`} role={label ? 'img' : undefined} aria-label={label} title={label}>
      <i />
    </span>
  );
}

export function siteStatus(site) {
  if (site.status === 'suspended') return { state: 'warn', label: 'Paused' };
  if (site.status === 'pending') return { state: 'off', label: 'Not connected' };
  if (site.health && site.health.ok === false) return { state: 'bad', label: 'Not responding' };
  return { state: 'ok', label: 'Live' };
}

export function Banner({ kind = 'error', children }) {
  if (!children) return null;
  return (
    <div className={`banner banner-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

export function Loading({ what = 'Loading' }) {
  return <p className="muted">{what}…</p>;
}

/** Bars for a daily series. Has a text equivalent for screen readers. */
export function BarChart({ series, valueKey = 'messages', height = 150 }) {
  const W = 640;
  const pad = { t: 8, b: 22, l: 0, r: 0 };
  const max = Math.max(1, ...series.map((d) => d[valueKey]));
  const bw = W / series.length;
  const total = series.reduce((a, d) => a + d[valueKey], 0);
  const peak = series.reduce((a, d) => (d[valueKey] > a[valueKey] ? d : a), series[0] || { [valueKey]: 0, date: '' });
  const step = series.length > 14 ? 5 : 2;
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={`${total} ${valueKey} in the last ${series.length} days. Busiest day ${peak.date} with ${peak[valueKey]}.`} preserveAspectRatio="none">
        <line x1="0" x2={W} y1={height - pad.b} y2={height - pad.b} className="chart-base" />
        {series.map((d, i) => {
          const h = ((height - pad.t - pad.b) * d[valueKey]) / max;
          return (
            <g key={d.date}>
              <rect x={i * bw + bw * 0.18} y={height - pad.b - h} width={bw * 0.64} height={Math.max(h, d[valueKey] ? 2 : 0)} className="chart-bar">
                <title>{`${d.date}: ${d[valueKey]}`}</title>
              </rect>
              {i % step === 0 || i === series.length - 1 ? (
                <text x={i * bw + bw / 2} y={height - 6} textAnchor="middle" className="chart-tick">{d.date.slice(5)}</text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
