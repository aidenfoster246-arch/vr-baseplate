# VR Baseplate

A small VR game that runs in a headset's web browser: choose from 15 different enemies and 15 weapons, or fight with your fists. You can grab enemies anywhere and take body parts off.

**It has a lot of realistic blood and gore, so it is not for young children.**

**Play:** https://aidenfoster246-arch.github.io/vr-baseplate/

Open that link in your headset's browser and press **Enter VR**.

- **Walk:** left thumbstick, the way you look. Hold the left trigger to run.
- **Turn:** right thumbstick, or your real body.
- **Your watch:** look at the watch on your left wrist, as if you want to know the time, or press X. A scroll wheel appears above it, with all the weapons on one page and all the enemies on the other.
  - Turn the wheel with the right thumbstick (up and down), or push it with your right finger. Right thumbstick left or right changes the page.
  - Right trigger picks. A weapon appears in your hand, and the one you had disappears. Pick the weapon you already hold to put it away.
  - An enemy you pick appears in front of you. Three at once is the most. Nobody comes by himself, so you decide when the next fight starts.
- **Weapons:** long sword, katana, saber, machete, dagger, mace, war hammer, battle axe, axe, hatchet, sledgehammer, crowbar, baseball bat, pickaxe and shovel. A new weapon stays in your open hand until you squeeze the grip button and let go.
- **Grab:** squeeze the grip button. You can take your weapon by any part, also by the blade, and most weapons with both hands. You can also grab an enemy anywhere: his arm, throat, foot, even one finger. Letting go drops or throws it.
- **Throwing an enemy:** grab him, swing him and let go. He lies there for a while, may try to get up too early, and then slowly gets to his feet. That takes 10 seconds or more. Hit him or grab him while he gets up, and he goes down again.
- **Fist:** squeeze with nothing near your hand.
- **Without controllers:** put your controllers down and the game shows your own hands, with every finger. You can switch at any moment. Hand tracking has to be on in the settings of your headset.
  - Make a fist to grab a weapon or an enemy, and open your hand to let go or throw. A fist also punches. You can take small things between your thumb and finger.
  - Walk: pinch your left thumb and index finger, and pull your hand the way you want to go. Further is faster.
  - Turn: do the same with your right hand, and pull it to the side.
  - Watch: turn the wheel with your finger, or pinch with your right hand and pull it up or down. A short pinch picks.
  - Keep your hands where the headset can see them. Very quick swings are harder for it to follow than with controllers.
- **Fight:** swing, stab, smash or punch. Step back to dodge their punches. If you get knocked out, you wake up and carry on.
- **Stabbing:** push the point of a sword, the saber, the machete, the dagger or the shovel into him, or swing the pickaxe. The blade stays in, so he moves along with your hand. Pull it out fast and he bleeds a lot more, or pull it hard to the side to tear it out. You can also let go and leave it in him, or throw the dagger.
- **Heads:** a good swing with a sharp weapon at his neck takes his head off, also when his hands are in the way. A hard swing goes on through everything it meets.
- **Throats:** lay a blade against the front of his neck and draw it across. It doesn't have to be fast. He drops everything, holds his neck with both hands, sinks to his knees, falls over, and bleeds to death in about ten seconds.
- **Blood:** it pumps out of bad wounds with his heartbeat, splashes, soaks into clothes, runs down, drips, and lands on the floor, the table, the enemies and on you. It gathers in pools, and shoes that step in it leave prints.
- **Losing blood:** every open wound costs him blood. He presses his hand on it, gets pale and slow, and when nearly all of it is gone he sinks to his knees.
- **Your body:** you have shoulders, arms and legs that follow your head and hands. If it looks too small or too tall, stand up straight for a moment.
- **Their punches:** jabs, crosses, hooks, uppercuts, overhands and body shots, aimed at your head, jaw, chest, ribs or belly. They wind up first, so you can step aside or duck.
- **Body parts:** a hard swing of a sword or an axe takes off an arm, leg, hand, finger or head. The dagger needs more cuts. Hammers only smash, but skulls give way. With bare hands it is very hard: hold him with one hand, pull at the part with the other, and keep pulling for 4 to 12 seconds. The rumble gets stronger the closer it is.
- **Bleeding:** the bigger the part he lost, the faster he bleeds out. Without a leg he crawls, and without hands he can't punch.

Checked in Meta's headset emulator as a Quest 2 and a Quest 3.

Settings are at the top of each file: `game.js` (your speed and turning), `weapons.js` (how hard each weapon hits), `watch.js`, `realhands.js` (how you walk and grab with your own hands), `getup.js` (how they get up and sink to their knees), `people.js` (each enemy's health, speed and power), `enemy.js` (how they fight, how tough each body part is and how fast it bleeds), `blood.js` (how much blood each hit gives), `me.js` (your own body), `crowd.js` (how many can come at once) and `health.js` (yours). `world.js` is the sky, sunlight and ground. If the headset can't keep up, the game makes the shadows simpler by itself. There is nothing to build. The 3D library is [three.js](https://threejs.org) (MIT licence, in `lib/`).

The enemies' and your own hands' bodies, skins, hair and clothes are adapted from [MakeHuman](http://www.makehumancommunity.org) assets, which are released as CC0 (public domain). None of them are real people.

The weapons and the watch come from [Poly Haven](https://polyhaven.com), which gives everything away as CC0 (public domain), through the copy on [zuujis-cc0](https://github.com/zuujis-cc0). They were turned, cleaned up and made smaller for this game. Made by Ulan Cabanilla (saber, machete, mace, axe, battle axe), James Ray Cock and Ulan Cabanilla (long sword, war hammer, hatchet), Tal Swicegood (katana), Sofia Pahaoja (dagger), Dylan Guzman (sledgehammer), Alexander Otterbeck (crowbar), Enrique Martín (baseball bat), Dennis Halbeck (pickaxe), Blemonade (shovel) and Adrian C (watch).
