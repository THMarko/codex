export const muscleLabels = {
  abdominals: 'Abdominals', abductors: 'Hip abductors', adductors: 'Hip adductors', biceps: 'Biceps',
  calves: 'Calves', obliques: 'Obliques', 'hip flexors': 'Hip flexors', tibialis: 'Tibialis anterior', chest: 'Chest', forearms: 'Forearms', glutes: 'Glutes', hamstrings: 'Hamstrings',
  lats: 'Lats', 'lower back': 'Lower back', 'middle back': 'Middle back', neck: 'Neck',
  quadriceps: 'Quadriceps', shoulders: 'Shoulders', traps: 'Trapezius', triceps: 'Triceps',
} as const;

export type Muscle = keyof typeof muscleLabels;
export type MuscleRole = 'primary' | 'secondary';

export function exerciseMuscleRoles(primary: readonly string[], secondary: readonly string[]) {
  const roles = new Map<string, MuscleRole>();
  for (const muscle of primary) roles.set(muscle, 'primary');
  for (const muscle of secondary) {
    if (!roles.has(muscle)) roles.set(muscle, 'secondary');
  }
  return roles;
}

export function muscleLabel(muscle: string) {
  return Object.hasOwn(muscleLabels, muscle) ? muscleLabels[muscle as Muscle] : muscle;
}

type Region = readonly [Muscle, string];

// The atlas draws one side of each view and mirrors it at x = 85.
export const anteriorRegions: readonly Region[] = [
  ['neck', 'M77 41 83 47 83 58 Q78 55 73 53 Q77 48 77 41Z'],
  ['shoulders', 'M66 56 Q53 55 47 64 Q43 70 43 78 Q48 83 53 81 Q55 70 66 56Z'],
  ['chest', 'M69 58 Q76 58 83 61 L83 85 Q74 92 57 86 Q56 72 69 58Z'],
  ['biceps', 'M48 84 Q52 86 53 91 L47 107 Q43 113 38 110 Q36 103 41 91Z'],
  ['forearms', 'M39 114 Q44 115 44 121 Q40 132 32 146 L27 144 Q29 125 34 118Z'],
  ['abdominals', 'M72 92 Q77 89 83 89 L83 102 Q78 105 73 102Z M73 106 Q78 108 83 105 L83 117 Q78 120 74 117Z M74 121 Q79 123 83 120 L83 142 77 134Z M61 90 Q66 92 69 96 L73 133 Q65 127 61 119 Q64 105 61 90Z'],
  ['abductors', 'M62 129 Q66 132 69 139 L66 159 Q60 155 59 147Z'],
  ['obliques', 'M65 105 69 126 74 142 68 150 62 138 62 122Z'],
  ['hip flexors', 'M63 144 69 144 75 155 71 164 64 157Z'],
  ['tibialis', 'M69 213 74 216 73 236 71 248 67 242Z'],
  ['adductors', 'M78 151 83 157 Q85 180 77 198 L75 189 Q77 167 73 158Z'],
  ['quadriceps', 'M69 157 Q76 161 75 179 Q70 195 71 208 Q66 210 62 202 Q56 185 59 171 Q61 164 69 157Z M72 190 Q77 192 75 201 L71 213 68 211Z'],
];

export const posteriorRegions: readonly Region[] = [
  ['neck', 'M78 41 83 43 83 54 76 51Z'],
  ['traps', 'M75 52 Q79 56 83 57 L83 102 Q78 94 74 77 L62 65Z'],
  ['shoulders', 'M63 58 Q51 57 46 67 Q43 73 43 78 Q47 83 53 81 Q56 69 63 64Z'],
  ['triceps', 'M47 84 Q52 84 52 92 L46 108 Q43 113 38 110 Q37 103 41 90Z'],
  ['forearms', 'M39 114 Q44 115 44 121 Q39 134 32 146 L27 144 Q29 125 34 118Z'],
  ['middle back', 'M61 69 Q70 69 74 78 L80 98 Q70 96 64 88 Q60 80 61 69Z'],
  ['lats', 'M58 80 Q62 92 69 98 Q73 103 80 108 L72 126 Q63 122 61 115Z'],
  ['lower back', 'M82 106 83 133 77 141 70 134 75 126Z'],
  ['abductors', 'M63 128 Q67 130 72 135 L65 148 59 149 Q59 136 63 128Z'],
  ['glutes', 'M72 136 Q79 141 83 138 L83 155 Q80 166 70 164 Q62 161 61 152Z'],
  ['hamstrings', 'M62 165 Q67 168 72 167 Q75 175 70 190 Q67 202 69 211 Q62 212 59 202 Q56 181 62 165Z M75 168 Q80 166 82 160 Q83 182 76 199 L72 208 Q71 196 75 185Z'],
  ['calves', 'M65 221 Q71 220 73 230 Q72 244 68 258 Q64 258 61 250 Q59 236 65 221Z M75 226 Q79 226 79 236 Q78 247 72 259 L70 258 Q74 242 75 226Z'],
];
