// The owner of the game: only this player can be Bigfoot. He types a secret code once, in the menu, and this browser remembers it. The code
// itself is nowhere in the game. From the code comes a key, and with that key he signs his number in a room: the others check that with the
// half of the key that everybody may know, and only then they see a Bigfoot. So changing something in your own browser doesn't help.
const SAVED = 'vr-baseplate owner';
const SALT = 'vr-baseplate owner', ROUNDS = 400000;    // many rounds, so guessing codes takes forever
const LETTERS = 12;
const OPEN = { kty: 'EC', crv: 'P-256', x: 'g80_-vmKtJE0wOiYXise4BA3cCm5iwQ4Gq5xe3d_rQ4', y: 'URLxcEO1wh7oB4FH6p5Xuytly5_sq1LdHeePZpEfyjw' };
const KIND = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const bytes = (text) => new TextEncoder().encode(text);
const pack = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
const unpack = (text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
const says = (id) => bytes(`Bigfoot is ${id}`);

let open = null;
/** Whether the player with this number in the room is the owner: `proof` is what he sent. */
export async function isOwner(id, proof) {
  if (typeof proof !== 'string' || proof.length > 120 || !globalThis.crypto?.subtle) return false;
  try {
    open ??= crypto.subtle.importKey('jwk', OPEN, KIND, false, ['verify']);
    return await crypto.subtle.verify(SIGN, await open, unpack(proof), says(id));
  } catch { return false; }
}

/** The secret half of the key, when the code is right, or null. */
async function keyOf(code) {
  if (code.length !== LETTERS || !globalThis.crypto?.subtle) return null;
  try {
    const from = await crypto.subtle.importKey('raw', bytes(code), 'PBKDF2', false, ['deriveBits']);
    const d = pack(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(SALT), iterations: ROUNDS }, from, 256)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const key = await crypto.subtle.importKey('jwk', { ...OPEN, d }, KIND, false, ['sign']);
    return await isOwner('me', pack(await crypto.subtle.sign(SIGN, key, says('me')))) ? key : null;
  } catch { return null; }                              // a wrong code gives a key that doesn't fit
}

/** `changed()` is called when it turns out that you are the owner, and when what you show to the others is ready. */
export function makeOwner({ changed, signed }) {
  let key = null, asked = '', proof = null;
  const owner = {
    /** Whether you are the owner. */
    get yes() { return !!key; },
    fits: (code) => code.length === LETTERS,
    /** Tries a code. Resolves to whether it is the right one. */
    async try(code) {
      const found = await keyOf(code);
      if (!found) return false;
      key = found;
      asked = '';
      try { localStorage.setItem(SAVED, code); } catch { /* it isn't kept */ }
      changed();
      return true;
    },
    /** What you show to the others, so they know it is you. `id` is your number in the room. */
    proof(id) {
      if (!key || !id) return null;
      if (asked !== id) {
        asked = id;
        proof = null;
        crypto.subtle.sign(SIGN, key, says(id)).then((sign) => { if (asked === id) { proof = pack(sign); signed(); } }, () => {});
      }
      return proof;
    },
    /** You typed the code in this browser before. */
    async start() {
      let code = null;
      try { code = localStorage.getItem(SAVED); } catch { /* nothing was kept */ }
      if (code) await owner.try(code);
    },
  };
  return owner;
}
