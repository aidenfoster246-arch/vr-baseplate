// What players are called. A name is never typed: it is somebody's real Meta name (see account.js), and without that he is a number.
const LONGEST = 24;

/** Only letters, numbers, spaces and _ . - are left of a name. */
export const cleanName = (text) => (typeof text === 'string' ? text : '').slice(0, 80).normalize('NFC').replace(/[^\p{L}\p{N} _.-]/gu, '').replace(/ {2,}/g, ' ').trim().slice(0, LONGEST).trim();

/** What somebody is called who isn't logged in: always the same number for the same player. */
export function numberName(id) {
  let sum = 7;
  for (const letter of String(id)) sum = (sum * 31 + letter.charCodeAt(0)) % 9973;
  return `Player ${1 + (sum % 99)}`;
}
