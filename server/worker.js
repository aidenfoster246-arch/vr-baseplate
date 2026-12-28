// The small server of the game, for Cloudflare Workers. It does three things:
//   1. "Log in with Meta": it asks Meta who somebody is. For that it needs a secret of Meta, and that can't be in the game itself.
//   2. It keeps what every player has unlocked, so it is there on every headset he logs in on.
//   3. It gives a player a signed badge with his real Meta name, so the others in his room know that nobody made that name up.
// How to set it up is in README.md. What it needs: META_APP_SECRET, and a KV store with the name SAVES.
// CROWN can have the Meta name of the one player with the king's crown.
const GAME = 'https://aidenfoster246-arch.github.io/vr-baseplate/';
const APP_ID = '1493005305585391';     // the app at Meta, and the organization it belongs to. These two are not secret
const ORG_ID = '841019190784009';
const appOf = (env) => env.META_APP_ID ?? APP_ID, orgOf = (env) => env.META_ORG_ID ?? ORG_ID;
const DAYS = 90;                       // so long you stay logged in
const DAY = 86400;
const BADGE_FOR = 6 * 3600;            // seconds that a badge is good for

const text = new TextEncoder();
const pack = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unpack = (word) => Uint8Array.from(atob(word.replace(/-/g, '+').replace(/_/g, '/')), (letter) => letter.charCodeAt(0));
const now = () => Math.floor(Date.now() / 1000);
const clean = (name) => (typeof name === 'string' ? name : '').normalize('NFC').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 24);
class Wrong extends Error { constructor(status, why) { super(why); this.status = status; } }

/** The keys of this server. It makes them itself, the first time. */
let keys = null;
async function getKeys(env) {
  if (keys) return keys;
  let kept = await env.SAVES.get('keys', 'json');
  if (!kept) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    kept = { sign: await crypto.subtle.exportKey('jwk', pair.privateKey), open: await crypto.subtle.exportKey('jwk', pair.publicKey), session: pack(crypto.getRandomValues(new Uint8Array(32))) };
    await env.SAVES.put('keys', JSON.stringify(kept));
  }
  keys = {
    open: { kty: kept.open.kty, crv: kept.open.crv, x: kept.open.x, y: kept.open.y },
    sign: await crypto.subtle.importKey('jwk', kept.sign, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']),
    session: await crypto.subtle.importKey('raw', unpack(kept.session), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']),
  };
  return keys;
}

async function newToken(env, id, name) {
  const what = pack(text.encode(JSON.stringify({ id, name, until: now() + DAYS * DAY })));
  return `${what}.${pack(await crypto.subtle.sign('HMAC', (await getKeys(env)).session, text.encode(what)))}`;
}
/** Who sends this: { id, name, until }. */
async function whoIs(request, env) {
  const [, what, sign] = (request.headers.get('Authorization') ?? '').match(/^Bearer ([\w-]{10,600})\.([\w-]{20,100})$/) ?? [];
  if (!what || !await crypto.subtle.verify('HMAC', (await getKeys(env)).session, unpack(sign), text.encode(what))) throw new Wrong(401, 'log in again');
  const who = JSON.parse(new TextDecoder().decode(unpack(what)));
  if (who.until < now()) throw new Wrong(401, 'log in again');
  return who;
}

/** Only what belongs to the game is kept. What somebody unlocked before always stays. */
function tidy(progress, before = {}) {
  const words = (list) => (Array.isArray(list) ? list : []).filter((one) => typeof one === 'string' && /^[\w-]{1,24}$/.test(one));
  return {
    open: [...new Set([...words(before.open), ...words(progress?.open)])].slice(0, 60),
    giant: before.giant === true || progress?.giant === true,
    look: Number.isInteger(progress?.look) && progress.look >= 0 && progress.look < 100 ? progress.look : null,
    wear: words([progress?.wear])[0] ?? 'none',
  };
}
const isKing = (env, name) => !!env.CROWN && clean(env.CROWN).toLowerCase() === name.toLowerCase();
const read = (env, id) => env.SAVES.get(`player:${id}`, 'json');
const write = (env, id, name, progress) => env.SAVES.put(`player:${id}`, JSON.stringify({ name, progress, at: now() }));

/** Asks something of Meta. */
async function meta(path, options) {
  const answer = await fetch(`https://graph.oculus.com/${path}`, options), data = await answer.json().catch(() => ({}));
  if (!answer.ok || data.error) throw new Wrong(502, `Meta says: ${String(data.error?.message ?? answer.status).slice(0, 160)}`);
  return data;
}
/** Somebody comes back from Meta with a code: Meta tells who he is. */
async function logIn({ code, org_scoped_id: his }, env) {
  if (typeof code !== 'string' || code.length > 2000 || !/^\d{1,30}$/.test(String(his))) throw new Wrong(400, 'that is not an answer of Meta');
  const { oauth_token: token } = await meta('sso_authorize_code', { method: 'POST', body: new URLSearchParams({ code, org_scoped_id: String(his), access_token: `OC|${appOf(env)}|${env.META_APP_SECRET}` }) });
  if (!token) throw new Wrong(502, 'Meta gave no key');
  const { id, alias } = await meta(`me?${new URLSearchParams({ access_token: token, fields: 'id,alias' })}`);
  const name = clean(alias);
  if (!/^\d{1,30}$/.test(String(id ?? '')) || String(id) === '0') throw new Wrong(502, 'Meta gave no player. Is "User ID" allowed in the Data Use Checkup?');
  if (!name) throw new Wrong(502, 'Meta gave no name. Is "User Profile" allowed in the Data Use Checkup?');
  const before = await read(env, id);
  if (!before || before.name !== name) await write(env, id, name, tidy(before?.progress, before?.progress));
  return { token: await newToken(env, String(id), name), name, crown: isKing(env, name), progress: before?.progress ?? null };
}

const missing = (env) => [['META_APP_SECRET', !!env.META_APP_SECRET], ['SAVES', !!env.SAVES?.get]];
/** What you see when you open the address of the server yourself: what is still missing. */
async function checkPage(env) {
  const list = missing(env);
  let says = '';
  if (list.every(([, ok]) => ok)) { // a wrong code on purpose: then Meta tells whether the app itself is right
    try { await meta('sso_authorize_code', { method: 'POST', body: new URLSearchParams({ code: 'test', org_scoped_id: '1', access_token: `OC|${appOf(env)}|${env.META_APP_SECRET}` }) }); } catch (error) { says = error.message; }
  }
  const safe = (word) => word.replace(/[<>&]/g, '');
  return new Response(`<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>VR Baseplate server</title><body style="font:20px/1.6 system-ui;max-width:34em;margin:3em auto;padding:0 1em"><h1>The server is on</h1><p>${list.map(([name, ok]) => `${ok ? '\u2705' : '\u274C'} ${name}${ok ? '' : ' is missing'}`).join('<br>')}</p>${says ? `<p>A test with a wrong code on purpose. ${safe(says)}</p>` : ''}</body>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

async function answer(request, env) {
  const { pathname } = new URL(request.url), what = `${request.method} ${pathname}`;
  if (what === 'GET /') return checkPage(env);
  const gone = missing(env).filter(([, ok]) => !ok);
  if (gone.length) throw new Wrong(503, `not ready: ${gone.map(([name]) => name).join(', ')}`);
  const body = async () => { const words = await request.text(); if (words.length > 6000) throw new Wrong(413, 'too much'); try { return JSON.parse(words); } catch { throw new Wrong(400, 'strange'); } };
  switch (what) {
    case 'GET /login': return Response.redirect(`${env.META_LOGIN ?? 'https://auth.oculus.com/sso/'}?${new URLSearchParams({ redirect_uri: env.GAME ?? GAME, organization_id: orgOf(env) })}`, 302);
    case 'GET /key': return Response.json((await getKeys(env)).open, { headers: { 'Cache-Control': 'max-age=3600' } });
    case 'POST /session': return Response.json(await logIn(await body(), env));
    case 'GET /me': {
      const who = await whoIs(request, env), kept = await read(env, who.id);
      return Response.json({ name: who.name, crown: isKing(env, who.name), progress: kept?.progress ?? null, token: who.until - now() < (DAYS - 7) * DAY ? await newToken(env, who.id, who.name) : undefined });
    }
    case 'PUT /me': {
      const who = await whoIs(request, env), before = await read(env, who.id), progress = tidy((await body()).progress, before?.progress);
      if (JSON.stringify(progress) !== JSON.stringify(before?.progress)) await write(env, who.id, who.name, progress);
      return Response.json({ progress });
    }
    case 'DELETE /me': await env.SAVES.delete(`player:${(await whoIs(request, env)).id}`); return Response.json({});
    case 'POST /badge': {
      const who = await whoIs(request, env), { peer } = await body();
      if (typeof peer !== 'string' || !/^[\w-]{4,80}$/.test(peer)) throw new Wrong(400, 'strange');
      const badge = { name: who.name, crown: isKing(env, who.name), until: now() + BADGE_FOR };
      const sign = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, (await getKeys(env)).sign, text.encode(JSON.stringify([peer, badge.name, badge.crown, badge.until])));
      return Response.json({ ...badge, sign: pack(sign) });
    }
    default: throw new Wrong(404, 'nothing here');
  }
}

export default {
  async fetch(request, env) {
    const home = new URL(env.GAME ?? GAME).origin, headers = { 'Access-Control-Allow-Origin': home, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    let reply;
    try {
      const from = request.headers.get('Origin');
      if (from && from !== home) throw new Wrong(403, 'only for the game');
      reply = await answer(request, env);
    } catch (error) {
      if (!(error instanceof Wrong)) console.error(error);
      reply = Response.json({ error: error instanceof Wrong ? error.message : 'something went wrong' }, { status: error.status ?? 500 });
    }
    reply = new Response(reply.body, reply);
    for (const [name, value] of Object.entries(headers)) reply.headers.set(name, value);
    return reply;
  },
};
