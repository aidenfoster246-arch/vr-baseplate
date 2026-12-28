import * as THREE from 'three';
import { JOINTS } from './body.js?v=27';
import { makeNet } from './net.js?v=27';
import { proves } from './only.js?v=27';
import { numberName } from './names.js?v=27';
import { ANYONE, GIANT, LOOKS, PEOPLE } from './people.js?v=27';
import { KINDS } from './weapons.js?v=27';
import { torn } from './limbs.js?v=27';
import { WEARS } from './avatar.js?v=27';

// Playing together: how you see the others, how they see you, the enemies you share, and your voices. net.js does the connection.
// Everything is in metres and seconds.
const MOVES_PER_SECOND = 24;    // how often the others hear where you are,
const ENEMIES_PER_SECOND = 15;  // and where the enemies are that your headset moves
const BEHIND = 0.09;            // you see the others this long ago, so they move smoothly
const PLAYER_HURT = 0.75;       // how much of the damage of a weapon counts when it hits a player
const COMES_AT = 2.6;           // how far from somebody you appear in his room
const COMES_BACK_AT = [5, 9];   // the same after you died
const MOST_THINGS = 14;         // enemies and bodies together
const REMEMBERS = 90;           // the wounds a newcomer still gets to see on somebody
const KIND_LIST = Object.keys(KINDS);
const STATES = ['waiting', 'hunting', 'punching', 'hurt', 'down', 'rising', 'crawling', 'dying', 'dead'];
const STAYS = /^(wound|sever|halve|chop|breakBone|dent|change|soak_mark|beast|open|organ|gut)$/; // what somebody who comes later also has to know
const DECIDES = /^(dying|breakBone|tear|lame)$/;                                    // what only his own headset can decide
const UP = new THREE.Vector3(0, 1, 0);

const LOUD = 1.9;              // how loud voices are
const short = (x) => Math.round(x * 1e4) / 1e4;
/** Makes something ready to send. Places and directions become three numbers. */
const pack = (x) => (x?.isVector3 ? [short(x.x), short(x.y), short(x.z)] : typeof x === 'number' ? short(x) : x ?? null);
/** And back. Whatever comes from another headset can be wrong, so only what makes sense gets through. */
const isNumber = (x) => typeof x === 'number' && Number.isFinite(x);
function unpack(x) {
  if (x === null || typeof x === 'boolean') return x;
  if (isNumber(x)) return x;
  if (typeof x === 'string' && x.length < 24) return x;
  if (Array.isArray(x) && x.length === 3 && x.every((n) => isNumber(n) && Math.abs(n) < 500)) return new THREE.Vector3(...x);
  throw new Error('strange message');
}
// What belongs to every message about a body: o is one of its bones, s a word, n a number, v a place or a direction, b yes or no.
// With a ? it can be left out.
const TAKES = Object.entries({
  spray: 'vvvns?', chunks: 'vvvnn?n?', soak_mark: 'vvvnnn?', soak_stream: 'vvnn', soak_soakFrom: 'ovvvnn', wound: 'novvvnnnnbs?', dent: 'vvnn', bleed: 'ovvvnnn',
  change: 'nn?n?bn?', sever: 'onvvbsnn', halve: 'nvvb?n?', chop: 'nnnvnn', breakBone: 'sv?b', tear: 'on', lame: 'nn', open: 'vn', organ: 'snv', gut: 'nb', hurl: 'vv', '!sleep': 'n', '!sweep': 'bvnb', beast: 'sn?n?', '!beast': 'sn?n?', '!limb': 'sn', dying: 'bnno?v?v?',
  '!hurt': 'onvnb?n?', '!kicked': 'ovn', '!shove': 'ovn', '!vital': 's', '!breakBone': 'sv?', noise: 'svnn', pound: 'vnn', '!lose': 'n', '!pulledOut': 'n', '!bleedOut': 'bno?v?v?', '!holdOnto': 'ovvon',
}).reduce((all, [what, types]) => all.set(what, types.match(/.\??/g)), new Map());
const isId = (x) => Number.isInteger(x) && x > 0 && x < 65536;
const newId = () => 1 + Math.floor(Math.random() * 65534);

/** Reads one message about a body. Returns null if it makes no sense. */
function read(item, bones) {
  if (!Array.isArray(item) || !TAKES.has(item[0])) return null;
  const types = TAKES.get(item[0]), [what, ...rest] = item;
  if (rest.length > types.length) return null;
  try {
    const args = rest.map(unpack);
    const fits = types.every(([type, free], i) => {
      const x = args[i] ?? null;
      if (x === null) return !!free;
      if (type === 'o') return typeof x === 'string' && Object.hasOwn(bones, x);
      return type === 'v' ? !!x.isVector3 : typeof x === { s: 'string', n: 'number', b: 'boolean' }[type];
    });
    return fits ? { what, args } : null;
  } catch { return null; }
}

/** What came in about one person, with the time, so you can see him move smoothly from one moment to the next. */
class Track {
  constructor() { this.list = []; }
  add(time, values) {
    if (this.list.length && Math.abs(time - this.list.at(-1).time) > 4000) this.list.length = 0; // his clock started again
    if (this.list.length && time <= this.list.at(-1).time) return;
    this.list.push({ time, values });
    if (this.list.length > 12) this.list.shift();
  }
  /** Fills `target` with where he was at `time`. Returns false if nothing is known yet. */
  at(time, target) {
    const { list } = this;
    if (!list.length) return false;
    let i = list.length - 1;
    while (i > 0 && list[i].time > time) i -= 1;
    const one = list[i], next = list[i + 1];
    target.one = one.values;
    target.next = next?.values ?? one.values;
    target.mix = next ? THREE.MathUtils.clamp((time - one.time) / Math.max(next.time - one.time, 1), 0, 1) : 0;
    return true;
  }
}

/**
 * `struck(damage, zone, from)` is called when somebody hits you, `say` shows a message in your menu, `changed` is called when
 * the page of the menu has to be drawn again, and `moveTo(place, look)` puts you somewhere else.
 */
export function makeOnline({ scene, head, player, me, grips, weapons, crowd, health, struck, blockedAt, noise, say, changed, moveTo, maimed = () => {}, bang = () => {}, carry = () => {}, rip = () => {}, map = null, account = null, proof = () => null, askMic = async () => false }) {
  let mapTurn = 0;             // how often somebody chose another map in this room: the last choice counts
  const others = new Map();    // the other players, by the name of their connection
  const things = new Map();    // every enemy and body, by number: { id, owner, enemy, queue, out, log, track }
  let look = Math.floor(Math.random() * PEOPLE.length), wear = 'none', chosen = false;
  let bodyId = newId();
  let alive = true;
  let out = false;             // you are knocked out
  let lastHit = { by: null, at: -99 };
  let arrives = false;         // you just came into a room, so you still have to get a place
  let clock = 0, movesIn = 0, enemiesIn = 0;
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion();

  const net = makeNet({
    hello: () => ({ badge: account?.badge(net.me) ?? undefined, look, wear, crown: wear === 'crown' ? proof('crown', net.me) : undefined, limbs: me.limbs?.write() ?? null, body: bodyId, size: short(me.size), alive, mic: net.talking, map: map?.now, turn: mapTurn }),
    joined, left, message, voice,
    info: gotInfo,
    move: gotMove,
    state(text) { if (text) say(text); changed(); },
  });
  const here = () => [...others.values()];
  const mine = (thing) => thing.owner === null || thing.owner === net.me;

  // ---------------------------------------------------------------- the enemies

  /** An enemy of yours: from now on everybody hears what happens to him. */
  function register(enemy, id = newId(), log = []) {
    const thing = { id, owner: null, enemy, queue: [], out: [], log, track: new Track() };
    things.set(id, thing);
    enemy.shareWith(sharing(thing));
    return thing;
  }
  const sharing = (thing) => (what, args) => {
    const item = [what, ...args.map(pack)];
    remember(thing, item);
    if (net.room && others.size) thing.out.push(item);
  };
  function remember(thing, item) {
    if (!STAYS.test(item[0])) return;
    thing.log.push(item);
    if (thing.log.length > REMEMBERS) { // old wounds are forgotten first, but not what he has lost
      const i = thing.log.findIndex(([what]) => /wound|change|soak/.test(what));
      if (i >= 0) thing.log.splice(i, 1);
    }
  }
  const thingOf = (enemy) => { for (const thing of things.values()) if (thing.enemy === enemy) return thing; return null; };

  function flush() {
    for (const thing of [...things.values(), ...here().map((one) => one.thing)]) {
      if (!thing?.out.length) continue;
      const list = thing.out.splice(0);
      for (let i = 0; i < list.length; i += 50) net.send({ t: 'do', e: thing.id, l: list.slice(i, i + 50) });
    }
  }

  /** Tells somebody about one of your enemies, with everything that has happened to him. */
  function introduce(thing, to) {
    const { enemy } = thing;
    if (!enemy) return;
    const { position } = enemy.object;
    net.sendTo(to, { t: 'spawn', e: thing.id, p: ANYONE.indexOf(enemy.person), m: enemy.manner ?? 'fight', s: short(enemy.size), x: short(position.x), z: short(position.z), y: short(enemy.yaw) });
    for (let i = 0; i < thing.log.length; i += 50) net.sendTo(to, { t: 'do', e: thing.id, l: thing.log.slice(i, i + 50), old: true });
    enemy.sayDying();
  }

  /** Somebody else's enemy comes into your game. */
  function gotSpawn(from, { e, p, m, s, x, z, y }) {
    if (!isId(e) || things.has(e) || things.size >= MOST_THINGS || !ANYONE[p] || ![s, x, z, y].every(isNumber)) return;
    const thing = { id: e, owner: from, enemy: null, queue: [], out: [], log: [], track: new Track() };
    things.set(e, thing);
    crowd.fetch(ANYONE[p], THREE.MathUtils.clamp(s, 0.7, 1.45), false, (enemy) => {
      if (things.get(e) !== thing) return void enemy.remove();
      enemy.appear(v1.set(x, 0, z), y, 0.001);
      enemy.shareWith(sharing(thing));
      if (!mine(thing)) enemy.becomePuppet();
      thing.enemy = enemy;
      crowd.people.push(enemy);
      for (const item of thing.queue.splice(0)) run(thing, item);
    }, m === 'friend' || m === 'dummy' ? m : 'fight');
  }

  /** Something that somebody did to an enemy, a body or a player. */
  function gotDo(from, { e, l }) {
    if (!isId(e) || !Array.isArray(l) || l.length > 60) return;
    if (e === bodyId) return void onMe(from, l);
    const thing = things.get(e) ?? here().find((one) => one.thing?.id === e)?.thing;
    if (!thing) return;
    for (const item of l) {
      if (!read(item, me.bones)) continue;
      if (DECIDES.test(item[0]) && from !== thing.owner) continue;
      if (thing.enemy) run(thing, item);
      else if (thing.queue.length < 400) thing.queue.push(item);
    }
  }
  function run(thing, item) {
    if (item[0][0] === '!' && !mine(thing)) return;
    const { what, args } = read(item, me.bones);
    remember(thing, item);
    thing.enemy.replay(what, args);
  }

  function forget(thing, now = true) {
    things.delete(thing.id);
    if (thing.enemy && now) crowd.dismiss(thing.enemy);
  }

  // ---------------------------------------------------------------- the other players

  function joined(id, info) {
    const other = { id, look: 0, body: 0, size: 1, avatar: null, thing: null, track: new Track(), now: {}, lag: null, weapon: null, kind: -1, may: {}, signs: {}, came: clock, label: makeLabel(), voice: null, silent: false, talks: false, holds: new Map(), alive: true, eyes: new THREE.Vector3(), spots: Array.from({ length: 4 }, () => new THREE.Vector3()) };
    others.set(id, other);
    scene.add(other.label.sprite);
    gotInfo(id, info);
    for (const thing of things.values()) if (mine(thing)) introduce(thing, id);
    say(`${nameOf(other)} is here`);
    changed();
  }

  /** What he is called: his real Meta name when he is logged in, or else a number. */
  const nameOf = (other) => other.name || numberName(other.id);
  const myName = () => account?.name || (net.me ? numberName(net.me) : '');

  function gotInfo(id, info) {
    const other = others.get(id);
    if (!other) return;
    const before = `${nameOf(other)} ${other.talks}`;
    if (info.badge && other.signs.badge !== info.badge.sign) { // is that really his name?
      other.signs.badge = info.badge.sign;
      other.waits = info;
      account?.read(id, info.badge).then((who) => {
        if (others.get(id) !== other) return;
        const known = nameOf(other);
        other.name = who?.name ?? '';
        other.king = !!who?.crown;
        gotInfo(id, other.waits);
        if (nameOf(other) !== known) { other.label.draw(nameOf(other), other.talks); changed(); if (clock - other.came < 6) say(`${nameOf(other)} is here`); }
      });
    }
    if (info.badge) other.waits = info;
    // the crown is for one player only. Is it really him?
    for (const [what, wants, sign] of [['crown', info.wear === 'crown' && !other.king, info.crown]]) {
      if (!wants || !sign || other.may[what] === true) continue;
      other.waits = info;
      if (other.signs[what] !== sign) {
        other.signs[what] = sign;
        other.may[what] = null;
        proves(what, id, sign).then((yes) => { if (others.get(id) !== other) return; other.may[what] = yes; gotInfo(id, other.waits); });
      }
      if (other.may[what] === null) return;
    }
    if (LOOKS[info.look]) other.look = info.look;
    other.wear = WEARS.some((one) => one.key === info.wear) && (info.wear !== 'crown' || other.may.crown || other.king) ? info.wear : 'none';
    if (Array.isArray(info.limbs)) other.lost = info.limbs.slice(0, 8);
    other.talks = !!info.mic;
    // everybody in a room is on the same map
    if (map && typeof info.map === 'string' && isNumber(info.turn) && (info.turn > mapTurn || (info.turn === mapTurn && info.map !== map.now && id < net.me))) { mapTurn = Math.min(info.turn, 9999); map.go(info.map); }
    other.alive = info.alive !== false;
    const size = other.look === GIANT ? 1 : isNumber(info.size) ? THREE.MathUtils.clamp(info.size, 0.75, 1.25) : 1;
    if (other.look === look && look !== GIANT && !chosen && net.me > id) { // two of you look the same: one of you becomes somebody else
      const taken = new Set(here().map((one) => one.look));
      const free = PEOPLE.map((_, i) => i).filter((i) => !taken.has(i));
      look = free[Math.floor(Math.random() * free.length)];
      setTimeout(() => net.hello(), 50);
    }
    const looksNew = other.shown !== `${other.look} ${other.wear} ${info.body}` || (Math.abs(size - other.size) > 0.04 && !other.thing?.log.length);
    if (isId(info.body) && other.alive && looksNew) dress(other, info.body, size);
    if (before !== `${nameOf(other)} ${other.talks}`) { other.label.draw(nameOf(other), other.talks); changed(); }
  }

  /** Gives another player a body. */
  function dress(other, body, size) {
    if (other.avatar) crowd.dismiss(other.avatar);
    other.avatar = null;
    other.size = size;
    other.shown = `${other.look} ${other.wear} ${body}`;
    const thing = other.thing = { id: body, owner: other.id, enemy: null, queue: [], out: [], log: [], track: new Track() };
    other.label.draw(nameOf(other), other.talks);
    crowd.fetch(LOOKS[other.look], other.look === GIANT ? undefined : size, true, (avatar) => {
      if (other.thing !== thing || others.get(other.id) !== other) return void avatar.remove();
      avatar.appear(v1.set(0, 0, -60), 0, 0.001);
      avatar.shareWith(sharing(thing));
      avatar.becomePuppet();
      avatar.hide(true);
      thing.enemy = other.avatar = avatar;
      avatar.playedBy = other.id;
      crowd.players.push(avatar);
      if (other.lost) avatar.limbs?.read(other.lost);
      for (const item of thing.queue.splice(0)) run(thing, item);
    }, 'fight', other.look === GIANT ? 'none' : other.wear);
  }

  function left(id) {
    const other = others.get(id);
    if (!other) return;
    others.delete(id);
    for (const hold of other.holds.values()) hold?.letGo();
    if (other.avatar) crowd.dismiss(other.avatar);
    other.weapon?.vanish();
    if (other.weapon) leaving.push(other.weapon);
    scene.remove(other.label.sprite);
    other.label.dispose();
    hush(other);
    // his enemies stay: the headset with the lowest name goes on with them
    const heir = [net.me, ...others.keys()].filter(Boolean).sort()[0];
    for (const thing of things.values()) if (thing.owner === id) give(thing, heir);
    say(`${nameOf(other)} left`);
  }
  const leaving = [];

  function give(thing, to) {
    thing.owner = to;
    if (to === net.me) { thing.owner = null; thing.enemy?.takeOver(); }
  }

  /** A player died. His body stays, and `heir` moves it from now on. */
  function gotDied(from, { heir }) {
    const other = others.get(from);
    if (!other?.thing || !other.alive) return;
    other.alive = false;
    const { thing } = other;
    other.thing = null;
    if (!other.avatar) return;
    const toMe = heir === net.me;
    crowd.players.splice(crowd.players.indexOf(other.avatar), 1);
    crowd.people.push(other.avatar);
    thing.owner = toMe ? null : heir;
    things.set(thing.id, thing);
    other.avatar = null;
    thing.enemy.seen.state = 'down';
    thing.enemy.lieDown(toMe);
    if (toMe) introduce(thing, from); // he sees his own body when he wakes up
    say(`${nameOf(other)} died`);
  }

  // ---------------------------------------------------------------- what happens to you

  function onMe(from, list) {
    const other = others.get(from);
    if (!other || !alive) return;
    for (const item of list) {
      const { what, args } = read(item, me.bones) ?? {};
      if (what === '!hurt') {
        lastHit = { by: from, at: clock };
        const [bone, amount] = args;
        struck(THREE.MathUtils.clamp(amount, 0, 999) * PLAYER_HURT, /head|neck/.test(bone) ? 'head' : 'chest', other.eyes);
      } else if (what === '!lose') {
        lastHit = { by: from, at: clock };
        struck(THREE.MathUtils.clamp(args[0], 0, 60) * PLAYER_HURT, 'chest', other.eyes);
      } else if (what === '!limb') {
        lastHit = { by: from, at: clock };
        maimed(args[0], THREE.MathUtils.clamp(args[1], 0, 1), other.eyes);
      } else if (what === '!pulledOut') struck(6, 'chest', other.eyes);
      else if (what === '!kicked') { lastHit = { by: from, at: clock }; struck(9 * Math.min(args[2], 1), 'chest', other.eyes, 4 * Math.min(args[2], 1)); }
      else if (what === 'noise') noise(...args);
      else if (what === 'bleed') me.wounded(...args);
      else if (what === 'open') me.open(args[0].clampLength(0, 1.1), THREE.MathUtils.clamp(args[1], 0.01, 1), crowd.gore);
      else if (what === 'spray') spray(...args);
      else if (what === 'chunks') chunks(...args);
    }
  }
  const { spray } = crowd.blood, chunks = (at, swing, outward, count, ...more) => crowd.blood.chunks(at, swing, outward, Math.min(count, 12), ...more);

  /** You are knocked out: for the others you are dead, and your body stays where it is. */
  function die() {
    alive = false;
    const list = [...others.keys()].sort();
    const heir = clock - lastHit.at < 8 && others.has(lastHit.by) ? lastHit.by : list[0];
    net.send({ t: 'died', heir });
    bodyId = 0;                // what happens to that body is not about you any more
  }

  /** You wake up somewhere else, as good as new. */
  function wakeUp() {
    bodyId = newId();
    alive = true;
    lastHit = { by: null, at: -99 };
    place(COMES_BACK_AT[0] + Math.random() * (COMES_BACK_AT[1] - COMES_BACK_AT[0]));
    net.hello();
  }

  /** Puts you at a distance from somebody, where nobody else is. */
  function place(distance) {
    const to = here().filter((one) => one.track.list.length).map((one) => one.eyes);
    if (!to.length) return false;
    const about = to[Math.floor(Math.random() * to.length)];
    let best = null;
    for (let i = 0; i < 12; i++) {
      const angle = Math.random() * 6.28;
      v1.set(THREE.MathUtils.clamp(about.x + Math.sin(angle) * distance, -45, 45), 0, THREE.MathUtils.clamp(about.z + Math.cos(angle) * distance, -45, 45));
      const free = Math.min(distance, ...to.map((one) => Math.hypot(one.x - v1.x, one.z - v1.z)), ...crowd.people.map((one) => Math.hypot(one.object.position.x - v1.x, one.object.position.z - v1.z)));
      if (!best || free > best.free) best = { free, at: v1.clone() };
    }
    moveTo(best.at, about);
    return true;
  }

  // ---------------------------------------------------------------- moving

  const time15 = (t) => [t & 0x7fff, (t >> 15) & 0x7fff];
  const mm = (x) => THREE.MathUtils.clamp(Math.round(x * 1000), -32767, 32767);
  const part = (x) => THREE.MathUtils.clamp(Math.round(x * 32000), -32767, 32767);
  const PLACE = 500;           // places on the floor are sent in steps of 2 mm
  const N = JOINTS.length;
  const joints = new Float32Array(72);
  const packet = new Int16Array(2048);
  const HAND_LONG = 13;        // a place, a turn, how far it is closed, and every finger
  const HANDS = 6 + N * 3 + 4, WEAPON = HANDS + 2 * HAND_LONG, SPOTS = WEAPON + 9, PLAYER_LONG = SPOTS + 16;

  /** Everything you hold: with your hands, and with a weapon that is stuck in somebody. */
  function myHolds() {
    const list = grips.map((grip) => grip.userData.holding ?? null);
    for (const weapon of weapons.all.slice(0, 2)) list.push(...(weapon.stuck && !weapon.stuck.left ? weapon.stuck.all.map((one) => one.hold) : []));
    list.length = 4;                 // no more than this are told to the others
    return Array.from(list, (one) => one ?? null);
  }
  const told = new Array(4).fill(null);
  function tellHolds() {
    myHolds().forEach((hold, i) => {
      let what = null;
      if (hold?.link) {
        const enemy = hold.owner;
        const thing = enemy && thingOf(enemy);
        if (thing && (hold.piece || !mine(thing))) what = { e: thing.id, b: hold.piece ? null : hold.bone, g: hold.piece?.tag ?? null, k: !!hold.blade };
      }
      const key = what && Object.values(what).join();
      if (key === told[i]) return;
      told[i] = key;
      net.send(what ? { t: 'hold', h: i, ...what, s: grips[i]?.userData.side === 'left' ? 0 : 1, at: pack(hold.at) } : { t: 'drop', h: i });
    });
  }

  /** The hand of another player, for what he holds: it turns along with his hand. */
  const handOf = (other, side) => ({ userData: { get strong() { return other.look === GIANT ? 6 : 1; }, jerk: 0, calm: 0.08 }, getWorldQuaternion: (target) => target.copy(other.avatar?.seen.hands[side].turn ?? target.identity()) });

  function gotHold(from, { h, e, b, g, k, s, at }) {
    const other = others.get(from);
    if (!other || !Number.isInteger(h) || h < 0 || h > 3) return;
    other.holds.get(h)?.letGo();
    other.holds.delete(h);
    const thing = things.get(e);
    if (!thing?.enemy) return;
    let where;
    try { where = unpack(at); } catch { return; }
    if (!where?.isVector3) return;
    other.spots[h].copy(where);
    const hold = thing.enemy.heldFromAfar({ bone: typeof b === 'string' ? b : null, tag: Number.isInteger(g) ? g : null, blade: !!k }, where, handOf(other, s ? 'r' : 'l'));
    if (hold) other.holds.set(h, hold);
  }

  function sendMe() {
    const p = packet, base = head.getWorldPosition(v1).clone();
    [p[1], p[2]] = time15(Math.round(performance.now()));
    p[0] = 1;
    const sides = me.sides;
    p[3] = (sides[0].tracked ? 1 : 0) | (sides[1].tracked ? 2 : 0) | (alive ? 4 : 0);
    p[4] = Math.round(base.x * PLACE);
    p[5] = Math.round(base.z * PLACE);
    const bx = p[4] / PLACE, bz = p[5] / PLACE;
    const spot = (i, at) => { p[i] = mm(at.x - bx); p[i + 1] = mm(at.y); p[i + 2] = mm(at.z - bz); };
    const way = (i, q) => { p[i] = part(q.x); p[i + 1] = part(q.y); p[i + 2] = part(q.z); p[i + 3] = part(q.w); };
    me.joints(joints);
    for (let i = 0; i < N; i++) spot(6 + i * 3, v2.fromArray(joints, i * 3));
    way(6 + N * 3, me.headTurn(q1));
    sides.forEach((side, i) => {
      const at = HANDS + i * HAND_LONG;
      spot(at, side.hand);
      way(at + 3, side.turn);
      const { grip } = side, squeeze = grip?.userData.gamepad?.buttons?.[1]?.value ?? 0;
      p[at + 7] = part(grip?.userData.weapon ? 0.82 : grip?.userData.holding || grip?.userData.prey ? 0.7 : 0.12 + 0.88 * squeeze);
      // every finger, so the others see your real hand when you play without controllers
      const trigger = grip?.userData.gamepad?.buttons?.[0]?.value ?? 0, own = grip?.userData.isHand && !grip.userData.weapon && !grip.userData.holding && !grip.userData.prey && !me.gloved ? grip.userData.fingers : null;
      for (let k = 0; k < 5; k++) p[at + 8 + k] = part(own ? own[k] : grip?.userData.weapon || grip?.userData.holding || grip?.userData.prey || me.gloved ? p[at + 7] / 32000 : 0.12 + 0.88 * (k === 1 ? Math.max(squeeze, trigger) : squeeze));
    });
    const weapon = weapons.current;
    p[WEAPON] = weapon && !weapon.leaving ? KIND_LIST.indexOf(weapon.kind) : me.gloved ? KIND_LIST.indexOf('gloves') : -1;
    if (weapon) {
      spot(WEAPON + 1, weapon.object.getWorldPosition(v2));
      way(WEAPON + 4, weapon.object.getWorldQuaternion(q1));
      p[WEAPON + 8] = part(weapon.throttle);
    }
    myHolds().forEach((hold, i) => {
      const at = SPOTS + i * 4;
      p[at] = hold?.link ? 1 : 0;
      if (hold?.link) spot(at + 1, hold.at);
    });
    net.move(p.subarray(0, PLAYER_LONG));
  }

  function sendEnemies() {
    const p = packet;
    let i = 4, count = 0;
    const send = () => {
      if (!count) return;
      [p[1], p[2]] = time15(Math.round(performance.now()));
      p[0] = 2;
      p[3] = count;
      net.move(p.subarray(0, i));
      i = 4;
      count = 0;
    };
    for (const thing of things.values()) {
      const { enemy } = thing;
      if (!enemy || !mine(thing) || enemy.sinking) continue;
      if (enemy.state === 'dead' && enemy.resting && (thing.rested = (thing.rested ?? 0) + 1) > 6 && thing.rested % 15) continue; // a body that lies still
      if (!enemy.resting) thing.rested = 0;
      const { position } = enemy.object;
      p[i] = thing.id << 16 >> 16;
      p[i + 1] = STATES.indexOf(enemy.state) + 16 * enemy.actions.indexOf(enemy.action);
      p[i + 2] = Math.round(position.x * PLACE);
      p[i + 3] = Math.round(position.z * PLACE);
      p[i + 4] = Math.round(THREE.MathUtils.euclideanModulo(enemy.yaw + Math.PI, Math.PI * 2) * 5000 - 15708);
      p[i + 5] = part(THREE.MathUtils.clamp(enemy.health / enemy.person.health, -1, 1));
      p[i + 6] = part(enemy.painful);
      const n = p[i + 7] = enemy.flesh.places(joints);
      for (let k = 0; k < n; k++) {
        p[i + 8 + k * 3] = mm(joints[k * 3] - p[i + 2] / PLACE);
        p[i + 9 + k * 3] = mm(joints[k * 3 + 1]);
        p[i + 10 + k * 3] = mm(joints[k * 3 + 2] - p[i + 3] / PLACE);
      }
      i += 8 + n * 3;
      count += 1;
      if (count === 4) send();
    }
    send();
  }

  function gotMove(id, p) {
    const other = others.get(id);
    if (!other || p.length < 4) return;
    const now = performance.now();
    // His clock is not the same as yours. The quickest message tells how far they are apart.
    let time = p[1] + p[2] * 32768;
    const lag = now - time;
    other.lag = other.lag === null || Math.abs(lag - other.lag) > 4000 ? lag : Math.min(other.lag + 0.02, lag);
    if (p[0] === 1 && p.length === PLAYER_LONG) other.track.add(time, p);
    if (p[0] !== 2) return;
    let i = 4;
    for (let k = 0; k < p[3] && i + 8 <= p.length; k++) {
      const n = p[i + 7], long = 8 + n * 3;
      if (n < 1 || n > 24 || i + long > p.length) return;
      const thing = things.get(p[i] & 0xffff);
      if (thing && !mine(thing)) {
        if (thing.owner !== id && !others.has(thing.owner)) thing.owner = id;
        if (thing.owner === id) thing.track.add(time, p.slice(i, i + long));
      }
      i += long;
    }
  }

  const sample = {};
  const blend = (i, scale) => (sample.one[i] + (sample.next[i] - sample.one[i]) * sample.mix) / scale;
  const readPlace = (i, bases, target) => { // the place it is measured from moves too
    const x1 = sample.one[bases] / PLACE, z1 = sample.one[bases + 1] / PLACE, x2 = sample.next[bases] / PLACE, z2 = sample.next[bases + 1] / PLACE, m = sample.mix;
    const x = (sample.one[i] / 1000 + x1) * (1 - m) + (sample.next[i] / 1000 + x2) * m, z = (sample.one[i + 2] / 1000 + z1) * (1 - m) + (sample.next[i + 2] / 1000 + z2) * m;
    return target.set(x, blend(i + 1, 1000), z);
  };
  const readTurn = (i, target) => target.set(sample.one[i], sample.one[i + 1], sample.one[i + 2], sample.one[i + 3]).normalize()
    .slerp(q2.set(sample.next[i], sample.next[i + 1], sample.next[i + 2], sample.next[i + 3]).normalize(), sample.mix);
  const good = (q, target) => { if (Number.isFinite(q.x + q.w) && q.lengthSq() > 0.5) target.copy(q); };

  function showPlayer(other, seconds) {
    const time = performance.now() - other.lag - BEHIND * 1000;
    if (other.lag === null || !other.track.at(time, sample)) return;
    for (let i = 0; i < N; i++) readPlace(6 + i * 3, 4, v1).toArray(joints, i * 3);
    other.eyes.fromArray(joints, 3 * 3).y -= 0.08;
    const { avatar } = other;
    if (avatar) {
      const { seen } = avatar;
      if (!seen.fresh) avatar.hide(false);
      seen.joints.set(joints);
      seen.count = N;
      seen.at.fromArray(joints, 0).setY(0);
      const wide = v1.fromArray(joints, 4 * 3).sub(v2.fromArray(joints, 8 * 3)); // from his right shoulder to his left
      seen.yaw = Math.atan2(-wide.z, wide.x);
      good(readTurn(6 + N * 3, q1), seen.head);
      ['l', 'r'].forEach((s, i) => {
        const hand = seen.hands[s], at = HANDS + i * HAND_LONG;
        hand.on = !!(sample.next[3] & (1 << i));
        readPlace(at, 4, hand.at);
        good(readTurn(at + 3, q1), hand.turn);
        hand.curl = THREE.MathUtils.clamp(blend(at + 7, 32000), 0, 1);
        for (let k = 0; k < 5; k++) hand.fingers[k] = THREE.MathUtils.clamp(blend(at + 8 + k, 32000), 0, 1);
      });
      seen.fresh = true;
    }
    // his weapon
    const kind = other.alive ? sample.next[WEAPON] : -1;
    if (kind !== other.kind) {
      other.kind = kind;
      if (other.weapon) { other.weapon.vanish(); leaving.push(other.weapon); }
      other.weapon = KIND_LIST[kind] && !KINDS[KIND_LIST[kind]].worn ? weapons.show(KIND_LIST[kind]) : null;
    }
    avatar?.glove(!!KINDS[KIND_LIST[kind]]?.worn);
    if (other.weapon) {
      if (sample.one[WEAPON] === kind) {
        readPlace(WEAPON + 1, 4, other.weapon.object.position);
        good(readTurn(WEAPON + 4, q1), other.weapon.object.quaternion);
      }
      other.weapon.throttle = THREE.MathUtils.clamp(blend(WEAPON + 8, 32000), 0, 1);
      other.weapon.update(seconds);
    }
    // what he holds
    for (const [i, hold] of other.holds) {
      if (!hold?.link) { other.holds.delete(i); continue; }
      const at = SPOTS + i * 4;
      if (!sample.one[at] || !sample.next[at]) continue;
      readPlace(at + 1, 4, v1);
      const feels = hold.hand?.userData; // how fast his hand goes: Bigfoot can yank something off
      if (feels && (feels.calm -= seconds) < 0) feels.jerk = THREE.MathUtils.lerp(feels.jerk ?? 0, Math.min(v1.distanceTo(hold.at) / Math.max(seconds, 0.004), 12), Math.min(seconds * 14, 1));
      hold.at.copy(v1);
    }
    // his name, and his voice comes from his mouth
    other.label.sprite.visible = other.alive && !!avatar;
    other.label.sprite.position.copy(other.eyes).y += 0.42;
    if (other.voice) {
      const { panner, meter, data } = other.voice;
      panner.positionX.value = other.eyes.x;
      panner.positionY.value = other.eyes.y;
      panner.positionZ.value = other.eyes.z;
      meter.getByteTimeDomainData(data);
      let loud = 0;
      for (const x of data) loud = Math.max(loud, Math.abs(x - 128));
      other.label.glow(loud > 6);
    }
  }

  function showEnemy(thing) {
    const { enemy, track } = thing, other = others.get(thing.owner);
    if (!enemy || !other || other.lag === null) return;
    const time = performance.now() - other.lag - (BEHIND + 0.03) * 1000;
    if (!track.at(time, sample)) return;
    const { seen } = enemy, late = sample.next;
    seen.state = STATES[late[1] & 15] ?? seen.state;
    seen.action = enemy.actions[late[1] >> 4] ?? seen.action;
    seen.at.set(blend(2, PLACE), 0, blend(3, PLACE));
    const yaw = sample.one[4] / 5000, gap = THREE.MathUtils.euclideanModulo(late[4] / 5000 - yaw + Math.PI, Math.PI * 2) - Math.PI;
    seen.yaw = yaw + gap * sample.mix;
    seen.health = blend(5, 32000);
    seen.pain = blend(6, 32000);
    seen.count = Math.min(sample.one[7], late[7]);
    for (let i = 0; i < seen.count; i++) readPlace(8 + i * 3, 2, v1).toArray(seen.joints, i * 3);
    seen.fresh = true;
  }

  // ---------------------------------------------------------------- messages

  function message(id, what) {
    if (what.t === 'gate') map?.gate();
    else if (what.t === 'do') gotDo(id, what);
    else if (what.t === 'spawn') gotSpawn(id, what);
    else if (what.t === 'hold') gotHold(id, what);
    else if (what.t === 'drop') { others.get(id)?.holds.get(what.h)?.letGo(); others.get(id)?.holds.delete(what.h); }
    else if (what.t === 'died') gotDied(id, what);
    else if (what.t === 'limbs' && Array.isArray(what.l) && what.l.length === 8 && what.l.every(isNumber)) {
      const other = others.get(id);
      if (!other) return;
      other.lost = what.l;
      torn.who = typeof what.by === 'string' && (what.by === net.me || others.get(what.by)?.look === GIANT) ? what.by : null; // who tore it off
      torn.hand = what.s === 'l' ? 'l' : 'r';
      other.avatar?.limbs?.read(what.l);
      torn.who = null;
    }
    else if (what.t === 'bang') { try { const from = unpack(what.f), way = unpack(what.w); if (from?.isVector3 && way?.isVector3) bang(from, way.normalize()); } catch { /* it made no sense */ } }
    else if (what.t === 'punch' && alive && isNumber(what.d)) {
      lastHit = { by: null, at: clock };
      let from;
      try { from = unpack(what.f); } catch { return; }
      if (from?.isVector3 && typeof what.z === 'string') what.z === 'block' ? blockedAt(from) : struck(THREE.MathUtils.clamp(what.d, 0, 90), what.z.slice(0, 8), from, isNumber(what.k) ? THREE.MathUtils.clamp(what.k, 0, 7) : 0);
    } else if (what.t === 'carry') { // Bigfoot of somebody else holds you, or throws you
      let at = null, speed = null;
      try { at = what.f ? unpack(what.f) : null; speed = what.v ? unpack(what.v) : null; } catch { return; }
      if (at?.isVector3 && alive && at.distanceTo(head.getWorldPosition(new THREE.Vector3())) < 9) carry(at);
      else if (speed?.isVector3) carry(null, speed);
    } else if (what.t === 'rip') { // and he tears your arm off
      let at = null;
      try { at = unpack(what.f); } catch { return; }
      if (!at?.isVector3 || !alive || at.distanceTo(head.getWorldPosition(new THREE.Vector3())) > 9) return;
      if (what.l === undefined) rip?.(at);
      else if (/^(arm|leg)_[lr]$/.test(what.l) && isNumber(what.c) && others.get(id)?.look === GIANT) { lastHit = { by: id, at: clock }; rip?.(at, what.l, THREE.MathUtils.clamp(what.c, 0.14, 0.86), id, what.s === 'l' ? 'l' : 'r'); } // the player himself is Bigfoot
    } else if (what.t === 'sink' || what.t === 'gone') {
      const thing = things.get(what.e);
      if (!thing || thing.owner !== id) return;
      if (what.t === 'gone' || !thing.enemy) forget(thing);
      else thing.enemy.sink();
    }
  }

  // ---------------------------------------------------------------- voices

  let sound = null;
  function voice(id, stream) {
    const other = others.get(id);
    if (!other) return;
    hush(other);
    try {
      sound ??= new AudioContext();
      sound.resume?.();
      const audio = new Audio(); // without this, some browsers don't let the sound through
      audio.muted = true;
      audio.srcObject = stream;
      audio.play?.().catch(() => {});
      const source = sound.createMediaStreamSource(stream), panner = sound.createPanner(), volume = sound.createGain(), meter = sound.createAnalyser();
      Object.assign(panner, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 3, rolloffFactor: 0.45, maxDistance: 100 }); // you still understand each other from far away
      meter.fftSize = 256;
      volume.gain.value = net.deaf || other.silent ? 0 : LOUD;
      source.connect(meter);
      source.connect(volume).connect(panner).connect(sound.destination);
      other.voice = { audio, source, panner, volume, meter, data: new Uint8Array(256) };
    } catch (error) { console.warn('His voice does not work.', error); }
  }
  function hush(other) {
    if (!other.voice) return;
    other.voice.source.disconnect();
    other.voice.volume.disconnect();
    other.voice.panner.disconnect();
    other.voice.audio.srcObject = null;
    other.voice = null;
  }
  const setVolumes = () => { for (const other of others.values()) if (other.voice) other.voice.volume.gain.value = net.deaf || other.silent ? 0 : LOUD; };
  function listen() {
    if (!sound) return;
    if (sound.state === 'suspended') sound.resume?.();
    const { listener } = sound;
    head.getWorldPosition(v1);
    head.getWorldQuaternion(q1);
    v2.set(0, 0, -1).applyQuaternion(q1);
    if (!listener.positionX) { listener.setPosition(...v1); listener.setOrientation(...v2, ...UP); return; }
    [listener.positionX.value, listener.positionY.value, listener.positionZ.value] = v1.toArray();
    [listener.forwardX.value, listener.forwardY.value, listener.forwardZ.value] = v2.toArray();
    [listener.upX.value, listener.upY.value, listener.upZ.value] = v2.copy(UP).applyQuaternion(q1).toArray();
  }

  // ---------------------------------------------------------------- the page in the menu

  let self = null;
  let typing = null;           // the digits of a code so far, or null
  const DIGITS = [...'0123456789'].map((name) => ({ key: 'digit', name, big: true }));
  const items = () => {
    if (typing !== null) return [...DIGITS, { key: 'erase', name: 'Erase', note: 'the last number' }, { key: 'stop', name: 'Back', note: 'no code' }];
    const micItem = net.hasMic && !net.room ? { key: 'micready', name: 'Microphone is on', note: 'in a room, everybody hears you', on: true } : net.hasMic ? { key: 'mic', name: net.talking ? 'Your voice is on' : 'Your voice is off', note: net.talking ? 'pick: they can\'t hear you' : 'pick: talk to the others', on: net.talking }
      : { key: 'nomic', name: 'Turn on microphone', note: 'so the others can hear you' };
    const nameItem = { key: 'me', name: myName() ? `You: ${myName()}` : 'You: a player with a number', note: account?.name ? 'your Meta name' : account?.ready ? 'log in with Meta on the start page' : 'Meta names are coming', on: !!account?.name };
    if (!net.room) return [
      { key: 'create', name: 'Make a room', note: 'you get a code for your friends' },
      { key: 'type', name: 'Enter a code', note: 'join a friend' },
      { key: 'public', name: 'Public room', note: 'play with anybody' },
      micItem,
      nameItem,
    ];
    return [
      net.room.code ? { key: 'code', name: `Code ${net.room.code}`, note: 'tell it to your friends', on: true } : { key: 'code', name: `Public room ${net.room.open}`, note: 'anybody can come in', on: true },
      micItem,
      ...(others.size ? [{ key: 'deaf', name: net.deaf ? 'All voices are off' : 'All voices are on', note: net.deaf ? 'pick: hear the others' : 'pick: hear nobody', on: !net.deaf }] : []),
      ...here().map((other) => ({ key: 'player', id: other.id, name: nameOf(other), note: other.silent ? 'pick: hear this player again' : 'pick: stop hearing this player', on: !other.silent })),
      nameItem,
      { key: 'leave', name: 'Leave the room', note: 'play alone' },
    ];
  };

  async function enter(how) {
    typing = null;
    const before = net.room;
    leaveOthers();
    await how();
    if (!net.room || net.room === before) return changed();
    arrives = net.players.size > 0; // you get a place next to somebody
    net.talk(true);
    say(`${net.room.code ? `Your code: ${net.room.code}` : `You are in public room ${net.room.open}`}. ${net.hasMic ? 'Everybody here can hear you' : 'Your microphone is off'}`);
    changed();
  }

  /** You are on your own again: the enemies of the others go away, yours stay. */
  function leaveOthers() {
    mapTurn = 0;
    for (const thing of [...things.values()]) if (!mine(thing)) forget(thing);
    told.fill(null);
  }

  function picked(item) {
    if (net.busy) return 'Just a moment…';
    switch (item.key) {
      case 'create': mapTurn = 1; enter(net.create); return 'Connecting…';
      case 'public': enter(net.joinPublic); return 'Connecting…';
      case 'type': typing = ''; changed(); return 'Pick 5 numbers';
      case 'digit': {
        typing += item.name;
        if (typing.length < 5) return `Code: ${typing}${'–'.repeat(5 - typing.length)}`;
        const code = typing;
        typing = null;
        enter(() => net.join(code));
        return `Looking for ${code}…`;
      }
      case 'erase': typing = typing.slice(0, -1); return `Code: ${typing}${'–'.repeat(5 - typing.length)}`;
      case 'stop': typing = null; changed(); return null;
      case 'mic': net.talk(!net.talking); net.hello(); changed(); return net.talking ? 'They can hear you' : 'They can\'t hear you';
      case 'me': return account?.name ? 'That is your real Meta name' : account?.ready ? 'Leave VR, and press: Log in with Meta' : 'Soon you can log in with Meta';
      case 'micready': return 'As soon as you are in a room, the others hear you';
      case 'nomic': askMic().then((yes) => { say(!yes ? 'Not allowed. Leave VR, and press the microphone button' : net.room ? 'They can hear you now' : 'Your microphone is on'); changed(); }); return 'Is your microphone allowed?';
      case 'deaf': net.setDeaf(!net.deaf); setVolumes(); changed(); return net.deaf ? 'You hear nobody' : 'You hear the others';
      case 'player': {
        const other = others.get(item.id);
        if (other) other.silent = !other.silent;
        setVolumes();
        changed();
        return null;
      }
      case 'code': return net.room?.code ? `Your code: ${net.room.code}` : 'You look like ' + (look === GIANT ? '' : 'the ') + LOOKS[look].name;
      case 'leave': net.leave(); leaveOthers(); changed(); return 'You play alone now';
      default: return null;
    }
  }

  /** The weapon of another player, when a boss swings at him. */
  const guardsOf = (other) => {
    if (!other.weapon || other.weapon.leaving) return [];
    const guard = (other.guard ??= { from: new THREE.Vector3(), to: new THREE.Vector3(), strength: 0, blocked: (at) => net.sendTo(other.id, { t: 'punch', d: 0, z: 'block', f: pack(at) }) });
    other.weapon.line(guard.from, guard.to);
    guard.strength = 0.72 * (0.55 + 0.35 * Math.sqrt(other.weapon.mass));
    return [guard];
  };

  const all = [];
  return {
    net, others, things, items, picked, register,
    get typing() { return typing; },
    get inRoom() { return !!net.room; },
    get alive() { return alive; },
    get look() { return LOOKS[look]; },
    get wear() { return wear; },
    /** You are called something else now. */
    renamed() { if (net.room) net.hello(); changed(); },
    /** You are somebody else now. */
    /** You chose another map: the others come along. */
    mapChosen() { mapTurn += 1; if (net.room) net.hello(); },
    gate() { if (net.room) net.send({ t: 'gate' }); },
    become(person, what) { look = person; wear = what; chosen = true; if (net.room) net.hello(); },
    /** You lost an arm or a leg, or it grows. */
    limbs(by = null, s = 'r') { if (net.room && others.size) net.send({ t: 'limbs', l: me.limbs.write(), ...(by ? { by, s } : null) }); },
    /** You fired a gun. */
    fired(from, way) { if (net.room && others.size) net.send({ t: 'bang', f: pack(from), w: pack(way) }); },
    setMic(stream) { net.setMic(stream); if (net.room) net.hello(); changed(); },
    /** Everybody an enemy can go after: you and the other players. */
    targets(headAt, hit, guards, carry = null, moves = null, more = {}) {
      all.length = 0;
      if (!health.knockedOut && alive) all.push(self ??= { at: headAt, zone: me.zone, hit, guards, carry, moves, alive: () => !health.knockedOut, ...more });
      for (const other of others.values()) {
        if (!other.alive || !other.avatar?.seen.fresh) continue;
        other.target ??= { at: other.eyes, zone: (name, target) => other.avatar?.zone(name, target) ?? null, hit: (damage, zone, from, throws = 0) => net.sendTo(other.id, { t: 'punch', d: short(damage), z: zone, f: pack(from), k: short(throws) }), guards: () => guardsOf(other) };
        other.target.alive ??= () => other.alive && others.has(other.id);
        other.target.carry ??= (at, speed) => { // he is picked up: his own headset moves him
          if (at && clock - (other.carriedAt ?? -9) < 0.07) return;
          other.carriedAt = clock;
          net.sendTo(other.id, at ? { t: 'carry', f: pack(at) } : { t: 'carry', v: pack(speed) });
        };
        other.target.big ??= () => other.look === GIANT;
        other.target.rip ??= (at) => net.sendTo(other.id, { t: 'rip', f: pack(at) });
        other.target.tear ??= (at, limb, cut, s) => net.sendTo(other.id, { t: 'rip', f: pack(at), l: limb, c: short(cut), s });
        other.target.arms ??= () => (other.lost ? [0, 1].filter((i) => !other.lost[i * 2]).length : 2);
        all.push(other.target);
      }
      return all;
    },
    /** The most enemies there can be at once: every player costs about as much as an enemy. */
    room: (most) => Math.max(2, Math.min(most, 7 - others.size)),
    /** You woke up after a knock-out. Returns whether you got a new place. */
    wokeUp() {
      if (alive) return false;
      wakeUp();
      return true;
    },
    /** One of your enemies begins to sink into the floor, or is gone. */
    sinks(enemy) { const thing = thingOf(enemy); if (thing && mine(thing) && others.size) net.send({ t: 'sink', e: thing.id }); },
    goes(enemy) {
      const thing = thingOf(enemy);
      if (!thing) return;
      if (mine(thing) && others.size) net.send({ t: 'gone', e: thing.id });
      forget(thing, false);
    },
    leave() { typing = null; if (net.room) net.leave(); leaveOthers(); },
    /** Before everything moves: where the others and their enemies are now. */
    update(seconds) {
      clock += seconds;
      for (const weapon of [...leaving]) { weapon.update(seconds); if (weapon.finished) leaving.splice(leaving.indexOf(weapon), 1); }
      if (!net.room) return;
      proof('crown', net.me); // so it is ready when somebody comes in
      account?.badge(net.me);
      if (health.knockedOut && !out && alive && others.size) die();
      out = health.knockedOut;
      for (const other of others.values()) showPlayer(other, seconds);
      for (const thing of things.values()) if (!mine(thing)) showEnemy(thing);
      if (arrives && place(COMES_AT)) arrives = false;
      listen();
    },
    /** After everything moved: tells the others. */
    send(seconds) {
      if (!net.room || !others.size) { for (const thing of things.values()) thing.out.length = 0; return; }
      for (const enemy of crowd.people) if (!enemy.puppet && !thingOf(enemy)) register(enemy);
      flush();
      tellHolds();
      if ((movesIn -= seconds) <= 0) { movesIn = Math.max(movesIn + 1 / MOVES_PER_SECOND, 0); if (me.ready) sendMe(); }
      if ((enemiesIn -= seconds) <= 0) { enemiesIn = Math.max(enemiesIn + 1 / ENEMIES_PER_SECOND, 0); sendEnemies(); }
    },
    /** A new enemy of yours: the others get to see him. */
    came(enemy) {
      const thing = register(enemy);
      for (const id of others.keys()) introduce(thing, id);
    },
  };
}

/** A name that floats above somebody's head. It lights up when he talks. */
function makeLabel() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 112;
  const pen = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false, fog: false }));
  sprite.scale.set(0.46, 0.1, 1);
  sprite.visible = false;
  let name = '', mic = false, lit = false;
  const paint = () => {
    pen.clearRect(0, 0, 512, 112);
    pen.fillStyle = lit ? '#c4e06aee' : '#11181acc';
    pen.beginPath();
    pen.roundRect(6, 10, 500, 92, 46);
    pen.fill();
    pen.fillStyle = lit ? '#11181a' : '#eef2e6';
    pen.textAlign = 'center';
    let size = 54;
    do pen.font = `700 ${size}px system-ui, Roboto, sans-serif`; while (pen.measureText(name).width > (mic ? 360 : 440) && --size > 20);
    pen.fillText(name, mic ? 282 : 256, 74);
    if (mic) { // a small microphone
      pen.beginPath();
      pen.roundRect(56, 28, 22, 36, 11);
      pen.fill();
      pen.lineWidth = 6;
      pen.strokeStyle = pen.fillStyle;
      pen.beginPath();
      pen.arc(67, 52, 20, 0, Math.PI);
      pen.moveTo(67, 72);
      pen.lineTo(67, 86);
      pen.stroke();
    }
    texture.needsUpdate = true;
  };
  return {
    sprite,
    draw(text, talks) { name = text; mic = talks; paint(); },
    glow(yes) { if (yes !== lit) { lit = yes; paint(); } },
    dispose() { texture.dispose(); sprite.material.dispose(); },
  };
}
