# VR Baseplate

A small VR game that runs in a headset's web browser: pick up a sword and fight an enemy who tries to punch you. It has realistic blood.

**Play:** https://aidenfoster246-arch.github.io/vr-baseplate/

Open that link in your headset's browser and press **Enter VR**.

- **Walk:** left thumbstick, the way you look. Hold the left trigger to run.
- **Turn:** right thumbstick, or your real body.
- **Sword:** squeeze the grip button with either hand to pick it up. Let go to drop or throw it.
- **Fight:** swing the sword at the enemy. Step back to dodge his punches. If he knocks you out, you wake up and he starts again.

Checked in Meta's headset emulator as a Quest 2 and a Quest 3.

Settings are at the top of each file: `game.js` (speed and turning), `sword.js`, `enemy.js` (his health, speed and damage) and `health.js` (yours). There is nothing to build. The 3D library is [three.js](https://threejs.org) (MIT licence, in `lib/`).

The enemy's body, skin and clothes are adapted from [MakeHuman](http://www.makehumancommunity.org) assets, which are released as CC0 (public domain). He is not a real person.
