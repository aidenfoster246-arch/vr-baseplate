// How somebody gets up from the floor, step by step. Every step says where his joints are: [forward, to his left, up],
// for a man of normal height. Pairs are for his left and right side; one of them is mirrored for both.
const both = ([forward, aside, up]) => [[forward, aside, up], [forward, -aside, up]];

/** From his belly: up on his elbows, hands and knees, one knee, bent over, and standing. Forward is where his head points. */
export const FROM_BELLY = [
  { at: 0.20, until: 0.29, shift: 0, pelvis: [0, 0, 0.12], chest: [0.36, 0, 0.27], neck: [0.54, 0, 0.38], top: [0.68, 0, 0.55],
    shoulder: both([0.46, 0.18, 0.33]), elbow: both([0.50, 0.25, 0.06]), wrist: both([0.72, 0.17, 0.05]), fingers: both([0.82, 0.15, 0.03]),
    hip: both([-0.03, 0.10, 0.12]), knee: both([-0.45, 0.14, 0.07]), ankle: both([-0.86, 0.12, 0.07]), toes: both([-0.98, 0.13, 0.03]) },
  { at: 0.48, until: 0.57, shift: 0, pelvis: [0, 0, 0.50], chest: [0.36, 0, 0.56], neck: [0.56, 0, 0.56], top: [0.78, 0, 0.46],
    shoulder: both([0.48, 0.18, 0.54]), elbow: both([0.50, 0.22, 0.29]), wrist: both([0.50, 0.20, 0.05]), fingers: both([0.60, 0.20, 0.02]),
    hip: both([0, 0.10, 0.47]), knee: both([0.02, 0.14, 0.07]), ankle: both([-0.40, 0.12, 0.07]), toes: both([-0.50, 0.12, 0.03]) },
  { at: 0.72, until: 0.78, shift: 0.1, pelvis: [0.10, 0, 0.55], chest: [0.30, 0, 0.86], neck: [0.40, 0, 1.04], top: [0.55, 0, 1.20],
    shoulder: [[0.38, 0.18, 0.98], [0.36, -0.18, 0.98]], elbow: [[0.44, 0.25, 0.74], [0.30, -0.27, 0.74]], wrist: [[0.54, 0.16, 0.55], [0.30, -0.25, 0.48]], fingers: [[0.60, 0.14, 0.49], [0.31, -0.24, 0.38]],
    hip: both([0.10, 0.10, 0.52]), knee: [[0.50, 0.14, 0.50], [0.08, -0.12, 0.09]], ankle: [[0.46, 0.12, 0.09], [-0.32, -0.12, 0.10]], toes: [[0.60, 0.13, 0.03], [-0.43, -0.12, 0.04]] },
  { at: 0.88, until: 0.90, shift: 0.24, pelvis: [0.18, 0, 0.80], chest: [0.44, 0, 1.08], neck: [0.57, 0, 1.24], top: [0.73, 0, 1.36],
    shoulder: both([0.54, 0.18, 1.18]), elbow: both([0.46, 0.27, 0.95]), wrist: both([0.46, 0.17, 0.72]), fingers: both([0.50, 0.15, 0.63]),
    hip: both([0.20, 0.10, 0.77]), knee: both([0.44, 0.14, 0.45]), ankle: both([0.22, 0.12, 0.09]), toes: both([0.35, 0.14, 0.03]) },
];

/** From his back: up on his elbows, sitting, a deep squat, bent over, and standing. Forward is where his feet point. */
export const FROM_BACK = [
  { at: 0.20, until: 0.29, shift: 0, pelvis: [0, 0, 0.12], chest: [-0.33, 0, 0.25], neck: [-0.50, 0, 0.38], top: [-0.52, 0, 0.59],
    shoulder: both([-0.44, 0.19, 0.33]), elbow: both([-0.52, 0.27, 0.07]), wrist: both([-0.28, 0.27, 0.05]), fingers: both([-0.19, 0.25, 0.03]),
    hip: both([0.03, 0.10, 0.12]), knee: both([0.42, 0.15, 0.24]), ankle: both([0.80, 0.14, 0.07]), toes: both([0.88, 0.16, 0.17]) },
  { at: 0.46, until: 0.55, shift: 0, pelvis: [0, 0, 0.13], chest: [-0.13, 0, 0.44], neck: [-0.10, 0, 0.66], top: [0.02, 0, 0.84],
    shoulder: both([-0.11, 0.19, 0.60]), elbow: both([-0.26, 0.28, 0.38]), wrist: both([-0.32, 0.26, 0.12]), fingers: both([-0.40, 0.26, 0.04]),
    hip: both([0.03, 0.10, 0.13]), knee: both([0.34, 0.16, 0.42]), ankle: both([0.46, 0.14, 0.09]), toes: both([0.60, 0.16, 0.03]) },
  { at: 0.70, until: 0.75, shift: 0.3, pelvis: [0.20, 0, 0.32], chest: [0.36, 0, 0.60], neck: [0.47, 0, 0.77], top: [0.63, 0, 0.90],
    shoulder: [[0.43, 0.18, 0.70], [0.43, -0.18, 0.72]], elbow: [[0.46, 0.30, 0.46], [0.48, -0.29, 0.52]], wrist: [[0.44, 0.33, 0.20], [0.60, -0.18, 0.53]], fingers: [[0.46, 0.34, 0.09], [0.69, -0.15, 0.50]],
    hip: both([0.22, 0.10, 0.31]), knee: both([0.60, 0.17, 0.50]), ankle: both([0.45, 0.14, 0.09]), toes: both([0.59, 0.16, 0.03]) },
  { at: 0.88, until: 0.90, shift: 0.46, pelvis: [0.40, 0, 0.80], chest: [0.66, 0, 1.08], neck: [0.79, 0, 1.24], top: [0.95, 0, 1.36],
    shoulder: both([0.76, 0.18, 1.18]), elbow: both([0.68, 0.27, 0.95]), wrist: both([0.68, 0.17, 0.72]), fingers: both([0.72, 0.15, 0.63]),
    hip: both([0.42, 0.10, 0.77]), knee: both([0.66, 0.14, 0.45]), ankle: both([0.45, 0.13, 0.09]), toes: both([0.58, 0.15, 0.03]) },
];
/** Somebody who bleeds to death sinks to his knees: first upright, and then lower and lower. He holds his wound himself. */
export const KNEELING = [
  { pelvis: [0.28, 0, 0.47], chest: [0.36, 0, 0.78], neck: [0.44, 0, 1.00], top: [0.51, 0, 1.19],
    shoulder: both([0.40, 0.18, 0.94]), elbow: both([0.44, 0.27, 0.69]), wrist: both([0.52, 0.18, 0.48]), fingers: both([0.56, 0.15, 0.38]),
    hip: both([0.28, 0.10, 0.45]), knee: both([0.40, 0.15, 0.07]), ankle: both([-0.02, 0.13, 0.08]), toes: both([-0.12, 0.13, 0.03]) },
  { pelvis: [0.10, 0, 0.27], chest: [0.31, 0, 0.53], neck: [0.45, 0, 0.68], top: [0.59, 0, 0.80],
    shoulder: both([0.41, 0.18, 0.64]), elbow: both([0.44, 0.28, 0.40]), wrist: both([0.52, 0.18, 0.24]), fingers: both([0.56, 0.15, 0.15]),
    hip: both([0.12, 0.10, 0.25]), knee: both([0.46, 0.17, 0.07]), ankle: both([0.06, 0.14, 0.07]), toes: both([-0.05, 0.14, 0.03]) },
];
const PAIRS = ['shoulder', 'elbow', 'wrist', 'fingers', 'hip', 'knee', 'ankle', 'toes'];
for (const steps of [FROM_BELLY, FROM_BACK, KNEELING]) {
  for (const step of steps) {
    step.joints = { pelvis: step.pelvis, chest: step.chest, neck: step.neck, top: step.top };
    for (const pair of PAIRS) [step.joints[`${pair}_l`], step.joints[`${pair}_r`]] = step[pair];
  }
}

const smooth = (x) => { const t = Math.min(Math.max(x, 0), 1); return t * t * (3 - 2 * t); };

/** Which step he is in at `time` (0 to 1), which one comes next, and how far he is between them. After the last one he stands. */
export function stepAt(steps, time) {
  let i = 0;
  while (i < steps.length && time > steps[i].until) i++;
  const from = steps[i - 1] ?? steps[0], to = steps[i] ?? null;
  const began = steps[i - 1]?.until ?? 0;
  return { from, to, mix: smooth((time - began) / ((to?.at ?? 1) - began)), first: i === 0 };
}

/** How far he has moved forward by then. */
export function shiftAt(steps, time) {
  const { from, to, mix, first } = stepAt(steps, time);
  const end = to ?? steps.at(-1);
  return first ? 0 : from.shift + (end.shift - from.shift) * mix;
}
