import * as THREE from 'three';

// Sparks when metal hits metal, and dust when something heavy hits the ground. Everything is in metres and seconds.
const SPARKS = 110;
const PUFFS = 26;
const FEATHERS = 60;

const hidden = new THREE.Matrix4().makeScale(0, 0, 0), tint = new THREE.Color(), pose = new THREE.Matrix4(), way = new THREE.Quaternion(), one_ = new THREE.Vector3(1, 1, 1);

export function makeSparks(scene) {
  const list = Array.from({ length: SPARKS }, () => ({ at: new THREE.Vector3(), speed: new THREE.Vector3(), life: 0, long: 1 }));
  // every spark is one thin triangle: wide and nearly white in front, thin and red at the back
  const places = new Float32Array(SPARKS * 9), colors = new Float32Array(SPARKS * 9);
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.BufferAttribute(places, 3).setUsage(THREE.DynamicDrawUsage));
  shape.setAttribute('color', new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage));
  const streaks = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false, fog: false }));
  streaks.frustumCulled = false;
  streaks.visible = false;
  scene.add(streaks);
  let next = 0, alive = 0;

  // a soft cloud
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const pen = canvas.getContext('2d');
  for (let i = 0; i < 26; i++) {
    const x = 32 + (Math.random() - 0.5) * 30, y = 32 + (Math.random() - 0.5) * 30, r = 7 + Math.random() * 13;
    const fade = pen.createRadialGradient(x, y, 0, x, y, r);
    fade.addColorStop(0, 'rgba(255,255,255,0.20)');
    fade.addColorStop(1, 'rgba(255,255,255,0)');
    pen.fillStyle = fade;
    pen.fillRect(0, 0, 64, 64);
  }
  const cloud = new THREE.CanvasTexture(canvas);
  const puffs = Array.from({ length: PUFFS }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloud, color: '#a39a8c', transparent: true, depthWrite: false, opacity: 0 }));
    sprite.visible = false;
    scene.add(sprite);
    return { sprite, speed: new THREE.Vector3(), age: 9, life: 1, size: 1 };
  });
  let nextPuff = 0;

  // the flash where the metal hits
  const glow = document.createElement('canvas');
  glow.width = glow.height = 64;
  const light = glow.getContext('2d'), rays = light.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [far, color] of [[0, 'rgba(255,255,240,1)'], [0.18, 'rgba(255,236,170,0.95)'], [0.45, 'rgba(255,170,60,0.35)'], [1, 'rgba(255,120,20,0)']]) rays.addColorStop(far, color);
  light.fillStyle = rays;
  light.fillRect(0, 0, 64, 64);
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(glow), transparent: true, depthWrite: false, toneMapped: false, fog: false }));
  flash.visible = false;
  scene.add(flash);
  // feathers that float down
  const plume = new THREE.PlaneGeometry(0.018, 0.055, 1, 4);
  { const { position } = plume.attributes; for (let i = 0; i < position.count; i++) { const t = position.getY(i) / 0.055 + 0.5; position.setXYZ(i, position.getX(i) * (0.35 + 0.65 * Math.sin(Math.PI * (0.12 + 0.8 * t))), position.getY(i), 0.010 * t * t); } }
  const feathers = new THREE.InstancedMesh(plume, new THREE.MeshStandardMaterial({ color: '#b5622c', roughness: 0.8, side: THREE.DoubleSide }), FEATHERS);
  feathers.frustumCulled = false;
  feathers.visible = false;
  scene.add(feathers);
  const plumes = Array.from({ length: FEATHERS }, (_, i) => { feathers.setMatrixAt(i, hidden); feathers.setColorAt(i, tint.setHSL(0.045 + 0.03 * Math.random(), 0.55, 0.25 + 0.5 * Math.random() ** 2)); return { at: new THREE.Vector3(), speed: new THREE.Vector3(), age: 99, sway: Math.random() * 6, turn: new THREE.Euler(), rests: false }; });
  let nextPlume = 0, floating = 0;
  let flashes = 0, flashSize = 0;
  const random = (a, b) => a + Math.random() * (b - a);

  return {
    /** Metal hits metal at a place. `along` is the way most of them fly, and `hard` 0 to 1. */
    burst(at, along, hard) {
      for (let i = 0; i < 8 + 26 * hard; i++) {
        const one = list[next++ % SPARKS];
        one.at.copy(at);
        one.speed.copy(along).multiplyScalar(random(0.2, 1)).add(places_.set(random(-1, 1), random(-0.4, 1), random(-1, 1)).multiplyScalar(1.6 + 2.4 * hard));
        one.life = one.long = random(0.10, 0.34) * (0.7 + 0.6 * hard);
      }
      alive = 1;
      flash.position.copy(at);
      flash.visible = true;
      flashes = 1;
      flashSize = 0.10 + 0.24 * hard;
    },
    /** A gun goes off: a flash, a few sparks and a bit of smoke. */
    muzzle(at, along) {
      for (let i = 0; i < 7; i++) {
        const one = list[next++ % SPARKS];
        one.at.copy(at);
        one.speed.copy(along).multiplyScalar(random(5, 13)).add(places_.set(random(-1, 1), random(-1, 1), random(-1, 1)).multiplyScalar(1.4));
        one.life = one.long = random(0.03, 0.09);
      }
      alive = 1;
      flash.position.copy(at).addScaledVector(along, 0.05);
      flash.material.rotation = Math.random() * 6;
      flash.visible = true;
      flashes = 0.8;
      flashSize = 0.26;
      for (let i = 0; i < 2; i++) {
        const one = puffs[nextPuff++ % PUFFS];
        one.sprite.position.copy(at).addScaledVector(along, 0.03 + 0.05 * i);
        one.speed.copy(along).multiplyScalar(random(0.4, 1.0)).add(places_.set(random(-0.1, 0.1), random(0.1, 0.3), random(-0.1, 0.1)));
        one.age = 0;
        one.life = random(0.5, 0.9);
        one.size = 0.13;
        one.sprite.material.rotation = Math.random() * 6;
        one.sprite.visible = true;
      }
    },
    /** Feathers fly off a chicken. */
    feathers(at, many) {
      for (let i = 0; i < many; i++) {
        const one = plumes[nextPlume++ % FEATHERS];
        one.at.copy(at).add(places_.set(random(-0.06, 0.06), random(-0.03, 0.08), random(-0.06, 0.06)));
        one.speed.set(random(-1.3, 1.3), random(0.3, 2.0), random(-1.3, 1.3));
        one.turn.set(random(0, 6), random(0, 6), random(0, 6));
        one.age = 0;
        one.rests = false;
      }
      feathers.visible = true;
      floating = 1;
    },
    /** Dust that rolls away over the ground. */
    dust(x, z, big = 1) {
      const many = Math.round(5 + 7 * big), start = Math.random() * 6.28;
      for (let i = 0; i < many; i++) {
        const one = puffs[nextPuff++ % PUFFS], angle = start + i / many * 6.28 + random(-0.2, 0.2);
        one.sprite.position.set(x + Math.cos(angle) * 0.15 * big, 0.08, z + Math.sin(angle) * 0.15 * big);
        one.speed.set(Math.cos(angle), random(0.15, 0.4), Math.sin(angle)).multiplyScalar(random(0.8, 1.7) * big);
        one.age = 0;
        one.life = random(0.7, 1.3);
        one.size = random(0.4, 0.8) * big;
        one.sprite.material.rotation = Math.random() * 6;
        one.sprite.visible = true;
      }
    },
    /** Shows everything once below the ground, so it is ready. */
    warmUp() { this.burst(places_.set(0, -3, 0).clone(), wide.set(0, 0, 0).clone(), 0.1); this.dust(0, -3, 0.1); this.feathers(places_.set(0, -3, 0).clone(), 1); },
    /** `eyes` is where you look from. */
    update(seconds, eyes) {
      if (flash.visible) {
        flash.scale.setScalar(flashSize * (0.6 + 0.4 * flashes));
        flash.material.opacity = flashes;
        flashes -= seconds / 0.09;
        if (flashes <= 0) flash.visible = false;
      }
      if (alive) {
        alive = 0;
        list.forEach((one, i) => {
          const k = i * 9;
          one.life -= seconds;
          if (one.life <= 0) { places.fill(0, k, k + 9); return; }
          alive += 1;
          one.speed.y -= 7 * seconds;
          one.speed.multiplyScalar(Math.exp(-seconds * 2.4));
          one.at.addScaledVector(one.speed, seconds);
          if (one.at.y < 0.01) { one.at.y = 0.01; one.speed.y *= -0.45; }
          const hot = Math.min(one.life / one.long, 1);
          wide.crossVectors(one.speed, places_.subVectors(eyes, one.at)).setLength((0.0016 + 0.0010 * places_.length()) * (0.35 + 0.65 * hot));
          places_.addVectors(one.at, wide).toArray(places, k);
          places_.subVectors(one.at, wide).toArray(places, k + 3);
          places_.copy(one.at).addScaledVector(one.speed, -0.026).toArray(places, k + 6);
          const front = [1, 0.35 + 0.55 * hot, 0.05 + 0.55 * hot * hot];
          colors.set([...front, ...front, 0.95, 0.22 + 0.2 * hot, 0.02], k);
        });
        shape.attributes.position.needsUpdate = shape.attributes.color.needsUpdate = true;
        streaks.visible = alive > 0;
      }
      if (floating) {
        floating = 0;
        plumes.forEach((one, i) => {
          if (one.age > 30) return;
          one.age += seconds;
          floating += 1;
          if (one.age > 30) return void feathers.setMatrixAt(i, hidden);
          if (one.rests) return;
          one.speed.x *= Math.exp(-seconds * 2.6); one.speed.z *= Math.exp(-seconds * 2.6);
          one.speed.y = Math.max(one.speed.y - 6 * seconds, -0.35);                      // the air holds it up
          one.at.addScaledVector(one.speed, seconds);
          one.at.x += Math.sin(one.age * 3.2 + one.sway) * 0.25 * seconds;
          one.at.z += Math.cos(one.age * 2.7 + one.sway) * 0.25 * seconds;
          one.turn.x += Math.sin(one.age * 3.2 + one.sway) * 2.4 * seconds;
          one.turn.y += 1.4 * seconds;
          if (one.at.y < 0.006) { one.at.y = 0.006; one.turn.x = Math.PI / 2; one.turn.z = 0; one.rests = true; }
          feathers.setMatrixAt(i, pose.compose(one.at, way.setFromEuler(one.turn), one_));
        });
        feathers.instanceMatrix.needsUpdate = true;
        feathers.visible = floating > 0;
      }
      for (const one of puffs) {
        if (!one.sprite.visible) continue;
        one.age += seconds;
        const t = one.age / one.life;
        if (t >= 1) { one.sprite.visible = false; continue; }
        one.speed.multiplyScalar(Math.exp(-seconds * 2.6));
        one.sprite.position.addScaledVector(one.speed, seconds);
        one.sprite.scale.setScalar(one.size * (0.5 + 1.6 * Math.sqrt(t)));
        one.sprite.material.opacity = 0.85 * (1 - t) ** 1.4 * Math.min(t * 12, 1);
      }
    },
  };
}
const places_ = new THREE.Vector3(), wide = new THREE.Vector3();
