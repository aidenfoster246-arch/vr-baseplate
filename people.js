// The 15 different people. `name` is in the menu, `health` is how much he can take, `speed` how quick he is, `power` how hard he punches,
// `height` is in metres and `girth` is how thick his body is (1 is normal).
export const PEOPLE = [
  { file: '01', name: 'Drifter', grime: 1, health: 100, speed: 1.00, power: 1.00, height: 1.86, girth: 1.05 },
  { file: '02', name: 'Mechanic', grime: 1.2, health: 150, speed: 0.85, power: 1.40, height: 1.94, girth: 1.16 },
  { file: '03', name: 'Businessman', grime: 0.1, health: 90, speed: 1.12, power: 0.95, height: 1.80, girth: 0.99 },
  { file: '04', name: 'Runner', grime: 0.4, health: 95, speed: 1.15, power: 1.00, height: 1.84, girth: 1.00 },
  { file: '05', name: 'Old rocker', grime: 0.9, health: 75, speed: 0.90, power: 0.85, height: 1.75, girth: 0.98 },
  { file: '06', name: 'Trainer', grime: 0.3, health: 135, speed: 0.95, power: 1.35, height: 1.91, girth: 1.09 },
  { file: '07', name: 'Speedster', grime: 0.6, health: 70, speed: 1.30, power: 0.75, height: 1.79, girth: 0.89 },
  { file: '08', name: 'Boxer', grime: 0.5, health: 115, speed: 1.10, power: 1.20, height: 1.76, girth: 1.07 },
  { file: '09', name: 'Detective', grime: 0.2, health: 95, speed: 1.00, power: 1.05, height: 1.82, girth: 1.03 },
  { file: '10', name: 'Gambler', grime: 0.5, health: 125, speed: 0.92, power: 1.15, height: 1.83, girth: 1.09 },
  { file: '11', name: 'Old boss', grime: 0.3, health: 90, speed: 0.95, power: 1.00, height: 1.80, girth: 1.03 },
  { file: '12', name: 'Giant', grime: 0.8, health: 190, speed: 0.82, power: 1.70, height: 2.04, girth: 1.14 },
  { file: '13', name: 'Goalkeeper', grime: 0.3, health: 85, speed: 1.20, power: 0.90, height: 1.75, girth: 0.98 },
  { file: '14', name: 'Metalhead', grime: 0.6, health: 95, speed: 1.08, power: 1.00, height: 1.89, girth: 0.97 },
  { file: '15', name: 'Carpenter', grime: 0.9, health: 140, speed: 0.90, power: 1.30, height: 1.88, girth: 1.11 },
];

// The boss. `tough` is how much harder it is to cut something off him, and `snout` where his nose is, seen from his head.
export const MINOTAUR = { file: '16', name: 'Minotaur', boss: true, grime: 0.2, health: 1300, speed: 1.00, power: 1.00, height: 2.604, girth: 1.22, tough: 3.4, snout: [0, -0.18, 0.36] };
export const BIGFOOT = { file: '17', name: 'Bigfoot', boss: true, grime: 0.2, health: 1300, speed: 1.00, power: 1.00, height: 3.735, girth: 1.32, tough: 3.6, snout: [0, 0.12, 0.28], from: 17 };
export const EVERYONE = [...PEOPLE, MINOTAUR, BIGFOOT];
/** Everybody you can be: the last one only after you killed him. */
export const LOOKS = [...PEOPLE, BIGFOOT];
export const GIANT = PEOPLE.length;

// Animals: they are made in animals.js. `height` is only for the menu.
export const ANIMALS = [
  { file: 'chicken', animal: 'chicken', name: 'Chicken', health: 30, speed: 1, power: 0, height: 1.86, girth: 1 },
  { file: 'snake', animal: 'snake', name: 'Snake', health: 60, speed: 1, power: 0, height: 1.86, girth: 1 },
];
/** Everybody who can be sent to another player, in an order that never changes. */
export const ANYONE = [...EVERYONE, ...ANIMALS];
