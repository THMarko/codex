import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const commit = '61230a8e997d0199d31db7978fc77ba22f13c1dd';
const version = 'v2.2.4';
const source = 'https://github.com/cihataykas/talktofit-3d-exercises';
const data = 'https://raw.githubusercontent.com/cihataykas/talktofit-3d-exercises/' + commit + '/data';
const output = new URL('../src/training/exercises/exercise-catalog.json', import.meta.url);

const models = {
  'gym-bench': 'Flat Bench', 'gym-bench-0': 'Flat Bench', 'gym-bench-30': 'Incline Bench', 'gym-bench-45': 'Incline Bench',
  'gym-bench-75': 'Incline Bench', 'gym-ab-bench': 'Decline Bench', 'gym-olympic-flat-bench': 'Flat Bench',
  'gym-olympic-incline-bench': 'Incline Bench', 'gym-olympic-decline-bench': 'Decline Bench', 'gym-military-bench': 'Incline Bench',
  'gym-smith-machine': 'Smith Machine', 'gym-leg-press-45': 'Leg Press', 'gym-hack-squat': 'Hack Squat',
  'gym-pendulum-squat': 'Pendulum Squat', 'gym-leg-extension': 'Leg Extension', 'gym-seated-leg-curl': 'Seated Leg Curl',
  'gym-lying-leg-curl': 'Lying Leg Curl', 'gym-cable-column': 'Cable', 'gym-iso-bench-press': 'Chest Press',
  'gym-iso-incline-press': 'Incline Chest Press', 'gym-iso-decline-press': 'Decline Chest Press',
  'gym-shoulder-press': 'Shoulder Press Machine', 'gym-iso-shoulder-press': 'Shoulder Press Machine',
  'gym-preacher-curl-bench': 'Preacher Bench', 'gym-biceps-curl': 'Biceps Curl Machine', 'gym-triceps-extension': 'Triceps Extension Machine',
  'gym-iso-high-row': 'High Row Machine', 'gym-iso-row': 'Seated Row Machine', 'gym-lat-pulldown': 'Lat Pulldown',
  'gym-iso-front-pulldown': 'Lever Pulldown', 'gym-ab-crunch': 'Ab Crunch Machine', 'gym-treadmill': 'Treadmill',
  'gym-air-bike': 'Air Bike', 'gym-stair-climber': 'Stair Climber', 'gym-rower': 'Rowing Machine',
};

// Some independently modelled machines reuse a cable column as a visual component.
const stations = {
  'belt-squat': 'Belt Squat', 'machine-horizontal-leg-press': 'Horizontal Leg Press', 'single-leg-press': 'Horizontal Leg Press',
  'machine-goblet-sissy-squat': 'Sissy Squat Bench', 'machine-plate-loaded-leg-extension': 'Leg Extension',
  'hamstring-curl': 'Standing Leg Curl', 'reverse-hack-squat': 'Hack Squat',
  'machine-hip-thrust': 'Hip Thrust Machine', 'lever-romanian-deadlift-plate-loaded': 'Lever Deadlift Machine',
  'machine-back-extension': 'Back Extension Machine', 'machine-45-degree-back-extension': 'Back Extension Bench',
  'reverse-hyperextension': 'Reverse Hyper', 'glute-kickback-machine': 'Glute Kickback Machine',
  'machine-hip-abduction': 'Hip Abduction Machine', 'machine-hip-adduction': 'Hip Adduction Machine',
  'standing-calf-raise-machine': 'Standing Calf Raise Machine', 'standing-calf-raise-machine-shrug': 'Standing Calf Raise Machine',
  'machine-seated-calf-raise': 'Seated Calf Raise Machine', 'machine-dips': 'Dip Machine', 'machine-pec-fly': 'Pec Deck',
  'reverse-pec-deck': 'Pec Deck', 'lever-lying-chest-press-plate-loaded': 'Chest Press', 'machine-lateral-raise': 'Lateral Raise Machine',
  'machine-plate-loaded-t-bar-row': 'T-Bar Row Machine', 'machine-seated-cable-row': 'Seated Cable Row',
  'wide-grip-seated-cable-row': 'Seated Cable Row', 'machine-assisted-pull-up': 'Assisted Pull-up Machine',
  'machine-lat-pullover': 'Pullover Machine', 'selectorized-torso-rotation-machine': 'Torso Rotation Machine',
  'elliptical': 'Elliptical', 'ski-erg': 'SkiErg',
};

const accessories = {
  'barbell-box-squats': ['Step / Box'], 'bodyweight-box-squat': ['Step / Box'], 'single-leg-slider-leg-curl': ['Slider'],
  'stability-ball-leg-curl': ['Exercise Ball'], 'front-squat': ['Rack'], 'barbell-squat': ['Rack'], 'pause-squat': ['Rack'],
  'zercher-squat': ['Rack'], 'barbell-hip-thrust': ['Flat Bench'], 'dumbbell-hip-thrust': ['Flat Bench'],
  'seated-calf-raise': ['Flat Bench', 'Dumbbell'], 'dumbbell-leg-curl': ['Flat Bench'], 'cable-single-leg-laying-leg-curl': ['Flat Bench'], 'chest-supported-dumbbell-row': ['Incline Bench'],
  'dumbbell-incline-row-elbows-in': ['Incline Bench'], 'dumbbell-single-arm-row': ['Flat Bench'], 'bench-dips': ['Flat Bench'],
  'cable-bench-straight-leg-kickback': ['Flat Bench'], 'straight-bar-bench-mid-row': ['Flat Bench'],
  'cable-single-arm-high-row-bench-supported': ['Incline Bench'], 'wall-sit': ['Wall'],
  'dumbbell-sumo-squat': [], 'jumping-jacks': [], 'jump-rope': ['Jump Rope'],
};

const rules = [
  [/^ab-wheel/, 'Ab Wheel'],
  [/barbell|^bar(?:-heavy|-light|-empty)?$/, 'Barbell'],
  [/dumbbell/, 'Dumbbell'], [/kettlebell|swing-bell/, 'Kettlebell'], [/plate-front|pinch-plate|plate-(?:front|pinch)|^plate-/, 'Weight Plate'],
  [/trap-?bar/, 'Trap Bar'], [/(?:^|-)ez(?:-|$)|^cambered$/, 'EZ Curl Bar'],
  [/(?:^|-)band(?:ed|s)?(?:-|$)|^pallof-press$/, 'Resistance Band'],
  [/stability-ball|swiss-ball|exercise-ball/, 'Exercise Ball'], [/medball|medicine-ball/, 'Medicine Ball'],
  [/foam-roll/, 'Foam Roller'], [/step-up|step-down|box-jump|box-squat|bulgarian-split|(?:^|-)deficit(?:-|$)/, 'Step / Box'],
  [/pull-up|chin-up|hanging|toes-to-bar|kipping/, 'Pull-up Bar'],
  [/^(?:parallel-bar-)?dip(?:s|-)|parallel-bar|^weighted-dips/, 'Dip Bars'], [/parallette/, 'Parallettes'],
  [/suspension|\btrx\b/, 'Suspension Trainer'], [/(?:^|-)rings?(?:-|$)/, 'Rings'],
  [/slider|towel-slide/, 'Slider'], [/jump-rope|rope-skipping|double-unders/, 'Jump Rope'],
  [/ab-roller/, 'Ab Wheel'], [/(?:^|-)wall(?:-|$)/, 'Wall'], [/landmine/, 'Landmine'], [/backpack/, 'Weighted Backpack'],
  [/ankle-weight/, 'Ankle Weight'], [/bosu/, 'BOSU'], [/battle-rope/, 'Battle Rope'], [/(?:^|-)sled(?:-|$)/, 'Sled'],
  [/agility-ladder/, 'Agility Ladder'], [/sandbag/, 'Sandbag'], [/^(cycling|stationary-bike)(?:-|$)/, 'Exercise Bike'],
  [/back-extension|roman-chair/, 'Back Extension Bench'], [/glute-ham-raise|ghd/, 'GHD'],
  [/^cable-|(?:^|-)cable(?:-|$)/, 'Cable'],
];

const legacy = {
  Bodyweight_Squat: 'bodyweight-squat', Dumbbell_Squat: 'dumbbell-squat', Barbell_Squat: 'barbell-squat',
  Goblet_Squat: 'kettlebell-goblet-squat', Butt_Lift_Bridge: 'glute-bridge', Single_Leg_Glute_Bridge: 'single-leg-glute-bridge',
  Romanian_Deadlift: 'barbell-romanian-deadlift', Barbell_Glute_Bridge: 'barbell-glute-bridge',
  Pushups: 'push-up', Dumbbell_Bench_Press: 'dumbbell-bench-press', Machine_Bench_Press: 'machine-chest-press',
  'Barbell_Bench_Press_-_Medium_Grip': 'barbell-bench-press', Leg_Press: 'machine-leg-press',
  Leg_Extensions: 'machine-leg-extension', Seated_Leg_Curl: 'seated-leg-curl', Lying_Leg_Curls: 'lying-leg-curl',
  'One-Arm_Dumbbell_Row': 'dumbbell-single-arm-row', Bent_Over_Barbell_Row: 'barbell-bent-over-row',
  Seated_Cable_Rows: 'machine-seated-cable-row', Standing_Dumbbell_Press: 'standing-dumbbell-overhead-press',
  Dumbbell_Shoulder_Press: 'dumbbell-seated-overhead-press', 'Wide-Grip_Lat_Pulldown': 'wide-grip-lat-pulldown',
  'Close-Grip_Front_Lat_Pulldown': 'narrow-pulldown', Dead_Bug: 'dead-bug', Plank: 'front-plank-on-elbows',
};

const muscles = {
  Quads: 'quadriceps', Glutes: 'glutes', Adductors: 'adductors', Hamstrings: 'hamstrings', 'Lower Back': 'lower back',
  Core: 'abdominals', 'Upper Back': 'middle back', Forearms: 'forearms', Traps: 'traps', 'Front Delts': 'shoulders',
  Triceps: 'triceps', 'Side Delts': 'shoulders', 'Hip Flexors': 'hip flexors', Biceps: 'biceps', Calves: 'calves',
  Abductors: 'abductors', Obliques: 'obliques', 'Rear Delts': 'shoulders', Tibialis: 'tibialis',
  Chest: 'chest', Lats: 'lats', Neck: 'neck',
};

const knownBodyweight = new Set(['bodyweight-squat', 'glute-bridge', 'single-leg-glute-bridge', 'push-up', 'push-up-plus',
  'dead-bug', 'front-plank-on-elbows', 'elbow-side-plank', 'hand-plank', 'rkc-plank', 'bird-dog', 'fire-hydrants', 'supermans', 'quadruped-bent-knee-hip-extension',
  'bodyweight-hip-abduction']);

function equipment(id, header) {
  const station = stations[id];
  const sourceModels = [header.stationary, ...header.pieces ?? [], ...header.rigid ?? []].filter(Boolean);
  const geometry = sourceModels.map(model => models[model] ?? models[model.replace(/-\d$/, '')]).filter(Boolean)
    .filter(type => type !== 'Cable' || !station);
  const fromName = rules.filter(([pattern, type]) => pattern.test(id) &&
      !(station && ['Cable','Back Extension Bench','Pull-up Bar'].includes(type)) &&
      !(geometry.includes('Smith Machine') && (type === 'Barbell' || type === 'Rack'))).map(([, type]) => type);
  const model = header.prop && rules.find(([pattern]) => pattern.test(header.prop))?.[1];
  if (sourceModels.some(name => name.startsWith('gym-olympic-') || name === 'gym-military-bench')) geometry.push('Rack');
  const weights = model && !(geometry.includes('Smith Machine') && model === 'Barbell') ? [model] : [];
  const types = [...new Set([...(station ? [station] : []), ...weights, ...geometry, ...fromName, ...(accessories[id] ?? [])])];
  if (header.water) types.push('Pool');
  // Generic scene geometry can be a machine or a prop. Treat it as unconfirmed if its purpose is unknown.
  if ((!types.length && !knownBodyweight.has(id) && (sourceModels.length || header.prop || header.primitives)) ||
      (!station && !geometry.length && /(?:^|-)machine(?:-|$)|^selectorized-|^lever-/.test(id))) types.push('Equipment unspecified');
  return [...new Set(types)];
}

const isTimed = id => /plank|wall-sit|(?:^|-)hold(?:-|$)|(?:^|-)stretch(?:-|$)/.test(id);
const folds = value => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

async function get(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(response.status + ' fetching ' + url);
  return response;
}

async function clipHeader(id) {
  const response = await get(data + '/clips/' + id + '-male.bin', { headers: { Range: 'bytes=0-16383' } });
  const clip = Buffer.from(await response.arrayBuffer());
  const offset = clip.readUInt32LE(4);
  if (clip.toString('ascii', 0, 4) !== 'TTF1' || offset > clip.length) throw new Error('Invalid clip header: ' + id);
  const header = JSON.parse(clip.toString('utf8', 8, offset));
  return { prop: header.prop, stationary: header.stationary, pieces: header.pieces?.map(piece => piece[0]),
    rigid: header.rigid, primitives: header.parts?.length, water: header.water !== undefined };
}

const local = process.argv.slice(2);
if (local.length !== 0 && local.length !== 2) throw new Error('Pass both an upstream catalog and its extracted headers, or neither.');
const bytes = local.length ? await readFile(local[0]) : Buffer.from(await (await get(data + '/catalog.json')).arrayBuffer());
const catalog = JSON.parse(bytes.toString('utf8'));
const headers = local.length ? JSON.parse(await readFile(local[1], 'utf8')) : {};
if (!local.length) {
  let index = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (index < catalog.length) {
      const { id } = catalog[index++];
      headers[id] = await clipHeader(id);
    }
  }));
}
const known = new Set();
const exercises = catalog.map(row => {
  if (!/^[a-z0-9-]+$/.test(row.id) || known.has(row.id) || !headers[row.id]) throw new Error('Invalid or incomplete exercise: ' + row.id);
  known.add(row.id);
  const requirements = equipment(row.id, headers[row.id]);
  const primary = [...new Set(row.muscles.filter((item, index) => index === 0 || item.share >= 0.8).map(item => muscles[item.name] ?? item.name))];
  const secondary = [...new Set(row.muscles.map(item => muscles[item.name] ?? item.name))].filter(item => !primary.includes(item));
  const cardio = row.set === 'r_cardio';
  const mobility = row.set === 'q_mobility';
  const load = requirements.some(type => ['Barbell', 'Dumbbell', 'Kettlebell', 'EZ Curl Bar', 'Weight Plate', 'Trap Bar', 'Cable',
    'Landmine', 'Weighted Backpack', 'Ankle Weight', 'Sandbag'].includes(type) ||
    Object.values(stations).includes(type) && !['Sissy Squat Bench', 'Back Extension Bench'].includes(type) ||
    /(?:Machine|Press|Pulldown|Curl|Leg Extension|Pec Deck|Hack Squat|Smith)/.test(type));
  const legacyIds = Object.keys(legacy).filter(id => legacy[id] === row.id);
  return {
    id: 'talktofit:' + row.id, name: row.name,
    aliases: [...new Set(legacyIds.map(id => id.replaceAll('_', ' ')).filter(value => folds(value) !== folds(row.name)))],
    ...(legacyIds.length ? { legacyIds: legacyIds.map(id => 'free-exercise-db:' + id) } : {}),
    primaryMuscles: primary, secondaryMuscles: secondary, requiredEquipment: requirements,
    type: cardio ? 'Cardio' : mobility ? 'Mobility' : 'Strength',
    equipment: requirements[0] ?? 'Bodyweight',
    measurement: cardio || mobility || isTimed(row.id) ? 'Duration' : row.id === 'machine-assisted-pull-up' ? 'Assistance + reps'
      : load ? 'Weight + reps' : 'Reps',
    muscleShares: row.muscles.map(item => item.share),
  };
});
for (const id of Object.values(legacy)) if (!known.has(id)) console.warn('Legacy exercise has no match: ' + id);
const metadata = { version, commit, source, data, license: 'MIT', sha256: createHash('sha256').update(bytes).digest('hex') };
await writeFile(output, JSON.stringify({ metadata, exercises }) + '\n');
console.log(`${exercises.length} TalktoFit exercises imported`);
