// An in-memory stand-in for the Notion API, so tests never touch real data.
export function mockNotion() {
  const db = { W: [], M: [], C: [] }; let n = 0;
  const wrap = (t, v) => ({ type: t, [t]: t === 'title' || t === 'rich_text' ? (v || []).map((x) => ({ plain_text: x.text.content })) : v });
  const props = (p) => Object.fromEntries(Object.entries(p).map(([k, v]) => { const t = Object.keys(v)[0]; return [k, wrap(t, v[t])]; }));
  const add = (ds, p) => { const pg = { id: `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`, parent: { type: 'data_source_id', data_source_id: ds }, properties: props(p) }; db[ds].push(pg); return pg; };
  const plain = (x) => (x?.type === 'title' || x?.type === 'rich_text' ? x[x.type].map((t) => t.plain_text).join('') : x?.type === 'select' ? x.select?.name : x?.type === 'date' ? x.date?.start : x?.number);
  const hit = (pg, f) => !f || (f.and ? f.and.every((g) => hit(pg, g)) : plain(pg.properties[f.property]) === Object.entries(f).find(([k]) => k !== 'property')[1].equals);
  const calls = [];
  const fetch = async (url, o = {}) => {
    const path = String(url).replace('https://api.notion.com/v1', ''), body = o.body ? JSON.parse(o.body) : {};
    calls.push(`${o.method} ${path}`);
    const ok = (x) => new Response(JSON.stringify(x), { status: 200, headers: { 'content-type': 'application/json' } });
    let m;
    if ((m = path.match(/^\/data_sources\/(\w+)\/query$/))) {
      const all = db[m[1]].filter((p) => hit(p, body.filter)), at = +(body.start_cursor || 0);
      return ok({ results: all.slice(at, at + body.page_size), has_more: all.length > at + body.page_size, next_cursor: String(at + body.page_size) });
    }
    if (path === '/pages' && o.method === 'POST') return ok(add(body.parent.data_source_id, body.properties));
    if ((m = path.match(/^\/pages\/(.+)$/))) {
      const pg = Object.values(db).flat().find((p) => p.id === m[1]);
      if (!pg) return new Response('{"message":"nope"}', { status: 404 });
      if (o.method === 'PATCH') Object.assign(pg.properties, props(body.properties));
      return ok(pg);
    }
    throw new Error('Unexpected ' + url);
  };
  return { db, add, fetch, calls, plain };
}
