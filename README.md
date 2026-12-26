# VR Baseplate

A small VR game that runs in a headset's web browser: fight an endless line of 15 different enemies with your fists, a sword, a dagger or knuckle dusters. It has realistic blood.

**Play:** https://aidenfoster246-arch.github.io/vr-baseplate/

Open that link in your headset's browser and press **Enter VR**.

- **Walk:** left thumbstick, the way you look. Hold the left trigger to run.
- **Turn:** right thumbstick, or your real body.
- **Hands:** squeeze the grip button to make a fist. Close to a weapon, squeezing picks it up, and letting go drops or throws it.
- **Weapons:** a sword, a dagger and two knuckle dusters, on and next to the table. Either hand can use any of them. Ones you lose come back to the table.
- **Fight:** swing, stab or punch. Step back to dodge their punches. When one dies, the next one comes. If you get knocked out, you wake up and carry on.

Checked in Meta's headset emulator as a Quest 2 and a Quest 3.

Settings are at the top of each file: `game.js` (your speed and turning), `weapons.js`, `people.js` (each enemy's health, speed and power), `enemy.js` (how they fight), `crowd.js` (when the next one comes) and `health.js` (yours). There is nothing to build. The 3D library is [three.js](https://threejs.org) (MIT licence, in `lib/`).

The enemies' and your own hands' bodies, skins, hair and clothes are adapted from [MakeHuman](http://www.makehumancommunity.org) assets, which are released as CC0 (public domain). None of them are real people.
