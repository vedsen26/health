// Health Worker: Cloudflare Access gate, then a small API that reads and writes three Notion tables.
import { checkAccess } from './access.js';
import { notion, queryAll, flat, P, HttpError } from './notion.js';

const HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (env.REQUIRE_ACCESS !== 'false') {
      const why = await checkAccess(request, env, ctx);
      if (why) {
        return new Response(`Unauthorised. Sign in through Cloudflare Access.\n\nReason: ${why}`, {
          status: 403, headers: { ...HEADERS, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
        });
      }
    }
    try {
      if (url.pathname.startsWith('/api/')) return await api(request, env, url);
      const res = await env.ASSETS.fetch(request);
      const h = new Headers(res.headers);
      for (const [k, v] of Object.entries(HEADERS)) h.set(k, v);
      if (url.pathname === '/sw.js') h.set('cache-control', 'no-cache');
      return new Response(res.body, { status: res.status, headers: h });
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: 'Server error' }, 500);
    }
  },
};

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

// ---- What may be written, and the limits that catch typing slips -----------------------------
export const WEEK_FIELDS = {
  'Weight kg': [40, 200], 'Waist cm': [50, 200], 'Run km': [0, 300], 'Strength sessions': [0, 21],
  'Resting HR': [30, 130], 'HRV ms': [1, 300], 'Sleep hours': [0, 16], 'VO2 max': [10, 90],
  'Snack-free days': [0, 7], 'Fasting nights': [0, 7], 'BP systolic': [70, 260], 'BP diastolic': [40, 160],
  Energy: [1, 5], Mood: [1, 5], Stress: [1, 5],
};
const MARKERS = new Set(['BP systolic', 'BP diastolic', 'Total cholesterol', 'HDL', 'Non-HDL', 'LDL', 'Triglycerides', 'HbA1c', 'TSH',
  'Free T4', 'eGFR', 'Creatinine', 'ALT', 'Haemoglobin', 'Ferritin', 'Vitamin D', 'Vitamin B12', 'PSA', 'Weight', 'Other']);
const SOURCES = new Set(['NHS App', 'GP', 'Private', 'Home']);
const FLAGS = new Set(['In range', 'Out of range']);
const STATUSES = new Set(['Do now', 'Confirm', 'Scheduled', 'Up to date']);

const bad = (m) => { throw new HttpError(400, m); };
function day(v, name) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) bad(`${name} must be a date`);
  const t = new Date(v + 'T00:00:00Z');
  if (isNaN(t) || t.toISOString().slice(0, 10) !== v) bad(`${name} is not a real date`);
  return v;
}
function pastDay(v, name) {
  day(v, name);
  // One day of slack, for a phone in a time zone ahead of the server.
  if (Date.parse(v) > Date.now() + 864e5) bad(`${name} is in the future`);
  return v;
}
function num(v, name, [lo, hi]) {
  if (typeof v !== 'number' || !Number.isFinite(v)) bad(`${name} must be a number`);
  if (v < lo || v > hi) bad(`${name} should be between ${lo} and ${hi}`);
  return v;
}
const optNum = (v, name) => (v == null ? null : num(v, name, [0, 100000]));
const sameId = (a, b) => String(a).replace(/-/g, '') === String(b).replace(/-/g, '');

async function readJson(request) {
  if (!(request.headers.get('content-type') || '').includes('application/json')) bad('Body must be JSON');
  let b;
  try { b = await request.json(); } catch { bad('Body must be JSON'); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) bad('Body must be a JSON object');
  return b;
}

const WEEKDAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

async function api(request, env, url) {
  const route = `${request.method} ${url.pathname.slice(5)}`;
  if (request.method === 'POST') {
    // Another website must not be able to write using your signed-in browser.
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) throw new HttpError(403, 'Wrong origin');
  }

  if (route === 'GET status') return json({ ok: true, notion: !!env.NOTION_TOKEN });

  if (route === 'GET data') {
    const [weekly, markers, checks] = await Promise.all([
      queryAll(env, env.DS_WEEKLY, { sorts: [{ property: 'Week starting', direction: 'ascending' }] }),
      queryAll(env, env.DS_MARKERS, { sorts: [{ property: 'Date', direction: 'ascending' }] }),
      queryAll(env, env.DS_CHECKS),
    ]);
    return json({ weekly: weekly.map(flat), markers: markers.map(flat), checks: checks.map(flat), at: new Date().toISOString() });
  }

  // One week's row. Only the fields sent are changed; null clears a field.
  if (route === 'POST week') {
    const b = await readJson(request);
    const start = pastDay(b.start, 'Week');
    if (new Date(start + 'T00:00:00Z').getUTCDay() !== 0) bad('Weeks start on a Sunday');
    const properties = {};
    for (const [k, v] of Object.entries(b.fields || {})) {
      if (k === 'Notes') { properties.Notes = P.text(typeof v === 'string' ? v : ''); continue; }
      if (!Object.hasOwn(WEEK_FIELDS, k)) bad(`Unknown field: ${k}`);
      properties[k] = P.number(v == null ? null : num(v, k, WEEK_FIELDS[k]));
    }
    if (!Object.keys(properties).length) bad('Nothing to save');
    const found = await queryAll(env, env.DS_WEEKLY, { filter: { property: 'Week starting', date: { equals: start } } });
    if (found.length) await notion(env, 'PATCH', `/pages/${found[0].id}`, { properties });
    else {
      await notion(env, 'POST', '/pages', {
        parent: { type: 'data_source_id', data_source_id: env.DS_WEEKLY },
        properties: { Week: P.title(WEEKDAY.format(new Date(start + 'T00:00:00Z'))), 'Week starting': P.date(start), ...properties },
      });
    }
    return json({ ok: true });
  }

  // Test results and single readings. Sending the same one twice (a retry after lost signal) adds it once.
  if (route === 'POST results') {
    const b = await readJson(request);
    const list = Array.isArray(b.results) ? b.results : [];
    if (!list.length || list.length > 30) bad('Send 1 to 30 results');
    const clean = list.map((r) => {
      if (!r || !MARKERS.has(r.marker)) bad('Unknown marker');
      const limits = r.marker === 'BP systolic' ? WEEK_FIELDS['BP systolic'] : r.marker === 'BP diastolic' ? WEEK_FIELDS['BP diastolic']
        : r.marker === 'Weight' ? WEEK_FIELDS['Weight kg'] : [0, 100000];
      if (!SOURCES.has(r.source)) bad('Unknown source');
      if (r.flag && !FLAGS.has(r.flag)) bad('Unknown flag');
      const name = String(r.name || '').trim().slice(0, 80);
      if (r.marker === 'Other' && !name) bad('Give the test a name');
      return {
        marker: r.marker, name: r.marker === 'Other' ? name : r.marker, flag: r.flag || null, value: num(r.value, r.marker, limits), date: pastDay(r.date, 'Date'), source: r.source,
        unit: String(r.unit || '').slice(0, 30), low: optNum(r.low, 'Range low'), high: optNum(r.high, 'Range high'),
        notes: String(r.notes || ''), key: String(r.key || '').replace(/[^\w-]/g, '').slice(0, 60),
      };
    });
    const sys = clean.find((r) => r.marker === 'BP systolic'), dia = clean.find((r) => r.marker === 'BP diastolic');
    if (sys && dia && sys.value <= dia.value) bad('The top number should be higher than the bottom one');
    let added = 0;
    for (const r of clean) {
      const same = (await queryAll(env, env.DS_MARKERS, { filter: { and: [
        { property: 'Marker', select: { equals: r.marker } }, { property: 'Date', date: { equals: r.date } }, { property: 'Value', number: { equals: r.value } },
      ] } })).map(flat);
      // A second identical reading typed in on purpose has a different key, so it is kept.
      if (r.key && same.some((x) => (x.Notes || '').includes(`[${r.key}]`))) continue;
      await notion(env, 'POST', '/pages', {
        parent: { type: 'data_source_id', data_source_id: env.DS_MARKERS },
        properties: {
          Result: P.title(`${r.name}, ${r.source}`), Marker: P.select(r.marker), Value: P.number(r.value), Unit: P.text(r.unit), Date: P.date(r.date),
          'Ref low': P.number(r.low), 'Ref high': P.number(r.high), Source: P.select(r.source), ...(r.flag ? { Flag: P.select(r.flag) } : {}),
          Notes: P.text([r.notes, r.key && `[${r.key}]`].filter(Boolean).join(' ')),
        },
      });
      added++;
    }
    return json({ ok: true, added });
  }

  if (route === 'POST check') {
    const b = await readJson(request);
    const properties = {};
    if ('status' in b) { if (!STATUSES.has(b.status)) bad('Unknown status'); properties.Status = P.select(b.status); }
    if ('last' in b) properties['Last done'] = P.date(b.last ? pastDay(b.last, 'Last done') : null);
    if ('next' in b) properties['Next due'] = P.date(b.next ? day(b.next, 'Next due') : null);
    if ('notes' in b) properties.Notes = P.text(b.notes);
    if (b.id) {
      if (!/^[0-9a-f-]{32,36}$/i.test(b.id)) bad('Bad id');
      const page = await notion(env, 'GET', `/pages/${b.id}`);
      if (!sameId(page.parent?.data_source_id, env.DS_CHECKS)) throw new HttpError(404, 'Not one of your checks');
      if (!Object.keys(properties).length) bad('Nothing to save');
      await notion(env, 'PATCH', `/pages/${b.id}`, { properties });
    } else {
      const name = String(b.check || '').trim();
      if (!name) bad('Give the check a name');
      const same = await queryAll(env, env.DS_CHECKS, { filter: { property: 'Check', title: { equals: name.slice(0, 200) } } });
      if (same.length) await notion(env, 'PATCH', `/pages/${same[0].id}`, { properties });
      else await notion(env, 'POST', '/pages', { parent: { type: 'data_source_id', data_source_id: env.DS_CHECKS }, properties: { Check: P.title(name), ...properties } });
    }
    return json({ ok: true });
  }

  throw new HttpError(404, 'Not found');
}
