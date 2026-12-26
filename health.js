import * as THREE from 'three';

// Your own health: red when you get punched, and everything goes dark when you are knocked out.
const HEALTH = 100;
const HEAL_AFTER = 4;      // seconds without being hit before you start to heal
const HEAL_SPEED = 9;      // health per second
const KNOCKED_OUT = 2.6;   // seconds

/** `getUp()` is called when you have been knocked out and are about to wake up again. */
export function makeHealth(head, getUp) {
  // A ball around your head, seen from the inside. It works the same in both eyes.
  const uniforms = { flash: { value: 0 }, hurt: { value: 0 }, dark: { value: 0 }, side: { value: new THREE.Vector3(0, 0, -1) } };
  const screen = new THREE.Mesh(
    new THREE.SphereGeometry(0.6, 32, 24),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.BackSide,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      vertexShader: 'varying vec3 way; void main() { way = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */`
        varying vec3 way;
        uniform float flash, hurt, dark;
        uniform vec3 side;
        void main() {
          float outer = smoothstep(0.93, 0.62, -normalize(way).z);
          float near = smoothstep(-0.2, 0.95, dot(normalize(way), side)); // most of it is on the side where you were hit
          float red = clamp(flash * (0.12 + 0.45 * outer + 0.75 * near * near) + hurt * outer * outer * 0.6, 0.0, 0.92);
          gl_FragColor = vec4(mix(vec3(0.42, 0.0, 0.0), vec3(0.0), dark), max(red, dark));
        }`,
    }),
  );
  screen.frustumCulled = false;
  screen.renderOrder = 1000;
  screen.visible = false;
  head.add(screen);

  let health = HEALTH;
  let sinceHit = 99;
  let out = 0;

  return {
    get health() { return health; },
    get knockedOut() { return out > 0; },
    /** `from` is where the hit came from, seen from your head. */
    hit(damage, from = null) {
      if (out > 0) return;
      if (from) uniforms.side.value.copy(from).normalize();
      health -= damage;
      sinceHit = 0;
      uniforms.flash.value = 1;
      if (health <= 0) out = KNOCKED_OUT;
    },
    reset() {
      health = HEALTH;
      out = 0;
      uniforms.flash.value = 0.02; // shown for a moment, so the first punch doesn't stutter
    },
    update(seconds) {
      sinceHit += seconds;
      if (out > 0) {
        const before = out;
        out -= seconds;
        if (before > 0.9 && out <= 0.9) {
          health = HEALTH;
          getUp();
        }
      } else if (sinceHit > HEAL_AFTER) health = Math.min(health + HEAL_SPEED * seconds, HEALTH);
      uniforms.flash.value *= Math.exp(-seconds * 4.5);
      const wanted = 1 - Math.max(health, 0) / HEALTH;
      uniforms.hurt.value += (wanted - uniforms.hurt.value) * Math.min(seconds * 5, 1);
      uniforms.dark.value = out > 0 ? Math.min(1, (KNOCKED_OUT - out) * 1.8, Math.max(out, 0) * 1.4) : 0;
      screen.visible = uniforms.flash.value > 0.01 || uniforms.hurt.value > 0.01 || out > 0;
    },
  };
}
