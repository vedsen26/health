// A small Notion client. Notion is the only place the data lives; nothing is stored in Cloudflare.
const API = 'https://api.notion.com/v1';
const VERSION = '2026-03-11';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function notion(env, method, path, body) {
  if (!env.NOTION_TOKEN) throw new HttpError(503, 'NOTION_TOKEN is not set. See SETUP.md, step 3.');
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(API + path, {
      method,
      headers: { authorization: `Bearer ${env.NOTION_TOKEN}`, 'notion-version': VERSION, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) return res.json();
    // Notion refused the request before doing anything, so repeating it is safe.
    if (res.status === 429 && attempt < 2) {
      await new Promise((r) => setTimeout(r, Math.min(Number(res.headers.get('retry-after')) || 1, 5) * 1000));
      continue;
    }
    const err = await res.json().catch(() => ({}));
    console.log('[notion]', method, path, res.status, err.code || '');
    if (res.status === 401) throw new HttpError(502, 'Notion refused the token. Check the NOTION_TOKEN secret.');
    if (res.status === 404) throw new HttpError(502, 'Notion cannot see that table. Add the connection to it (SETUP.md, step 2).');
    throw new HttpError(502, 'Notion: ' + (err.message || res.status));
  }
}

export async function queryAll(env, ds, body = {}) {
  const out = [];
  let cursor;
  do {
    const page = await notion(env, 'POST', `/data_sources/${ds}/query`, { page_size: 100, ...body, ...(cursor ? { start_cursor: cursor } : {}) });
    out.push(...page.results);
    cursor = page.has_more ? page.next_cursor : null;
  } while (cursor && out.length < 3000);
  return out;
}

const text = (a) => (a || []).map((t) => t.plain_text ?? t.text?.content ?? '').join('');

// A Notion page as a flat row, in the shape the dashboard's calculations expect.
export function flat(page) {
  const row = { id: page.id };
  for (const [name, p] of Object.entries(page.properties || {})) {
    if (p.type === 'number') row[name] = p.number;
    else if (p.type === 'title') row[name] = text(p.title);
    else if (p.type === 'rich_text') row[name] = text(p.rich_text);
    else if (p.type === 'select') row[name] = p.select ? p.select.name : null;
    else if (p.type === 'date') row[`date:${name}:start`] = p.date ? p.date.start : null;
  }
  return row;
}

export const P = {
  title: (v) => ({ title: [{ text: { content: String(v).slice(0, 200) } }] }),
  text: (v) => ({ rich_text: v ? [{ text: { content: String(v).slice(0, 1900) } }] : [] }),
  number: (v) => ({ number: v }),
  select: (v) => ({ select: v ? { name: v } : null }),
  date: (v) => ({ date: v ? { start: v } : null }),
};
