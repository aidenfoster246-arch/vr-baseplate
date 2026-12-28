// Things that only one person may have: being Bigfoot is for the owner of the game, and the king's crown is for one other player. Whoever it
// is types a secret code once, in the menu, and this browser remembers it. The codes themselves are nowhere in the game. From a code comes
// a key, and with that key he signs his number in a room: the others check that with the half of the key that everybody may know, and only
// then they see it. So changing something in your own browser doesn't help, and neither does using somebody's name.
const ROUNDS = 400000;    // many rounds, so guessing codes takes forever
const ONLY = {
  owner: { saved: 'vr-baseplate owner', says: 'Bigfoot is', open: { x: 'g80_-vmKtJE0wOiYXise4BA3cCm5iwQ4Gq5xe3d_rQ4', y: 'URLxcEO1wh7oB4FH6p5Xuytly5_sq1LdHeePZpEfyjw' } },
  crown: { saved: 'vr-baseplate crown', says: 'The crown is for', open: { x: 'aZAhnnwOWJHoCJRV_A8Nt8WU0hN21QbbFNSh0pFmDzE', y: 'H_eWycB1gKDEiPVJfmimXmy484wEtUPYyNOb7SziT1E' } },
};
const LETTERS = 12;
const openOf = (what) => ({ kty: 'EC', crv: 'P-256', ...ONLY[what].open });
const KIND = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const bytes = (text) => new TextEncoder().encode(text);
const pack = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
const unpack = (text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
const says = (what, id) => bytes(`${ONLY[what].says} ${id}`);

const open = {};
/** Whether the player with this number in the room may have `what` ('owner' or 'crown'): `proof` is what he sent. */
export async function proves(what, id, proof) {
  if (typeof proof !== 'string' || proof.length > 120 || !globalThis.crypto?.subtle) return false;
  try {
    open[what] ??= crypto.subtle.importKey('jwk', openOf(what), KIND, false, ['verify']);
    return await crypto.subtle.verify(SIGN, await open[what], unpack(proof), says(what, id));
  } catch { return false; }
}

/** The secret half of the key, when the code is right, or null. */
async function keyOf(what, code) {
  if (code.length !== LETTERS || !globalThis.crypto?.subtle) return null;
  try {
    const from = await crypto.subtle.importKey('raw', bytes(code), 'PBKDF2', false, ['deriveBits']);
    const d = pack(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(ONLY[what].saved), iterations: ROUNDS }, from, 256)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const key = await crypto.subtle.importKey('jwk', { ...openOf(what), d }, KIND, false, ['sign']);
    return await proves(what, 'me', pack(await crypto.subtle.sign(SIGN, key, says(what, 'me')))) ? key : null;
  } catch { return null; }                              // a wrong code gives a key that doesn't fit
}

/** `what` only one person may have. `changed()` is called when it turns out that it is you, and `signed()` when what you show to the others is
 * ready. */
export function makeOnly(what, { changed, signed }) {
  let key = null, asked = '', proof = null;
  const only = {
    /** Whether it is you. */
    get yes() { return !!key; },
    fits: (code) => code.length === LETTERS,
    /** Tries a code. Resolves to whether it is the right one. */
    async try(code) {
      const found = await keyOf(what, code);
      if (!found) return false;
      key = found;
      asked = '';
      try { localStorage.setItem(ONLY[what].saved, code); } catch { /* it isn't kept */ }
      changed();
      return true;
    },
    /** What you show to the others, so they know it is you. `id` is your number in the room. */
    proof(id) {
      if (!key || !id) return null;
      if (asked !== id) {
        asked = id;
        proof = null;
        crypto.subtle.sign(SIGN, key, says(what, id)).then((sign) => { if (asked === id) { proof = pack(sign); signed(); } }, () => {});
      }
      return proof;
    },
    /** You typed the code in this browser before. */
    async start() {
      let code = null;
      try { code = localStorage.getItem(ONLY[what].saved); } catch { /* nothing was kept */ }
      if (code) await only.try(code);
    },
  };
  return only;
}
