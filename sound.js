import * as THREE from 'three';

// Everything you hear. All the short sounds are in one file (sounds/fight.ogg), and sounds/fight.json says where each one is.
// Sounds come from the place where they happen. The chainsaw is made by the game itself.
const MOST_AT_ONCE = 18;
const FARTHEST = 45;          // further away than this you don't hear it (metres)
const APART = 0.035;          // the same kind of sound can't start twice within this time (seconds)

export function makeSound(head) {
  let context = null, picture = null, out = null;
  let places = {};            // for each kind of sound: [[start, length], …]
  let playing = 0;
  const lastOne = {}, lastTime = {};
  const at = new THREE.Vector3(), ahead = new THREE.Vector3(), turn = new THREE.Quaternion();
  const file = Promise.all([
    fetch('./sounds/fight.ogg?v=26').then((answer) => answer.arrayBuffer()),
    fetch('./sounds/fight.json?v=26').then((answer) => answer.json()),
  ]).catch((error) => { console.warn('No sound.', error); return null; });

  let birds = null, birdsWant = 1;
  const packs = {};
  const air = fetch('./sounds/air.ogg?v=26').then((answer) => answer.arrayBuffer()).catch(() => null);
  /** Birds and a bit of wind, all around you, for as long as you play. */
  async function startAir() {
    const got = await air;
    if (!got) return;
    const loop = context.createBufferSource(), volume = context.createGain();
    loop.buffer = await context.decodeAudioData(got);
    loop.loop = true;
    volume.gain.setValueAtTime(0, context.currentTime);
    volume.gain.linearRampToValueAtTime(0.5 * birdsWant, context.currentTime + 4);
    birds = volume;
    loop.connect(volume).connect(context.destination);
    loop.start();
  }

  const sound = {
    get ready() { return !!picture; },
    get context() { return context; },
    /** How many sounds were started, and the last few of them. */
    count: 0, recent: [],
    /** A browser only lets a page make sound after you clicked something. */
    async start() {
      if (context) return void context.resume?.();
      try {
        context = new AudioContext();
        out = context.createDynamicsCompressor(); // so a lot of noise at once doesn't crackle
        out.connect(context.destination);
        const got = await file;
        if (got) { picture = await context.decodeAudioData(got[0]); [, places] = got; }
        startAir().catch((error) => console.warn('No birds.', error));
      } catch (error) { console.warn('No sound.', error); }
    },
    /** Plays one of the sounds of a kind at a place in the room. `loud` is 0 to 1, and `pitch` 1 is how it was recorded. */
    play(kind, where, loud = 1, pitch = 1) {
      const list = places[kind];
      if (!list || loud < 0.03) return;
      const now = context.currentTime;
      if (kind === 'step' && playing > 9) return;            // more important things are going on
      if (playing >= MOST_AT_ONCE || now - (lastTime[kind] ?? -1) < APART) return;
      if (where && at.setFromMatrixPosition(head.matrixWorld).distanceTo(where) > FARTHEST) return;
      let i = Math.floor(Math.random() * list.length);
      if (i === lastOne[kind]) i = (i + 1) % list.length;  // never the same one twice in a row
      lastOne[kind] = i;
      lastTime[kind] = now;
      const source = context.createBufferSource(), volume = context.createGain();
      source.buffer = list.picture ?? picture;
      source.playbackRate.value = pitch * (0.93 + Math.random() * 0.14);
      volume.gain.value = Math.min(loud, 1.4) * 1.5;
      source.connect(volume);
      if (where) {
        const from = context.createPanner();
        Object.assign(from, { panningModel: 'equalpower', distanceModel: 'inverse', refDistance: 1.6, rolloffFactor: 0.9 });
        from.positionX.value = where.x; from.positionY.value = where.y; from.positionZ.value = where.z;
        volume.connect(from).connect(out);
      } else volume.connect(out);
      const [start, long] = list[i];
      source.start(now, start, long);
      playing += 1;
      source.onended = () => { playing -= 1; volume.disconnect(); };
      sound.count += 1;
      sound.recent.push(kind);
      if (sound.recent.length > 40) sound.recent.shift();
    },
    /** More sounds, for a map. */
    load(name) {
      return (packs[name] ??= Promise.all([fetch(`./sounds/${name}.ogg?v=26`).then((answer) => answer.arrayBuffer()), fetch(`./sounds/${name}.json?v=26`).then((answer) => answer.json())]).then(async ([data, kinds]) => {
        while (!context) await new Promise((done) => setTimeout(done, 200));
        const made = await context.decodeAudioData(data);
        for (const [kind, list] of Object.entries(kinds)) { places[kind] = list; list.picture = made; }
      }).catch((error) => console.warn('No sound for this map.', error)));
    },
    /** Something that goes on and on. */
    loop(kind) {
      let source = null, gain = null, stopped = false, wants = 0;
      const begin = () => {
        if (stopped || source) return;
        if (!context || !places[kind]) return void setTimeout(begin, 400);
        const [[start, long]] = places[kind];
        source = context.createBufferSource(); gain = context.createGain();
        source.buffer = places[kind].picture ?? picture;
        source.loop = true; source.loopStart = start; source.loopEnd = start + long;
        gain.gain.value = 0;
        source.connect(gain).connect(out);
        source.start(0, start);
      };
      begin();
      return {
        volume(much) { wants = much; gain?.gain.setTargetAtTime(wants, context.currentTime, 0.35); },
        stop() { stopped = true; try { source?.stop(); gain?.disconnect(); } catch { /* it never started */ } },
      };
    },
    /** How loud the birds and the wind are. */
    birds(much) { birdsWant = much; birds?.gain.setTargetAtTime(0.5 * much, context.currentTime, 0.8); },
    /** An engine: `set(throttle, where)` makes it run, from 0 (off) to 1. */
    engine() {
      let parts = null;
      return {
        set(throttle, where, bites = 0) {
          if (!context || (!parts && throttle < 0.04)) return;
          if (!parts) {
            const low = context.createOscillator(), high = context.createOscillator(), shape = context.createWaveShaper(), dull = context.createBiquadFilter(), volume = context.createGain(), from = context.createPanner();
            low.type = high.type = 'sawtooth';
            shape.curve = Float32Array.from({ length: 256 }, (_, i) => Math.tanh((i / 128 - 1) * 4));
            dull.type = 'lowpass';
            Object.assign(from, { distanceModel: 'inverse', refDistance: 1.4 });
            low.connect(shape); high.connect(shape);
            shape.connect(dull).connect(volume).connect(from).connect(out);
            volume.gain.value = 0;
            low.start(); high.start();
            parts = { low, high, dull, volume, from };
          }
          const { low, high, dull, volume, from } = parts, now = context.currentTime, wobble = 1 + (Math.random() - 0.5) * 0.09;
          const turns = (42 + 74 * throttle - 22 * bites) * wobble; // it gets slower and lower when it cuts
          low.frequency.setTargetAtTime(turns, now, 0.03);
          high.frequency.setTargetAtTime(turns * 2.02, now, 0.03);
          dull.frequency.setTargetAtTime(500 + 2300 * throttle, now, 0.05);
          volume.gain.setTargetAtTime(throttle < 0.04 ? 0 : 0.05 + 0.10 * throttle, now, 0.05);
          from.positionX.value = where.x; from.positionY.value = where.y; from.positionZ.value = where.z;
        },
        stop() {
          if (!parts) return;
          parts.low.stop(); parts.high.stop();
          parts.volume.disconnect();
          parts = null;
        },
      };
    },
    /** Every picture: where your ears are. */
    update() {
      if (!context) return;
      const { listener } = context;
      at.setFromMatrixPosition(head.matrixWorld);
      ahead.set(0, 0, -1).applyQuaternion(turn.setFromRotationMatrix(head.matrixWorld));
      if (!listener.positionX) { listener.setPosition(at.x, at.y, at.z); listener.setOrientation(ahead.x, ahead.y, ahead.z, 0, 1, 0); return; }
      listener.positionX.value = at.x; listener.positionY.value = at.y; listener.positionZ.value = at.z;
      listener.forwardX.value = ahead.x; listener.forwardY.value = ahead.y; listener.forwardZ.value = ahead.z;
      ahead.set(0, 1, 0).applyQuaternion(turn);
      listener.upX.value = ahead.x; listener.upY.value = ahead.y; listener.upZ.value = ahead.z;
    },
  };
  return sound;
}
