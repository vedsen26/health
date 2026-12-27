import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { P } from '../src/notion.js';
import { compute } from '../public/logic.js';
import { mockNotion } from './mock.js';

const setup = (extra = {}) => { const m = mockNotion(); globalThis.fetch = m.fetch;
  return { m, env: { REQUIRE_ACCESS: 'false', NOTION_TOKEN: 't', DS_WEEKLY: 'W', DS_MARKERS: 'M', DS_CHECKS: 'C', ASSETS: { fetch: async () => new Response('x') }, ...extra } }; };
const post = (env, path, body, headers = {}) => worker.fetch(new Request('https://health.vedsen.com/api/' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }), env, {});
const get = async (env) => (await worker.fetch(new Request('https://health.vedsen.com/api/data'), env, {})).json();

test('refuses everyone without a Cloudflare Access sign-in', async () => {
  const { env, m } = setup({ REQUIRE_ACCESS: 'true', ACCESS_TEAM_DOMAIN: 'https://x', ACCESS_AUD: '' });
  for (const p of ['/', '/api/data', '/app.js']) assert.equal((await worker.fetch(new Request('https://health.vedsen.com' + p), env, {})).status, 403);
  assert.equal((await post(env, 'week', { start: '2026-12-20', fields: { 'Weight kg': 75 } })).status, 403);
  assert.equal(m.calls.length, 0);
});
test('a week updates only the fields sent, and is created if missing', async () => {
  const { env, m } = setup();
  m.add('W', { Week: P.title('20 Dec'), 'Week starting': P.date('2026-12-20'), 'On-track kg': P.number(75.4), 'Run km': P.number(9) });
  assert.equal((await post(env, 'week', { start: '2026-12-20', fields: { 'Weight kg': 75.2 } })).status, 200);
  let d = await get(env);
  assert.deepEqual([d.weekly.length, d.weekly[0]['Weight kg'], d.weekly[0]['Run km'], d.weekly[0]['On-track kg']], [1, 75.2, 9, 75.4]);
  await post(env, 'week', { start: '2026-12-13', fields: { 'Run km': 5 } });
  await post(env, 'week', { start: '2026-12-13', fields: { 'Run km': null } });
  d = await get(env);
  assert.equal(d.weekly.length, 2); assert.equal(d.weekly[1]['Run km'], null); assert.equal(d.weekly[1].Week, '13 Dec');
});
test('rejects slips and unknown fields before writing', async () => {
  const { env, m } = setup();
  const b = { date: '2026-12-20', source: 'Home' };
  for (const [p, x] of [['week', { start: '2026-12-21', fields: { 'Weight kg': 75 } }], ['week', { start: '2026-12-20', fields: { 'Weight kg': 755 } }], ['week', { start: '2026-12-20', fields: { 'On-track kg': 70 } }],
    ['week', { start: '2026-12-20', fields: { 'Weight kg': '75' } }], ['week', { start: '2026-02-30', fields: {} }], ['results', { results: [{ marker: 'BP systolic', value: 80, ...b }, { marker: 'BP diastolic', value: 120, ...b }] }],
    ['results', { results: [{ marker: 'Nope', value: 1, ...b }] }], ['results', { results: [{ marker: 'HbA1c', value: 40, ...b, date: '2099-01-01' }] }], ['check', { check: ' ' }], ['check', { check: 'x', status: 'Bad' }]]) assert.equal((await post(env, p, x)).status, 400, JSON.stringify(x));
  assert.ok(!m.calls.includes('POST /pages'));
  assert.equal((await post(env, 'week', { start: '2026-12-20', fields: { 'Run km': 1 } }, { origin: 'https://evil.example' })).status, 403);
});
test('a retried reading is added once; a second identical one is kept', async () => {
  const { env, m } = setup();
  const r = (key) => ({ results: ['BP systolic', 'BP diastolic'].map((marker, i) => ({ marker, value: [128, 80][i], unit: 'mmHg', date: '2026-12-20', source: 'Home', key })) });
  await post(env, 'results', r('aaa')); await post(env, 'results', r('aaa'));
  assert.equal(m.db.M.length, 2);
  await post(env, 'results', r('bbb'));
  assert.equal(m.db.M.length, 4);
});
test('a check can only be changed if it is one of the checks', async () => {
  const { env, m } = setup();
  const c = m.add('C', { Check: P.title('BP'), Status: P.select('Do now') }), other = m.add('M', { Result: P.title('x') });
  assert.equal((await post(env, 'check', { id: c.id, status: 'Up to date', last: '2026-12-20', next: null })).status, 200);
  assert.equal((await get(env)).checks[0].Status, 'Up to date');
  assert.equal((await post(env, 'check', { id: other.id, notes: 'hi' })).status, 404);
});
test('reads past the first 100 rows', async () => {
  const { env, m } = setup();
  for (let i = 0; i < 230; i++) m.add('M', { Marker: P.select('Weight'), Value: P.number(i) });
  assert.equal((await get(env)).markers.length, 230);
});
test('same-day blood pressure readings are averaged and compared with the home guide', () => {
  const r = (Marker, Value) => ({ Marker, Value, Source: 'Home', 'date:Date:start': new Date().toISOString().slice(0, 10) });
  const v = compute({ weekly: [], checks: [], markers: [r('BP systolic', 140), r('BP diastolic', 84), r('BP systolic', 132), r('BP diastolic', 80)] });
  assert.deepEqual(v.bp_series.map((x) => [x.systolic, x.diastolic]), [[136, 82]]);
  assert.equal(v.signals[0].signal, 'Blood pressure');
});
test('one normal reading after a high one does not clear the signal; four days do', () => {
  const at = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const rd = (s, d, n) => [['BP systolic', s], ['BP diastolic', d]].map(([Marker, Value]) => ({ Marker, Value, Source: 'Home', 'date:Date:start': at(n) }));
  const run = (days) => compute({ weekly: [], checks: [], markers: [...rd(150, 95, 10), ...days.flatMap((n) => rd(125, 78, n))] }).signals.map((x) => x.signal);
  assert.deepEqual(run([4]), ['Blood pressure, keep checking']);
  assert.deepEqual(run([4, 3, 2, 1]), []);
});
test('an NHS out-of-range flag raises a signal, for tests outside the main list too', async () => {
  const { env } = setup();
  const base = { value: 27, unit: 'g/L', date: '2024-08-12', source: 'NHS App' };
  assert.equal((await post(env, 'results', { results: [{ marker: 'Other', name: 'Globulin', flag: 'Out of range', key: 'k1', ...base }] })).status, 200);
  assert.equal((await post(env, 'results', { results: [{ marker: 'Other', ...base }] })).status, 400);
  const v = compute(await get(env));
  assert.equal(v.bloods.at(-1).marker, 'Globulin');
  assert.ok(v.signals.some((s) => s.signal === 'Globulin' && /12 Aug 2024/.test(s.reading)));
});
test('ratings are saved from 1 to 5 only', async () => {
  const { env } = setup();
  assert.equal((await post(env, 'week', { start: '2026-12-20', fields: { Mood: 4, Stress: 2 } })).status, 200);
  assert.equal((await post(env, 'week', { start: '2026-12-20', fields: { Mood: 6 } })).status, 400);
});
test('areas show every area, with watch, on track, tracking and needs data', () => {
  const at = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const s = (v) => Object.fromEntries(v.areas.map((a) => [a.area, a.status]));
  assert.deepEqual([...new Set(Object.values(s(compute({ weekly: [], markers: [], checks: [] }))))], ['Needs data']);
  const w = [21, 14, 7].map((n) => ({ 'date:Week starting:start': at(n), 'Weight kg': 74, 'On-track kg': 74, 'Run km': 16, 'Strength sessions': 2, 'Sleep hours': 6, 'Snack-free days': 5, Mood: 2, Energy: 4, Stress: 2 }));
  const v = compute({ weekly: w, markers: [{ Marker: 'HbA1c', Value: 38.6, Flag: 'In range', 'date:Date:start': at(400) }], checks: [] }), a = s(v);
  assert.deepEqual([a.Body, a.Fitness, a['Sleep and recovery'], a['Food habits'], a['How you feel'], a.Prevention], ['On track', 'On track', 'Watch', 'Tracking', 'Watch', 'Watch']);
  assert.ok(v.signals.some((x) => x.signal === 'Low mood'));
});
