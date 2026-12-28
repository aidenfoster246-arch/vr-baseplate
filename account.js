import { cleanName } from './names.js?v=27';

// Your account: you log in with Meta, and then the others see your real Meta name, and what you unlocked is there on every headset. Meta
// only talks to a server that knows a secret, so the game has a small one (see server/). Without its address here nobody can log in, and
// everything is only kept in this browser.
const ADDRESS = '';
const SAVED = 'vr-baseplate account', STARTED = 'vr-baseplate login';
const WAITS = 3;              // seconds between something new and saving it
const TAKES = 15 * 60;        // seconds you have to log in at Meta

// Only for trying things out on your own computer: ?account=localhost:9001
const asked = new URLSearchParams(location.search).get('account');
const SERVER = asked && /^localhost:\d+$/.test(asked) ? `http://${asked}` : ADDRESS;

const unpack = (word) => Uint8Array.from(atob(word.replace(/-/g, '+').replace(/_/g, '/')), (letter) => letter.charCodeAt(0));
const KIND = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' };

/**
 * `changed()` is called when you are somebody else now, `says(text)` tells something on the start page, `progress()` gives what you
 * unlocked and `load(progress)` puts what was saved into the game (without it: a clean start).
 */
export function makeAccount({ changed, says, progress, load }) {
  let mine = null;            // { token, name, crown }
  try { mine = JSON.parse(localStorage.getItem(SAVED)); } catch { /* nothing was kept */ }
  if (typeof mine?.token !== 'string' || !cleanName(mine.name)) mine = null;
  let badge = null, badgeFor = null, open = null, saving = 0, sent = '';
  const keep = () => { try { if (mine) localStorage.setItem(SAVED, JSON.stringify(mine)); else localStorage.removeItem(SAVED); } catch { /* it isn't kept */ } };

  async function ask(what, path, body) {
    const answer = await fetch(SERVER + path, { method: what, headers: { ...(mine ? { Authorization: `Bearer ${mine.token}` } : null), ...(body ? { 'Content-Type': 'application/json' } : null) }, body: body && JSON.stringify(body) });
    const data = await answer.json().catch(() => ({}));
    if (answer.ok) return data;
    if (answer.status === 401 && mine) { mine = null; badge = badgeFor = null; keep(); changed(); }
    throw new Error(data.error ?? 'the server does not answer');
  }
  /** What the server says about you. What you unlocked before you logged in goes along to your account. */
  function gotMe({ name, crown, progress: saved, token }) {
    mine = { token: token ?? mine.token, name: cleanName(name), crown: crown === true };
    keep();
    badge = badgeFor = null;
    sent = JSON.stringify(saved ?? null);
    if (saved) load(saved);
    changed();
    account.save();
  }
  async function push() {
    clearTimeout(saving);
    saving = 0;
    const now = progress(), words = JSON.stringify(now);
    if (!mine || words === sent) return;
    await ask('PUT', '/me', { progress: now });
    sent = words;
  }

  const account = {
    /** Whether there is a server: without it nobody can log in. */
    get ready() { return !!SERVER; },
    get name() { return mine?.name ?? ''; },
    get crown() { return !!mine?.crown; },
    logIn() {
      if (!SERVER) return;
      try { sessionStorage.setItem(STARTED, String(Date.now())); } catch { /* then it doesn't work */ }
      location.href = `${SERVER}/login`;
    },
    /** Everything is saved first, and then this headset forgets you. */
    async logOut() {
      try { await push(); } catch { return void says('That could not be saved. Try again'); }
      mine = null;
      badge = badgeFor = null;
      keep();
      load(null);
      changed();
    },
    /** Takes everything the server knows about you away. */
    async forget() {
      try { await ask('DELETE', '/me'); } catch { return void says('That did not work. Try again'); }
      mine = null;
      badge = badgeFor = null;
      keep();
      load(null);
      changed();
    },
    /** You unlocked something, or look different now. */
    save() {
      if (!mine || saving) return;
      saving = setTimeout(() => push().catch(() => { saving = setTimeout(() => { saving = 0; account.save(); }, 20000); }), WAITS * 1000);
    },
    /** What you show to the others, so they know your name is real. `peer` is your number in the room. */
    badge(peer) {
      if (!mine || !peer) return null;
      if (badgeFor !== peer || (badge && badge.until * 1000 < Date.now() + 60000)) {
        badgeFor = peer;
        badge = null;
        ask('POST', '/badge', { peer }).then((one) => { if (badgeFor === peer) { badge = one; changed(); } }, () => { setTimeout(() => { if (badgeFor === peer && !badge) badgeFor = null; }, 8000); });
      }
      return badge;
    },
    /** Reads the badge of somebody else: { name, crown }, or null when it isn't real. */
    async read(peer, shown) {
      if (!SERVER || !shown || typeof shown.sign !== 'string' || shown.sign.length > 120 || typeof shown.name !== 'string' || !(shown.until * 1000 > Date.now())) return null;
      try {
        open ??= fetch(`${SERVER}/key`).then((answer) => answer.json()).then(({ kty, crv, x, y }) => crypto.subtle.importKey('jwk', { kty, crv, x, y }, KIND, false, ['verify']));
        const real = await crypto.subtle.verify(SIGN, await open, unpack(shown.sign), new TextEncoder().encode(JSON.stringify([peer, shown.name, shown.crown, shown.until])));
        return real ? { name: cleanName(shown.name), crown: shown.crown === true } : null;
      } catch { open = null; return null; }
    },
    /** Did you just come back from Meta? Or were you logged in already? */
    async start() {
      if (!SERVER) return;
      const [, word] = location.hash.match(/^#([\w+/=%-]{20,4000})$/) ?? [];
      let began = 0;
      try { began = Number(sessionStorage.getItem(STARTED)); sessionStorage.removeItem(STARTED); } catch { /* never mind */ }
      if (word) {
        history.replaceState(null, '', location.pathname + location.search);
        if (Date.now() - began < TAKES * 1000) { // you started it yourself, on this page
          says('Logging in\u2026');
          try {
            const { code, org_scoped_id } = JSON.parse(new TextDecoder().decode(unpack(decodeURIComponent(word))));
            mine = null;
            return gotMe(await ask('POST', '/session', { code, org_scoped_id: String(org_scoped_id) }));
          } catch (error) { return void says(`Logging in did not work: ${error.message}`); }
        }
      }
      if (mine) try { gotMe(await ask('GET', '/me')); } catch { /* no connection: what this browser kept is still there */ }
    },
  };
  addEventListener('pagehide', () => { if (saving && mine) push().catch(() => {}); });
  return account;
}
