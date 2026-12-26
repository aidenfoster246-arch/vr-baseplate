# VR Baseplate

A small VR game that runs in a headset's web browser: fight an endless line of 15 different enemies with your fists, a sword, a dagger, a hammer or knuckle dusters. You can grab enemies anywhere and take body parts off.

**It has a lot of realistic blood and gore, so it is not for young children.**

**Play:** https://aidenfoster246-arch.github.io/vr-baseplate/

Open that link in your headset's browser and press **Enter VR**.

- **Walk:** left thumbstick, the way you look. Hold the left trigger to run.
- **Turn:** right thumbstick, or your real body.
- **Grab:** squeeze the grip button. You can take a weapon by any part, also by the blade, and the sword and the hammer with both hands. You can also grab an enemy anywhere: his arm, throat, foot, even one finger. Letting go drops or throws it.
- **Fist:** squeeze with nothing near your hand.
- **Weapons:** a sword, a dagger, a hammer and two knuckle dusters, on and next to the table. Ones you lose come back.
- **Fight:** swing, stab, smash or punch. Step back to dodge their punches. When one dies, the next one comes. If you get knocked out, you wake up and carry on.
- **Body parts:** a hard swing of the sword takes off an arm, leg, hand, finger or head. The dagger needs more cuts. With bare hands it is very hard: hold him with one hand, pull at the part with the other, and keep pulling for 4 to 12 seconds. The rumble gets stronger the closer it is.
- **Bleeding:** the bigger the part he lost, the faster he bleeds out. Without a leg he crawls, and without hands he can't punch.

Checked in Meta's headset emulator as a Quest 2 and a Quest 3.

Settings are at the top of each file: `game.js` (your speed and turning), `weapons.js`, `people.js` (each enemy's health, speed and power), `enemy.js` (how they fight, how tough each body part is and how fast it bleeds), `crowd.js` (when the next one comes) and `health.js` (yours). `world.js` is the sky, sunlight and ground. If the headset can't keep up, the game makes the shadows simpler by itself. There is nothing to build. The 3D library is [three.js](https://threejs.org) (MIT licence, in `lib/`).

The enemies' and your own hands' bodies, skins, hair and clothes are adapted from [MakeHuman](http://www.makehumancommunity.org) assets, which are released as CC0 (public domain). None of them are real people.
