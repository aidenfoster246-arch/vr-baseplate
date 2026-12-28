// Finds other players and talks to them. Two headsets find each other through the free PeerJS server, with a code or in a public
// room. After that everything goes straight from headset to headset: where you are, what you do, and your voice.
const MOST_PLAYERS = 6;        // in one room
const PUBLIC_ROOMS = 6;
const HELLO_EVERY = 2.5;       // seconds between two signs of life
const GONE_AFTER = 9;          // seconds without any sign of life: he is gone
const NAME = 'vrbaseplate-8';  // other games on the same server don't get in our way

// Only for trying things out on your own computer: ?server=localhost:9000
const asked = new URLSearchParams(location.search).get('server');
const SERVER = asked && /^localhost:\d+$/.test(asked) ? { host: 'localhost', port: +asked.split(':')[1], path: '/', secure: false } : {};

let library = null;
const getLibrary = () => (library ??= new Promise((resolve, reject) => {
  const script = document.createElement('script');
  script.src = './lib/peerjs.min.js';
  script.onload = () => resolve(window.Peer);
  script.onerror = () => { library = null; reject(new Error('The connection could not be loaded')); };
  document.head.append(script);
}));

/**
 * `on` has what should happen: `joined(id)`, `left(id)`, `message(id, what)` for things that must arrive, `move(id, numbers)` for
 * things that are sent many times a second, `voice(id, stream)`, `state(text)` for the menu, and `hello()` gives what others
 * should know about you.
 */
export function makeNet(on) {
  let peer = null;             // you, on the server
  let door = null;             // the door of the room: newcomers knock there. One of the players keeps it open
  let room = null;             // { id, code } or { id, open: number of the public room }
  let mic = null;              // your microphone
  let talking = false;
  let deaf = false;
  const players = new Map();   // id: { id, talk, move, call, heard, info }
  const invited = new Map();   // who came in a moment ago
  let doorTry = 0, busy = false;

  const isOpen = (one) => one?.talk?.open;
  const list = () => [...players.values()].filter(isOpen);

  async function start() {
    if (peer && !peer.destroyed) return peer;
    const Peer = await getLibrary();
    return new Promise((resolve, reject) => {
      const mine = new Peer(undefined, { ...SERVER, debug: 0 });
      const slow = setTimeout(() => reject(new Error('No connection')), 12000);
      mine.on('open', () => { clearTimeout(slow); peer = mine; resolve(mine); });
      mine.on('error', (error) => {
        clearTimeout(slow);
        if (!peer) { mine.destroy(); reject(error); }
      });
      mine.on('connection', welcome);
      mine.on('call', (call) => {
        const one = players.get(call.peer);
        if (!one) return call.close();
        call.answer(mic ?? undefined);
        hear(one, call);
      });
      mine.on('disconnected', () => setTimeout(() => { if (peer === mine && !mine.destroyed) mine.reconnect(); }, 2000));
    });
  }

  /** Somebody connects to you, because he is in the same room. */
  function welcome(link) {
    if (!room || link.metadata?.room !== room.id || (!players.has(link.peer) && players.size >= MOST_PLAYERS)) return void link.close();
    hold(link);
  }

  function hold(link) {
    const one = players.get(link.peer) ?? { id: link.peer, heard: performance.now(), info: null, here: false };
    players.set(link.peer, one);
    one[link.label === 'move' ? 'move' : 'talk'] = link;
    link.on('open', () => {
      one.heard = performance.now();
      if (link.label === 'move') return;
      sendTo(one.id, hello());
    });
    link.on('data', (data) => {
      one.heard = performance.now();
      if (link.label === 'move') {
        if (one.here && data instanceof ArrayBuffer && data.byteLength < 4000 && data.byteLength % 2 === 0) on.move(one.id, new Int16Array(data));
        return;
      }
      if (!data || typeof data !== 'object') return;
      if (data.t === 'hello') return void gotHello(one, data);
      if (one.here) on.message(one.id, data);
    });
    link.on('close', () => { if (link.label !== 'move') lose(one.id); });
    link.on('error', () => {});
  }

  const hello = () => ({ t: 'hello', ...on.hello(), all: list().map((one) => one.id), door: !!door?.open });

  function gotHello(one, data) {
    one.info = data;
    one.keepsDoor = !!data.door;
    if (!one.here) {
      one.here = true;
      invited.delete(one.id);
      on.joined(one.id, data);
      // the one with the lowest name calls, so there is only one call between two players
      if (peer.id < one.id) callUp(one);
    } else on.info?.(one.id, data);
    // somebody he knows, but you don't
    for (const id of Array.isArray(data.all) ? data.all.slice(0, MOST_PLAYERS) : []) if (typeof id === 'string' && id !== peer.id && !players.has(id) && peer.id > id) connect(id);
  }

  function connect(id) {
    if (id === peer.id || players.has(id) || players.size >= MOST_PLAYERS) return;
    const metadata = { room: room.id };
    hold(peer.connect(id, { reliable: true, label: 'talk', serialization: 'json', metadata }));
    hold(peer.connect(id, { reliable: false, label: 'move', serialization: 'raw', metadata }));
  }

  function lose(id) {
    const one = players.get(id);
    if (!one) return;
    players.delete(id);
    for (const link of [one.talk, one.move, one.call]) { try { link?.close(); } catch { /* it was closed already */ } }
    if (one.here) on.left(id);
    say();
  }

  // ---------------------------------------------------------------- voices

  function callUp(one) {
    const stream = mic ?? silence();
    if (!stream) return;
    const call = peer.call(one.id, stream);
    if (call) hear(one, call);
  }
  /** Your microphone is on now: everybody gets a new call, with your voice in it. */
  function callAll() { for (const one of list()) if (one.here) { try { one.call?.close(); } catch { /* it was closed already */ } callUp(one); } }
  /** A call that broke off is made again. */
  function mendCalls() {
    for (const one of list()) {
      if (!one.here || peer.id > one.id) continue;
      if (!one.call || /failed|closed/.test(one.call.peerConnection?.iceConnectionState ?? '')) callUp(one);
    }
  }
  function hear(one, call) {
    one.call = call;
    call.on('stream', (stream) => { if (players.get(one.id) === one) on.voice(one.id, stream); });
    call.on('error', () => {});
  }
  let quiet = null;
  /** Without a microphone you can still hear the others: then you send silence. */
  function silence() {
    if (quiet) return quiet;
    try {
      const context = new AudioContext();
      quiet = context.createMediaStreamDestination().stream;
    } catch { return null; }
    return quiet;
  }

  // ---------------------------------------------------------------- the door of the room

  /** Opens the door. Resolves to false when somebody else already keeps it open. */
  async function openDoor(id) {
    const Peer = await getLibrary();
    return new Promise((resolve, reject) => {
      const mine = new Peer(id, { ...SERVER, debug: 0 });
      const slow = setTimeout(() => { mine.destroy(); reject(new Error('No connection')); }, 12000);
      mine.on('open', () => { clearTimeout(slow); door = mine; resolve(true); });
      mine.on('error', (error) => {
        clearTimeout(slow);
        if (door === mine) return;
        mine.destroy();
        if (error.type === 'unavailable-id') resolve(false);
        else reject(error);
      });
      mine.on('disconnected', () => setTimeout(() => { if (door === mine && !mine.destroyed) mine.reconnect(); }, 2000));
      mine.on('connection', (link) => {
        link.on('open', () => { // he hears who is inside
          for (const [who, when] of invited) if (performance.now() - when > 15000 || players.has(who)) invited.delete(who);
          const inside = [peer.id, ...players.keys(), ...invited.keys()].filter((who) => who !== link.metadata?.me);
          const full = inside.length >= MOST_PLAYERS;
          if (!full && typeof link.metadata?.me === 'string') invited.set(link.metadata.me, performance.now());
          link.send({ full, inside });
          setTimeout(() => link.close(), 3000);
        });
      });
    });
  }

  /** Knocks on the door of a room. Resolves to who is inside, or null when there is no such room. */
  function knock(id) {
    return new Promise((resolve, reject) => {
      const link = peer.connect(id, { reliable: true, serialization: 'json', metadata: { me: peer.id } });
      const wrong = (error) => { if (error.type === 'peer-unavailable') done(null); };
      const slow = setTimeout(() => done(null, new Error('Nobody answers')), 11000);
      const done = (answer, error) => { clearTimeout(slow); peer?.off('error', wrong); setTimeout(() => link.close(), 200); if (error) reject(error); else resolve(answer); };
      peer.on('error', wrong);
      link.on('data', (data) => done(data && Array.isArray(data.inside) ? data : null));
    });
  }

  function enter(id, extra, inside) {
    room = { id, ...extra };
    for (const who of inside) if (typeof who === 'string') connect(who);
    say();
  }

  // ---------------------------------------------------------------- sending

  function sendTo(id, what) { const one = players.get(id); if (isOpen(one)) one.talk.send(what); }
  function send(what) { for (const one of list()) if (one.here) one.talk.send(what); }
  /** Sends numbers to everybody, without caring whether they arrive. */
  function move(numbers) {
    for (const one of players.values()) {
      const channel = one.move?.dataChannel;
      if (one.here && one.move?.open && channel?.readyState === 'open' && channel.bufferedAmount < 60000) channel.send(numbers.buffer.slice(numbers.byteOffset, numbers.byteOffset + numbers.byteLength));
    }
  }

  const say = (text = null) => on.state(text);

  async function tryTo(what) {
    if (busy) return;
    busy = true;
    try {
      leave(true);
      say('Connecting…');
      await start();
      await what();
    } catch (error) {
      room = null;
      say(error?.type === 'network' || /connection|answers/i.test(error?.message ?? '') ? 'No connection. Try again' : 'That did not work. Try again');
    } finally { busy = false; }
  }

  /** Out of the room. */
  function leave(silent = false) {
    for (const id of [...players.keys()]) lose(id);
    door?.destroy();
    door = null;
    room = null;
    invited.clear();
    if (!silent) say('You left the room');
  }
  /** A sign of life for the others, and a look whether everybody is still there. It also runs while the headset shows its own menu. */
  async function beat() {
    if (!room || !peer || busy) return;
    const now = performance.now(), { id } = room;
    for (const one of [...players.values()]) if (now - one.heard > GONE_AFTER * 1000) lose(one.id);
    send(hello());
    mendCalls();
    // The door has to stay open: when nobody keeps it any more, the player with the lowest name does.
    const inside = list(), first = [peer.id, ...inside.map((one) => one.id)].sort()[0];
    if (door || first !== peer.id || inside.some((one) => one.keepsDoor) || now - doorTry < 5000) return;
    doorTry = now;
    const opened = await openDoor(id).catch(() => null);
    if (room?.id !== id) { if (opened) { door?.destroy(); door = null; } return; }
    if (opened === false && !inside.length) { // you were away for a moment, and the others are still in there
      const answer = await knock(id).catch(() => null);
      if (room?.id === id && answer && !answer.full) for (const who of answer.inside) if (typeof who === 'string') connect(who);
    }
  }
  setInterval(beat, HELLO_EVERY * 1000);
  addEventListener('pagehide', () => { door?.destroy(); peer?.destroy(); });

  return {
    players,
    get me() { return peer?.id ?? null; },
    get room() { return room; },
    get busy() { return busy; },
    get talking() { return talking && !!mic; },
    get hasMic() { return !!mic; },
    get deaf() { return deaf; },
    get count() { return 1 + list().filter((one) => one.here).length; },
    /** Makes a room with a code of five digits. */
    create: () => tryTo(async () => {
      for (let i = 0; i < 6; i++) {
        const code = String(10000 + Math.floor(Math.random() * 90000));
        if (await openDoor(`${NAME}-${code}`)) return enter(`${NAME}-${code}`, { code }, []);
      }
      throw new Error('No connection');
    }),
    join: (code) => tryTo(async () => {
      const id = `${NAME}-${code}`;
      const answer = await knock(id);
      if (!answer) { room = null; return say(`There is no room ${code}`); }
      if (answer.full) return say('That room is full');
      enter(id, { code }, answer.inside);
    }),
    /** The first public room with some space, or a new one. */
    joinPublic: () => tryTo(async () => {
      for (let n = 1; n <= PUBLIC_ROOMS; n++) {
        const id = `${NAME}-public-${n}`;
        for (let i = 0; i < 2; i++) {
          const answer = await knock(id).catch(() => null);
          if (answer?.full) break;
          if (answer) return enter(id, { open: n }, answer.inside);
          if (await openDoor(id)) return enter(id, { open: n }, []);
        }
      }
      say('All public rooms are full');
    }),
    leave, send, sendTo, move, hello: () => send(hello()),
    /** Your microphone. When you are in a room already, the others hear you from now on. */
    setMic(stream) { mic = stream; this.talk(!!room); if (room) callAll(); },
    talk(yes) {
      talking = yes;
      for (const track of mic?.getAudioTracks() ?? []) track.enabled = yes;
    },
    setDeaf(yes) { deaf = yes; },
  };
}
