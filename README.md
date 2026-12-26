# VR Baseplate

A tiny VR game that runs in a headset's web browser: ball hands, a baseplate to walk on, and a sword to pick up.

**Play:** https://aidenfoster246-arch.github.io/vr-baseplate/

Open that link in your headset's browser and press **Enter VR**.

- **Walk:** left thumbstick, the way you look. Turn with your real body.
- **Run:** hold the left trigger while you walk.
- **Sword:** squeeze the grip button with either hand to pick it up. Let go to drop or throw it.

Checked in Meta's headset emulator as a Quest 2 and a Quest 3.

Walking speed, running speed, ball size and baseplate size are at the top of `game.js`, and the sword's settings are at the top of `sword.js`. There is nothing to build. The 3D library is [three.js](https://threejs.org) (MIT licence, in `lib/`).
