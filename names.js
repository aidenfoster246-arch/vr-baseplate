// Your own name, the one your friends know from VR. A web page can't read it from your headset, so you type it once: on the start page, or
// in the menu. It is kept in this browser, and only sent to the players in your room.
const SAVED = 'vr-baseplate name';
export const LONGEST = 20;

/** Only letters, numbers, spaces and _ . - are left of a name. Names of other players go through this too. */
export const cleanName = (text) => (typeof text === 'string' ? text : '').slice(0, 80).normalize('NFC').replace(/[^\p{L}\p{N} _.-]/gu, '').replace(/ {2,}/g, ' ').trim().slice(0, LONGEST).trim();

/** What somebody is called who didn't type a name: always the same number for the same player. */
export function numberName(id) {
  let sum = 7;
  for (const letter of String(id)) sum = (sum * 31 + letter.charCodeAt(0)) % 9973;
  return `Player ${1 + (sum % 99)}`;
}

/** `changed(name)` is called when you are called something else. */
export function makeNames({ changed }) {
  let name = '';
  try { name = cleanName(localStorage.getItem(SAVED)); } catch { /* nothing was kept */ }
  let typed = '', on = false, big = false;
  const row = (letters) => [...letters].map((one) => ({ key: 'letter', name: one, big: true }));

  const names = {
    get name() { return name; },
    set(text) {
      const now = cleanName(text);
      if (now === name) return;
      name = now;
      try { localStorage.setItem(SAVED, name); } catch { /* it isn't kept */ }
      changed(name);
    },
    /** You are typing it on the keyboard of the menu. */
    get typing() { return on; },
    get typed() { return typed; },
    start() { on = true; big = false; typed = name; },
    stop() { on = false; },
    keys: () => {
      const of = (letters) => row(big ? letters : letters.toLowerCase());
      return [...row('1234567890'), ...of('QWERTYUIOP'), ...of('ASDFGHJKL'), { key: 'erase', name: '\u232B', big: true }, ...of('ZXCVBNM'), ...row('_'), { key: 'big', name: 'Aa', big: true, on: big }, { key: 'enter', name: 'OK', big: true, on: true }];
    },
    /** A key of that keyboard. Returns whether you are done. */
    pressed(item) {
      if (item.key === 'letter') { if (typed.length < LONGEST) typed += item.name; } else if (item.key === 'erase') typed = typed.slice(0, -1);
      else if (item.key === 'big') big = !big;
      else if (item.key === 'enter') { on = false; names.set(typed); return true; }
      return false;
    },
  };
  return names;
}
