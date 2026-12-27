// Verifies the Cloudflare Access JWT on every request, so the app stays private even if
// someone reaches it through a route Access doesn't cover. Logs the reason for any refusal
// (visible with `npx wrangler tail`).
let certCache = { at: 0, keys: [] };

function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const decodeJson = (part) => JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
const trim = (s) => String(s || '').trim().replace(/\/$/, '');

async function getKeys(teamDomain) {
  if (Date.now() - certCache.at < 3600_000 && certCache.keys.length) return certCache.keys;
  const res = await fetch(`${trim(teamDomain)}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Could not fetch Access certs: ${res.status}`);
  const { keys } = await res.json();
  certCache = { at: Date.now(), keys };
  return keys;
}

function tokenFrom(request) {
  const h = request.headers.get('cf-access-jwt-assertion');
  if (h) return h;
  const cookie = request.headers.get('cookie') || '';
  const m = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? m[1] : null;
}

const deny = (reason) => { console.log('[access] refused:', reason); return reason; };

// Returns null when the request is allowed, or a short reason string when it is not.
export async function checkAccess(request, env, ctx) {
  // Access attached to the Worker itself: Cloudflare has already signed the visitor in.
  if (ctx && ctx.access) return null;
  const token = tokenFrom(request);
  if (!token) return deny('no Access token on the request — is Access enabled for all traffic on this Worker?');
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return deny('ACCESS_TEAM_DOMAIN or ACCESS_AUD not set');
  const [h, p, sig] = token.split('.');
  if (!h || !p || !sig) return deny('malformed token');
  try {
    const header = decodeJson(h);
    const payload = decodeJson(p);
    const now = Math.floor(Date.now() / 1000);
    const aud = (Array.isArray(payload.aud) ? payload.aud : [payload.aud]).map(trim);
    const allowed = String(env.ACCESS_AUD).split(',').map(trim).filter(Boolean);
    if (!aud.some((a) => allowed.includes(a))) return deny(`audience mismatch — token aud: ${aud.join(', ')} · configured: ${allowed.join(', ')}`);
    if (payload.exp && payload.exp < now) return deny('token expired');
    if (payload.iss && trim(payload.iss) !== trim(env.ACCESS_TEAM_DOMAIN)) return deny(`issuer mismatch — token iss: ${payload.iss} · configured: ${env.ACCESS_TEAM_DOMAIN}`);
    const jwk = (await getKeys(env.ACCESS_TEAM_DOMAIN)).find((k) => k.kid === header.kid);
    if (!jwk) return deny('signing key not found at team domain');
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(sig), new TextEncoder().encode(`${h}.${p}`));
    return ok ? null : deny('bad signature');
  } catch (e) {
    return deny('verification error: ' + (e && e.message));
  }
}
