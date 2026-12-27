// One small chart: lines or bars over dates, with dashed guide lines and a tap-to-read tooltip.
const NS = 'http://www.w3.org/2000/svg';
const ms = (d) => Date.parse(d + 'T00:00:00Z');
const short = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const full = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const el = (n, a, p, t) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (t != null) e.textContent = t; p.append(e); return e; };

export function chart(box, { rows, series, refs = [], bar, pad = 1, label, text }) {
  rows = rows.filter((r) => series.some((s) => r[s.k] != null));
  box.replaceChildren();
  if (!rows.length) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = 'No readings yet.'; box.append(p); return; }
  const W = Math.max(box.clientWidth, 220), H = 180, L = 38, R = 14, T = 10, B = 26;
  const vals = rows.flatMap((r) => series.map((s) => r[s.k])).filter((v) => v != null).concat(refs);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const p = Math.max((hi - lo) * 0.12, pad); lo = bar ? 0 : lo - p; hi += p;
  const raw = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  let a = ms(rows[0].date), b = ms(rows[rows.length - 1].date);
  if (a === b || bar) { a -= 6048e5; b += 6048e5; }
  const x = (d) => L + (ms(d) - a) / (b - a) * (W - L - R), y = (v) => T + (hi - v) / (hi - lo) * (H - T - B);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': `${label}. ${rows.length} dates. Latest: ${text(rows[rows.length - 1]).replace(/\n/g, ', ')}` }, box);
  for (let v = lo; v <= hi + step / 2; v += step) {
    el('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: 'var(--grid)' }, svg);
    el('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, svg, +v.toFixed(2));
  }
  for (const f of W > 420 ? [0.08, 0.36, 0.64, 0.92] : [0.1, 0.5, 0.9]) el('text', { x: L + f * (W - L - R), y: H - 6, 'text-anchor': 'middle' }, svg, short.format(a + f * (b - a)));
  for (const v of refs) el('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: 'var(--muted)', 'stroke-dasharray': '4 4' }, svg);
  for (const s of series) {
    const q = rows.filter((r) => r[s.k] != null);
    if (bar) {
      const w = Math.max(3, Math.min(24, (W - L - R) / ((b - a) / 6048e5 + 1) - 2));
      for (const r of q) el('rect', { x: x(r.date) - w / 2, y: y(r[s.k]), width: w, height: Math.max(0, y(0) - y(r[s.k])), rx: Math.min(3, w / 2), fill: s.c }, svg);
      continue;
    }
    if (q.length) el('path', { d: 'M' + q.map((r) => `${x(r.date)},${y(r[s.k])}`).join('L'), fill: 'none', stroke: s.c, 'stroke-width': 2, ...(s.dash ? { 'stroke-dasharray': '5 4' } : {}) }, svg);
    if (!s.dash) for (const r of q) el('circle', { cx: x(r.date), cy: y(r[s.k]), r: 3.5, fill: s.c, stroke: 'var(--paper)' }, svg);
  }
  const rule = el('line', { y1: T, y2: H - B, stroke: 'var(--muted)', visibility: 'hidden' }, svg);
  const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; box.append(tip);
  const show = (e) => {
    const at = (e.clientX - svg.getBoundingClientRect().left) * W / svg.getBoundingClientRect().width;
    const r = rows.reduce((m, q) => (Math.abs(x(q.date) - at) < Math.abs(x(m.date) - at) ? q : m)), X = x(r.date);
    rule.setAttribute('x1', X); rule.setAttribute('x2', X); rule.setAttribute('visibility', 'visible');
    tip.hidden = false; tip.textContent = `${full.format(ms(r.date))}\n${text(r)}`;
    const w = tip.offsetWidth; tip.style.left = Math.max(0, Math.min(X + 10 + w > W ? X - w - 10 : X + 10, W - w)) + 'px';
  };
  svg.addEventListener('pointermove', show); svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', () => { tip.hidden = true; rule.setAttribute('visibility', 'hidden'); });
}
