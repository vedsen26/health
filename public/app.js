import { compute } from '/logic.js';
import { chart } from '/chart.js';

// ---- Small helpers ------------------------------------------------------------------------
const $ = (s) => document.querySelector(s);
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'value') e.value = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x != null && x !== false));
  return e;
}
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => iso(new Date());
const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const sunday = () => addDays(today(), -new Date(today() + 'T00:00:00Z').getUTCDay());
const fmt = (s, y) => (s ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', ...(y === false ? {} : { year: 'numeric' }), timeZone: 'UTC' }).format(Date.parse(s + 'T00:00:00Z')) : '');
const key = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, '0')).join('');
let toastTimer;
function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { e.hidden = true; }, 5000); }

// ---- State --------------------------------------------------------------------------------
const FIRST_WEEK = '2026-12-20';           // the earliest week that can be filled in
let data = { weekly: [], markers: [], checks: [] };
let loaded = false, net = 'busy', view = 'home', back = 0, flushing = false;
// Entries not yet in Notion. They wait on this phone until there is signal, then leave it.
let queue = [];
try { queue = JSON.parse(localStorage.getItem('health-queue') || '[]'); } catch { queue = []; }
const saveQueue = () => { try { localStorage.setItem('health-queue', JSON.stringify(queue)); return true; } catch { return false; } };

async function call(path, body) {
  let res;
  try {
    res = await fetch('/api/' + path, body
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'manual' }
      : { redirect: 'manual' });
  } catch { throw Object.assign(new Error('No connection'), { kind: 'offline' }); }
  if (res.type === 'opaqueredirect' || !(res.headers.get('content-type') || '').includes('json')) throw Object.assign(new Error('Sign in again'), { kind: 'signin' });
  const out = await res.json();
  if (!res.ok) throw Object.assign(new Error(out.error || 'Something went wrong'), { kind: res.status === 400 ? 'bad' : 'server' });
  return out;
}

function setNet(kind, msg) {
  net = kind;
  const n = $('#net');
  n.className = 'net' + (kind === 'ok' || kind === 'busy' ? '' : ' off');
  const wait = queue.length ? `${queue.length} waiting` : '';
  n.textContent = { ok: wait || 'Up to date', busy: 'Syncing…', offline: wait ? `Offline, ${wait}` : 'Offline', signin: 'Sign in', server: 'Problem, tap to retry' }[kind];
  n.title = msg || '';
}

async function sync() {
  if (flushing) return;
  flushing = true; setNet('busy');
  try {
    while (queue.length) {
      try { await call(queue[0].path, queue[0].body); } catch (e) {
        if (e.kind !== 'bad') throw e;
        toast(`Not saved: ${e.message}`);
      }
      queue.shift(); saveQueue();
    }
    data = await call('data'); loaded = true; setNet('ok');
  } catch (e) {
    setNet(e.kind || 'server', e.message);
    if (e.kind === 'server') toast(e.message);
  } finally {
    flushing = false;
    if (!editing()) render();
  }
  if (queue.length && net === 'ok') sync();
}
const editing = () => [...document.querySelectorAll('#main form')].some((f) => f.dataset.dirty);

function send(path, body, message) {
  queue.push({ path, body });
  const kept = saveQueue();
  toast(kept ? message : message + ' Keep the app open until it has synced.');
  render(); sync();
}

// What Notion holds, with the entries still waiting laid over it.
function current() {
  const d = structuredClone({ weekly: data.weekly, markers: data.markers, checks: data.checks });
  for (const { path, body } of queue) {
    if (path === 'week') {
      let r = d.weekly.find((w) => w['date:Week starting:start'] === body.start);
      if (!r) d.weekly.push(r = { 'date:Week starting:start': body.start });
      Object.assign(r, body.fields);
    } else if (path === 'results') {
      for (const r of body.results) d.markers.push({ Marker: r.marker, Result: r.name || r.marker, Flag: r.flag || null, Value: r.value, Unit: r.unit, Source: r.source, 'date:Date:start': r.date, 'Ref low': r.low, 'Ref high': r.high });
    } else if (path === 'check') {
      let r = d.checks.find((c) => (body.id ? c.id === body.id : c.Check === body.check));
      if (!r) d.checks.push(r = { Check: body.check });
      if ('status' in body) r.Status = body.status;
      if ('last' in body) r['date:Last done:start'] = body.last;
      if ('next' in body) r['date:Next due:start'] = body.next;
      if ('notes' in body) r.Notes = body.notes;
    }
  }
  return d;
}

// ---- Now ----------------------------------------------------------------------------------
const ICON = { Watch: '▲', 'On track': '✓', Tracking: '○', 'Needs data': '–' };
// Where each area's "Log this" button lands.
const LOG_AT = { Heart: 'log-heart', Body: 'log-body', Fitness: 'log-fitness', 'Sleep and recovery': 'log-sleep', 'Food habits': 'log-food', 'How you feel': 'log-feel' };
function go(to, at) {
  view = to; back = 0; render(); scrollTo(0, 0);
  const card = at && document.getElementById(at);
  if (!card) return;
  card.classList.add('here');
  card.scrollIntoView({ block: 'start' });
  const head = card.querySelector('h3'); head.tabIndex = -1; head.focus({ preventScroll: true });
}
function home(v) {
  return [
    h('h2', {}, 'Early signals'),
    v.signals.length ? v.signals.map((s) => h('div', { class: 'card warn' }, h('h3', {}, s.signal), h('p', {}, s.reading), h('p', {}, s.action)))
      : h('div', { class: 'card' }, h('p', {}, 'Nothing you have logged crosses a signal rule right now.')),
    h('p', { class: 'muted', style: 'margin:0 4px' }, 'These rules point you to a conversation with your GP. They do not diagnose anything.'),
    h('h2', {}, 'Your wellbeing'),
    h('div', { class: 'areas' }, v.areas.map((a) => h('section', { class: 'card' },
      h('div', { class: 'areahead' }, h('h3', {}, a.area), h('span', { class: 'chip ' + a.status.toLowerCase().replace(' ', '-') }, `${ICON[a.status]} ${a.status}`)),
      a.items.map((i) => h('div', { class: 'row' }, h('div', {}, h('div', {}, i.name),
        (i.date || i.change) && h('div', { class: 'muted' }, [i.date && fmt(i.date), i.change].filter(Boolean).join(' · ')),
        i.state === 'old' && h('div', { class: 'muted' }, 'Out of date, so not counted')),
        h(i.state === 'need' ? 'span' : 'b', { class: i.state === 'need' ? 'muted' : i.state === 'watch' ? 'flag' : null }, i.text))),
      h('div', { class: 'links' },
        LOG_AT[a.area] && a.items.some((i) => i.state === 'need') && h('button', { class: 'link', type: 'button', 'aria-label': `Log ${a.area.toLowerCase()}`, onclick: () => go('log', LOG_AT[a.area]) }, 'Log this'),
        a.status !== 'Needs data' && h('button', { class: 'link', type: 'button', onclick: () => go(a.view) }, a.view === 'checks' ? 'See checks' : 'See trends'))))),
    h('p', { class: 'muted', style: 'margin:12px 4px' }, '"Tracking" means there is data but no target to judge it against. There is no overall score, because a good result in one area can hide a problem in another.'),
  ];
}

// ---- Log ----------------------------------------------------------------------------------
const field = (label, name, val, lo, hi, step = 'any') => h('label', {}, label, h('input', { name, type: 'number', inputmode: step === '1' ? 'numeric' : 'decimal', min: lo, max: hi, step, value: val ?? '', autocomplete: 'off' }));
const dirty = { oninput: (e) => { e.currentTarget.dataset.dirty = '1'; } };
const MORNING = [['Weight, kg', 'Weight kg', 40, 200], ['Waist, cm (monthly)', 'Waist cm', 50, 200]];
const GROUPS = [['log-fitness', 'Fitness', [['Running, km', 'Run km', 0, 300], ['Strength sessions', 'Strength sessions', 0, 21, '1'], ['VO2 max (monthly)', 'VO2 max', 10, 90]]],
  ['log-sleep', 'Sleep and recovery', [['Sleep a night, hours', 'Sleep hours', 0, 16], ['Resting heart rate', 'Resting HR', 30, 130], ['HRV, ms', 'HRV ms', 1, 300]]],
  ['log-food', 'Food habits', [['Snack-free days', 'Snack-free days', 0, 7, '1'], ['12h+ fasting nights', 'Fasting nights', 0, 7, '1']]]];
const WEEK = GROUPS.flatMap(([, , list]) => list);

const FEEL = [['Energy', 'Energy', 'very low', 'very high'], ['Mood', 'Mood', 'very low', 'very good'], ['Stress', 'Stress', 'very low', 'very high']];
const rating = ([label, k, lo, hi], val) => h('fieldset', { class: 'rate' }, h('legend', {}, label, h('small', {}, ` 1 ${lo}, 5 ${hi}`)),
  h('div', {}, [1, 2, 3, 4, 5].map((n) => h('label', {}, h('input', { type: 'radio', name: 'w:' + k, value: String(n), checked: val === n }), h('span', {}, String(n))))));

function log(v, d) {
  const now = addDays(sunday(), -7 * back), done = addDays(now, -7);
  const rowOf = (s) => d.weekly.find((w) => w['date:Week starting:start'] === s) || {};
  const a = rowOf(now), b = rowOf(done);
  const span = `${fmt(done, false)} to ${fmt(addDays(done, 6))}`;

  const bp = h('form', { id: 'log-heart', class: 'card', ...dirty, onsubmit: (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget), s = +f.get('s'), di = +f.get('d');
    if (s <= di) return toast('The top number should be higher than the bottom one.');
    const base = { unit: 'mmHg', date: today(), source: f.get('src'), key: key() };
    delete e.currentTarget.dataset.dirty; e.currentTarget.reset();
    send('results', { results: [{ marker: 'BP systolic', value: s, ...base }, { marker: 'BP diastolic', value: di, ...base }] }, `Saved ${s}/${di}.`);
    if (s >= 180 || di >= 120) { view = 'home'; render(); scrollTo(0, 0); }
  } }, h('h3', {}, 'Blood pressure'), h('p', { class: 'muted' }, 'Any day. Sit quietly for five minutes first.'),
    h('div', { class: 'fields' },
      h('label', {}, 'Top (systolic)', h('input', { name: 's', type: 'number', inputmode: 'numeric', min: 70, max: 260, step: 1, required: true })),
      h('label', {}, 'Bottom (diastolic)', h('input', { name: 'd', type: 'number', inputmode: 'numeric', min: 40, max: 160, step: 1, required: true })),
      h('label', {}, 'Taken', h('select', { name: 'src' }, h('option', { value: 'Home' }, 'At home'), h('option', { value: 'GP' }, 'GP or pharmacy')))),
    h('div', { class: 'btns' }, h('button', { class: 'btn primary' }, 'Save reading')));

  const week = h('form', { ...dirty, onsubmit: (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const changed = (list, row, pre) => {
      const out = {};
      for (const [, k] of list) {
        const t = f.get(pre + k); if (t == null) continue;
        const n = t === '' ? null : +t;
        if (n !== (row[k] ?? null)) out[k] = n;
      }
      return out;
    };
    const m = changed(MORNING, a, 'm:'), w = changed([...WEEK, ...FEEL], b, 'w:');
    if (f.get('w:Notes') !== (b.Notes || '')) w.Notes = f.get('w:Notes');
    const ops = [[now, m], [done, w]].filter(([, x]) => Object.keys(x).length);
    if (!ops.length) return toast('Nothing has changed.');
    delete e.currentTarget.dataset.dirty;
    ops.slice(0, -1).forEach(([start, fields]) => { queue.push({ path: 'week', body: { start, fields } }); });
    const [start, fields] = ops[ops.length - 1];
    send('week', { start, fields }, 'Saved.');
  } },
    h('div', { id: 'log-body', class: 'card' }, h('h3', {}, 'Weigh-in'), h('p', { class: 'muted' }, `Sunday morning, ${fmt(now)}`),
      h('div', { class: 'fields' }, MORNING.map(([l, k, lo, hi, s]) => field(l, 'm:' + k, a[k], lo, hi, s)))),
    h('p', { class: 'muted', style: 'margin:16px 4px 10px' }, `The rest covers the week before, ${span}. Leave anything blank.`),
    GROUPS.map(([id, title, list]) => h('div', { id, class: 'card' }, h('h3', {}, title), h('p', { class: 'muted' }, span),
      h('div', { class: 'fields' }, list.map(([l, k, lo, hi, s]) => field(l, 'w:' + k, b[k], lo, hi, s))))),
    h('div', { id: 'log-feel', class: 'card' }, h('h3', {}, 'How you felt'), h('p', { class: 'muted' }, span), FEEL.map((q) => rating(q, b[q[1]])),
      h('label', { style: 'margin-top:12px' }, 'Notes', h('textarea', { name: 'w:Notes', maxlength: 1900 }, b.Notes || ''))),
    h('div', { class: 'btns' }, h('button', { class: 'btn primary' }, 'Save the week')));

  const move = (n) => () => { if (editing() && !confirm('Leave without saving what you typed?')) return; back += n; render(); };
  return [h('h2', {}, 'Any day'), bp, h('h2', {}, 'Sunday log'),
    h('div', { class: 'step' }, h('button', { class: 'btn', type: 'button', 'aria-label': 'Earlier week', disabled: done <= FIRST_WEEK, onclick: move(1) }, '‹'),
      h('p', {}, back ? `Sunday ${fmt(now)}` : 'This week'), h('button', { class: 'btn', type: 'button', 'aria-label': 'Later week', disabled: back === 0, onclick: move(-1) }, '›')),
    !loaded && h('p', { class: 'muted' }, 'What you already logged has not loaded yet. Anything you enter now is still kept.'), week];
}

// ---- Trends -------------------------------------------------------------------------------
const TRENDS = [['Resting heart rate', 'bpm, weekly average', 'Resting HR'], ['Heart rate variability', 'ms. Compare only with your own baseline.', 'HRV ms'],
  ['Sleep', 'Hours a night. Dashed lines are your 6h 45m goal and 7h stretch goal.', 'Sleep hours', [6.75, 7]], ['VO2 max', 'ml/kg/min', 'VO2 max'], ['Waist', 'cm. Dashed line is half your height.', 'Waist cm', [82.5]],
  ['Running', 'km a week. Dashed line is your 16 km target.', 'Run km', [16], 1], ['Strength', 'Sessions a week. Dashed line is your target of 2.', 'Strength sessions', [2], 1],
  ['Snack-free days', 'Days a week', 'Snack-free days', [], 1], ['Fasting nights', 'Nights a week of 12 hours or more', 'Fasting nights', [], 1],
  ['Energy', 'Your weekly rating, 1 very low to 5 very high', 'Energy'], ['Mood', 'Your weekly rating, 1 very low to 5 very good', 'Mood'], ['Stress', 'Your weekly rating, 1 very low to 5 very high', 'Stress']];
function trends(v, d) {
  const draws = [];
  const card = (title, note, opts) => { const box = h('div', { class: 'plot' }); draws.push(() => chart(box, { label: title, ...opts })); return h('div', { class: 'card' }, h('h3', {}, title), h('p', { class: 'muted' }, note), box); };
  const c1 = 'var(--accent)', c2 = 'var(--second)';
  const some = TRENDS.filter(([, , f]) => d.weekly.some((r) => r[f] != null));
  const out = [h('h2', {}, 'Trends'), h('div', { class: 'charts' },
    card('Weight', 'kg. Solid is you, dashed is the path to 73.5 by the end of April.', { rows: v.weight_series, pad: 0.4, series: [{ k: 'path', c: 'var(--muted)', dash: 1 }, { k: 'weight', c: c1 }], text: (r) => [r.weight != null && `You: ${r.weight} kg`, r.path != null && `Path: ${r.path} kg`].filter(Boolean).join('\n') }),
    card('Blood pressure', 'mmHg. Upper line systolic, lower diastolic. Dashed lines are the home guide, below 135/85. In clinic it is below 140/90.', { rows: v.bp_series, pad: 6, refs: [135, 85], series: [{ k: 'systolic', c: c1 }, { k: 'diastolic', c: c2 }], text: (r) => `${r.systolic}/${r.diastolic}, ${r.place}` }),
    some.map(([t, n, f, refs, bar]) => card(t, n, { bar, refs, series: [{ k: 'v', c: c1 }], text: (r) => String(r.v),
      rows: d.weekly.filter((r) => r['date:Week starting:start']).map((r) => ({ date: r['date:Week starting:start'], v: r[f] })).sort((x, y) => (x.date < y.date ? -1 : 1)) }))),
    some.length < TRENDS.length && h('div', { class: 'card', style: 'margin-top:10px' }, h('h3', {}, 'Still to come'),
      h('p', { class: 'muted' }, `${TRENDS.filter((t) => !some.includes(t)).map(([t]) => t).join(', ')}. Each chart appears after its first Sunday entry.`))];
  return [out, () => draws.forEach((f) => f())];
}

// ---- Results ------------------------------------------------------------------------------
const UNITS = { 'Total cholesterol': 'mmol/L', 'Non-HDL': 'mmol/L', LDL: 'mmol/L', HDL: 'mmol/L', Triglycerides: 'mmol/L', HbA1c: 'mmol/mol', TSH: 'mU/L', 'Free T4': 'pmol/L', eGFR: 'mL/min/1.73m²', Creatinine: 'µmol/L', ALT: 'U/L', Haemoglobin: 'g/L', Ferritin: 'µg/L', 'Vitamin D': 'nmol/L', 'Vitamin B12': 'ng/L', PSA: 'µg/L' };
let lastResult = { date: '', source: 'NHS App' };
function results(v) {
  const other = h('label', { hidden: true }, 'Name of the test', h('input', { name: 'name', maxlength: 80 }));
  const unit = h('input', { name: 'unit', maxlength: 30, required: true, value: UNITS['Total cholesterol'] });
  const have = v.bloods.filter((r) => r.latest != null), none = v.bloods.filter((r) => r.latest == null);
  return [h('h2', {}, 'Blood results'),
    have.length ? h('div', { class: 'card' }, have.map((r) => h('div', { class: 'row' }, h('div', {}, h('div', {}, r.marker),
      h('div', { class: 'muted' }, [r.date && fmt(r.date), r.range ? `lab range ${r.range}` : r.reading === 'In range' && 'in range', r.previous != null && `before: ${r.previous}`, !r.guide.startsWith('Use') && `guide: ${r.guide.toLowerCase()}`].filter(Boolean).join(' · ')),
      /^(Above|Below|Flagged)/.test(r.reading) && h('div', { class: 'flag' }, r.reading)), h('b', {}, `${r.latest} ${r.unit || ''}`))))
      : h('div', { class: 'card' }, h('p', {}, loaded ? 'No blood results yet. Add the first one below.' : 'Not loaded yet.')),
    none.length > 0 && loaded && h('p', { class: 'muted', style: 'margin:0 4px 10px' }, `Not added yet: ${none.map((r) => r.marker).join(', ')}.`),
    h('p', { class: 'muted', style: 'margin:0 4px' }, 'General guides are for healthy adults. On a statin, your GP may set a different cholesterol target, and that one counts.'),
    h('h2', {}, 'Add a result'),
    h('form', { class: 'card', ...dirty, onsubmit: (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget), n = (k) => (f.get(k) === '' ? null : +f.get(k));
      if (n('low') != null && n('high') != null && n('low') > n('high')) return toast('The range is the wrong way round.');
      lastResult = { date: f.get('date'), source: f.get('source') };
      delete e.currentTarget.dataset.dirty;
      send('results', { results: [{ marker: f.get('marker'), name: f.get('marker') === 'Other' ? f.get('name').trim() : '', flag: f.get('flag'), value: n('value'), unit: f.get('unit'), low: n('low'), high: n('high'), date: f.get('date'), source: f.get('source'), key: key() }] }, `Saved ${f.get('marker') === 'Other' ? f.get('name').trim() : f.get('marker')}.`);
    } }, h('div', { class: 'fields', style: 'margin-top:0' },
      h('label', {}, 'Test', h('select', { name: 'marker', onchange: (e) => { const o = e.target.value === 'Other'; unit.value = UNITS[e.target.value] || ''; other.hidden = !o; other.querySelector('input').required = o; } }, Object.keys(UNITS).map((m) => h('option', {}, m)), h('option', { value: 'Other' }, 'Another test'))), other,
      h('label', {}, 'Value', h('input', { name: 'value', type: 'number', inputmode: 'decimal', step: 'any', min: 0, required: true })),
      h('label', {}, 'Unit (check it matches)', unit),
      h('label', {}, 'Lab range from', h('input', { name: 'low', type: 'number', inputmode: 'decimal', step: 'any', min: 0 })),
      h('label', {}, 'Lab range to', h('input', { name: 'high', type: 'number', inputmode: 'decimal', step: 'any', min: 0 })),
      h('label', {}, 'NHS or lab says', h('select', { name: 'flag' }, h('option', { value: '' }, 'Not stated'), h('option', {}, 'In range'), h('option', {}, 'Out of range'))),
      h('label', {}, 'Test date', h('input', { name: 'date', type: 'date', max: today(), required: true, value: lastResult.date })),
      h('label', {}, 'From', h('select', { name: 'source', value: null }, ['NHS App', 'GP', 'Private', 'Home'].map((s) => h('option', { selected: s === lastResult.source }, s))))),
      h('div', { class: 'btns' }, h('button', { class: 'btn primary' }, 'Save result')))];
}

// ---- Checks -------------------------------------------------------------------------------
function checks(v, d) {
  const form = (c) => h('form', { ...dirty, onsubmit: (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget), body = { status: f.get('status'), last: f.get('last') || null, next: f.get('next') || null, notes: f.get('notes') };
    if (c?.id) body.id = c.id; else body.check = c ? c.Check : f.get('check').trim();
    delete e.currentTarget.dataset.dirty; send('check', body, 'Saved.');
  } }, h('div', { class: 'fields' }, !c && h('label', {}, 'Name', h('input', { name: 'check', required: true, maxlength: 200, pattern: '.*\\S.*' })),
    h('label', {}, 'Status', h('select', { name: 'status' }, ['Do now', 'Confirm', 'Scheduled', 'Up to date'].map((s) => h('option', { selected: s === (c?.Status || 'Confirm') }, s)))),
    h('label', {}, 'Last done', h('input', { name: 'last', type: 'date', max: today(), value: (c?.['date:Last done:start'] || '').slice(0, 10) })),
    h('label', {}, 'Next due', h('input', { name: 'next', type: 'date', value: (c?.['date:Next due:start'] || '').slice(0, 10) }))),
    h('label', { style: 'margin-top:12px' }, 'Notes', h('textarea', { name: 'notes', maxlength: 1900 }, c?.Notes || '')),
    h('div', { class: 'btns' }, h('button', { class: 'btn primary' }, 'Save')));
  return [h('h2', {}, 'Checks and screenings'),
    v.check_list.map((c) => h('div', { class: 'card' }, h('h3', {}, c.check),
      h('p', { class: c.status === 'Do now' ? 'flag' : 'muted' }, [c.status, c.last && `last done ${fmt(c.last)}`, c.next && `next due ${fmt(c.next)}`].filter(Boolean).join(' · ')),
      c.notes && h('p', {}, c.notes), h('details', {}, h('summary', {}, 'Update'), form(d.checks.find((x) => x.Check === c.check))))),
    !loaded && h('div', { class: 'card' }, h('p', {}, 'Not loaded yet.')),
    h('details', { class: 'card' }, h('summary', {}, 'Add a check'), form(null))];
}

// ---- Shell --------------------------------------------------------------------------------
function render() {
  const d = current(), v = compute(d);
  // Until Notion has answered, an empty log must not read as a finding.
  const wait = !loaded && !queue.length && (view === 'home' || view === 'trends');
  let after, out;
  if (wait) {
    out = [h('div', { class: 'card' }, h('p', {}, { busy: 'Loading your data…', offline: 'No connection. You can still use Log, and it will sync later.', signin: 'Your sign-in has run out.', server: 'Your data could not be loaded.' }[net] || 'Loading your data…'),
      net === 'signin' && h('div', { class: 'btns' }, h('button', { class: 'btn primary', type: 'button', onclick: signin }, 'Sign in')))];
  } else {
    out = { home, log, trends, results, checks }[view](v, d);
    if (view === 'trends') [out, after] = out;
    if (!loaded) out = [h('div', { class: 'card warn' }, h('p', {}, 'Showing only what is waiting on this phone. The rest loads when you are connected.')), out];
  }
  $('#main').replaceChildren(...out.flat(9).filter(Boolean));
  document.querySelectorAll('.tab').forEach((t) => (t.dataset.view === view ? t.setAttribute('aria-current', 'page') : t.removeAttribute('aria-current')));
  after?.();
}
const signin = () => { location.href = '/?signin=1'; };
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
  if (t.dataset.view === view) return;
  if (editing() && !confirm('Leave without saving what you typed?')) return;
  view = t.dataset.view; back = 0; render(); scrollTo(0, 0);
}));
$('#net').addEventListener('click', () => (net === 'signin' ? signin() : sync()));
addEventListener('online', sync);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
let width = innerWidth;
addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; if (view === 'trends') render(); } });
if (location.search) history.replaceState(null, '', '/');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
render(); sync();
