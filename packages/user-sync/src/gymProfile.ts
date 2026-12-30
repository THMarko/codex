import { uuid } from './contract';

export const freeGymEquipment = ['Barbell', 'Dumbbell', 'Kettlebell', 'Resistance Band', 'Exercise Ball', 'EZ Curl Bar',
  'Foam Roller', 'Medicine Ball', 'Weight Plate', 'Trap Bar', 'Flat Bench', 'Incline Bench', 'Adjustable Bench', 'Decline Bench',
  'Preacher Bench', 'Step / Box', 'Pull-up Bar', 'Dip Bars', 'Suspension Trainer', 'Rings', 'Slider', 'Jump Rope',
  'Ab Wheel', 'Wall', 'Landmine', 'Weighted Backpack', 'Ankle Weight', 'BOSU', 'Battle Rope', 'Sled', 'Agility Ladder',
  'Rack', 'Sandbag', 'Parallettes', 'Pool', 'Deadlift Platform', 'Barbell Rack', 'Weight Plate Tree', 'Dumbbell Rack'] as const;

export const gymMachines = ['Cable', 'Smith Machine', 'Leg Press', 'Horizontal Leg Press', 'Hack Squat', 'Pendulum Squat',
  'Belt Squat', 'Sissy Squat Bench', 'Lever Deadlift Machine', 'Leg Extension', 'Seated Leg Curl', 'Lying Leg Curl', 'Standing Leg Curl', 'Hip Thrust Machine',
  'Back Extension Bench', 'Back Extension Machine', 'Reverse Hyper', 'GHD', 'Glute Kickback Machine',
  'Hip Abduction Machine', 'Hip Adduction Machine', 'Standing Calf Raise Machine', 'Seated Calf Raise Machine',
  'Chest Press', 'Incline Chest Press', 'Decline Chest Press', 'Pec Deck', 'Dip Machine', 'Shoulder Press Machine',
  'Lateral Raise Machine', 'Biceps Curl Machine', 'Triceps Extension Machine', 'Seated Row Machine', 'High Row Machine',
  'T-Bar Row Machine', 'Lat Pulldown', 'Lever Pulldown', 'Pullover Machine', 'Assisted Pull-up Machine', 'Seated Cable Row',
  'Ab Crunch Machine', 'Torso Rotation Machine', 'Treadmill', 'Exercise Bike', 'Air Bike', 'Elliptical', 'Stair Climber',
  'Rowing Machine', 'SkiErg', 'V-Squat Machine', 'Leg Curl / Extension Machine',
  'Incline Chest / Shoulder Press Machine', 'Chest / Shoulder Press Machine', 'Lat Pulldown / Row Machine',
  'Assisted Dip / Pull-up Machine', 'Ab Crunch / Torso Rotation Machine'] as const;

export const gymEquipment = [...freeGymEquipment, ...gymMachines, 'Machine'] as const;

function normalizeEquipmentName(name: string) {
  return name.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

const namedMachines = new Map(gymMachines.map(type => [normalizeEquipmentName(type), type]));
const machineAliases = new Map<string, typeof gymMachines[number]>([
  ['45 degree leg press', 'Leg Press'], ['sled leg press', 'Leg Press'], ['labtolo', 'Leg Press'], ['ferde labtolo', 'Leg Press'],
  ['vizszintes labtolo', 'Horizontal Leg Press'], ['leg extension machine', 'Leg Extension'], ['labnyujto', 'Leg Extension'],
  ['ulo labhajlito', 'Seated Leg Curl'], ['fekvo labhajlito', 'Lying Leg Curl'],
  ['lat pulldown machine', 'Lat Pulldown'], ['lehuzo', 'Lat Pulldown'], ['szeles lehuzo', 'Lat Pulldown'],
  ['cable row', 'Seated Cable Row'], ['seated row', 'Seated Row Machine'], ['csigas evezes', 'Seated Cable Row'],
  ['smith gep', 'Smith Machine'], ['mellnyomo gep', 'Chest Press'], ['pec fly machine', 'Pec Deck'],
  ['cable station', 'Cable'], ['csigas torony', 'Cable'], ['futopad', 'Treadmill'], ['evezogep', 'Rowing Machine'],
]);

type ListedEquipment = Exclude<typeof gymEquipment[number], 'Machine'>;

const equipmentSearchAliases: Partial<Record<ListedEquipment, readonly string[]>> = {
  Barbell: ['súlyzórúd', 'rúd'],
  Dumbbell: ['kézisúlyzó', 'kézi súlyzó'],
  Kettlebell: ['golyósúlyzó'],
  'Resistance Band': ['gumiszalag', 'erősítő gumi'],
  'Flat Bench': ['sík pad', 'fekvenyomó pad'],
  'Incline Bench': ['ferde pad'],
  'Adjustable Bench': ['állítható pad'],
  'Decline Bench': ['negatív pad'],
  'Weight Plate': ['súlytárcsa', 'tárcsa'],
  'Pull-up Bar': ['húzódzkodó rúd'],
  Cable: ['kábel', 'csigás gép', 'functional trainer'],
  'Leg Press': ['45 fokos lábtoló', '45 degree sled'],
  'Leg Extension': ['lábnyújtó gép', 'combfeszítő gép'],
  'V-Squat Machine': ['plate loaded v squat', 'power squat'],
  'Deadlift Platform': ['weightlifting platform', 'olympic lifting platform'],
  'Barbell Rack': ['vertical barbell storage'],
  'Weight Plate Tree': ['plate storage tree', 'bumper plate rack'],
  'Leg Curl / Extension Machine': ['seated leg curl leg extension'],
  'Chest / Shoulder Press Machine': ['selectorized chest press shoulder press'],
  'Lat Pulldown / Row Machine': ['diverging lat pulldown high row seated row'],
  'Assisted Dip / Pull-up Machine': ['assisted dip chin up'],
  'Ab Crunch / Torso Rotation Machine': ['abdominal crunch rotary torso'],
  'Back Extension Bench': ['45 degree back extension', 'roman chair'],
  'Preacher Bench': ['preacher curl utility seat'],
  'Hip Abduction Machine': ['hip abductor machine'],
  'Stair Climber': ['stairmaster'],
  'Step / Box': ['plyometric box', 'plyo box'],
  'Exercise Ball': ['stability ball', 'swiss ball'],
};

export function gymEquipmentLabel(type: string) {
  if (type === 'Leg Press') return 'Leg Press (45°)';
  if (type === 'Machine') return 'Unspecified machine';
  return type;
}

const equipmentChoices = [...gymMachines.map(type => ({ type, group: 'Machines' })),
  ...freeGymEquipment.map(type => ({ type, group: 'Other equipment' }))].map(choice => {
  const label = gymEquipmentLabel(choice.type);
  const aliases = [...machineAliases].filter(([, type]) => type === choice.type).map(([alias]) => alias);
  return { ...choice, label, search: [label, ...aliases, ...(equipmentSearchAliases[choice.type] ?? [])].map(normalizeEquipmentName) };
});

export function findGymEquipment(query: string) {
  const terms = normalizeEquipmentName(query).split(' ').filter(Boolean);
  return equipmentChoices.filter(choice => choice.search.some(label => terms.every(term => label.includes(term))));
}

export function gymEquipmentType(item: Pick<GymEquipment, 'type' | 'label'>) {
  if (item.type !== 'Machine' && item.type !== 'Cable') return item.type;
  const name = normalizeEquipmentName(item.label);
  return namedMachines.get(name) ?? machineAliases.get(name) ?? item.type;
}

const combinedStations: Partial<Record<ListedEquipment, readonly ListedEquipment[]>> = {
  'Leg Curl / Extension Machine': ['Seated Leg Curl', 'Leg Extension'],
  'Incline Chest / Shoulder Press Machine': ['Incline Chest Press', 'Shoulder Press Machine'],
  'Chest / Shoulder Press Machine': ['Chest Press', 'Shoulder Press Machine'],
  'Lat Pulldown / Row Machine': ['Lat Pulldown', 'High Row Machine', 'Seated Row Machine'],
  'Assisted Dip / Pull-up Machine': ['Assisted Pull-up Machine'],
  'Ab Crunch / Torso Rotation Machine': ['Ab Crunch Machine', 'Torso Rotation Machine'],
};

export function gymEquipmentByType(equipment: readonly Pick<GymEquipment, 'type' | 'label'>[]) {
  return new Set(equipment.flatMap(item => {
    const type = gymEquipmentType(item);
    return [type, ...(combinedStations[type as ListedEquipment] ?? [])];
  }));
}

export type ExerciseEquipmentNeeds = { equipment: string; requiredEquipment?: readonly string[] };

export function canPerformExercise(exercise: ExerciseEquipmentNeeds, available: ReadonlySet<string>) {
  const required = exercise.requiredEquipment ?? (exercise.equipment === 'Bodyweight' ? [] : [exercise.equipment]);
  return required.every(item => item !== 'Machine' && item !== 'Equipment unspecified' &&
    (available.has(item) || (item === 'Flat Bench' || item === 'Incline Bench') && available.has('Adjustable Bench')));
}

export type GymEquipment = { type: string; label: string; minKg?: number; maxKg?: number; stepKg?: number; comparisonKey?:string };
export type GymMachineScale = { equipment:string; key:string; minKg?:number; maxKg?:number; stepKg?:number };
export type GymProfile = { id: string; name: string; complete: boolean; archived: boolean; equipment: GymEquipment[] };
export type GymProfileSnapshot = Pick<GymProfile, 'name' | 'complete' | 'equipment'>;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid gym profile.');
  return value as Record<string, unknown>;
}

function label(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, 80) : '';
}

function weight(value: unknown, minimum: number) {
  if (value === '' || value === undefined) return undefined;
  const amount = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(amount) || amount < minimum || amount > 2000) throw new Error('Check the equipment weights.');
  return amount;
}

export function parseGymProfile(id: string, source: unknown): GymProfile {
  const item = record(source);
  const name = label(item.name);
  if (!uuid.test(id) || !name || !Array.isArray(item.equipment) || item.equipment.length > 50) {
    throw new Error('Enter a gym name and up to 50 pieces of equipment.');
  }
  const equipment = item.equipment.map(entry => {
    const value = record(entry);
    const type = gymEquipment.find(option => option === value.type);
    if (!type) throw new Error('Choose an equipment type for each item.');
    const minKg = weight(value.minKg, 0);
    const maxKg = weight(value.maxKg, 0);
    const stepKg = weight(value.stepKg, 0.01);
    if (minKg !== undefined && maxKg !== undefined && minKg > maxKg) throw new Error('Minimum weight exceeds maximum weight.');
    const comparisonKey=scaleKey(value.comparisonKey);
    if (comparisonKey && !(gymMachines as readonly string[]).includes(gymEquipmentType({type,label:label(value.label)}))) {
      throw new Error('A comparison ID can be added to a confirmed machine.');
    }
    return { type, label: label(value.label), minKg, maxKg, stepKg, ...(comparisonKey ? {comparisonKey} : {}) };
  });
  return { id, name, complete: item.complete === true, archived: item.archived === true, equipment };
}

function scaleKey(value:unknown):string|undefined {
  if (value===undefined || value===null || value==='') return undefined;
  if (typeof value!=='string' || !/^[a-z0-9][a-z0-9_.-]{0,47}$/i.test(value.trim())) throw new Error('Use a machine comparison ID of up to 48 letters, digits, dots or dashes.');
  return value.trim().toLowerCase();
}

export function readGymScales(input:unknown,equipment:readonly string[]):GymMachineScale[]|null {
  if (!Array.isArray(input) || input.length>50) return null;
  const known=new Set(equipment);
  const seen=new Set<string>();
  try {
    const rows:GymMachineScale[]=[];
    for (const item of input) {
      const row=record(item);
      if (typeof row.equipment!=='string' || !(gymMachines as readonly string[]).includes(row.equipment) ||
        !known.has(row.equipment) || seen.has(row.equipment)) return null;
      const key=scaleKey(row.key);
      const minKg=weight(row.minKg,0),maxKg=weight(row.maxKg,0),stepKg=weight(row.stepKg,0.01);
      if (!key || minKg!==undefined && maxKg!==undefined && minKg>maxKg) return null;
      seen.add(row.equipment);
      rows.push({equipment:row.equipment,key,...(minKg===undefined?{}:{minKg}),...(maxKg===undefined?{}:{maxKg}),...(stepKg===undefined?{}:{stepKg})});
    }
    return rows.sort((a,b)=>a.equipment.localeCompare(b.equipment));
  } catch {return null;}
}

export function gymScales(items:readonly GymEquipment[]):GymMachineScale[] {
  const machines=items.map(item=>({item,type:gymEquipmentType(item)}));
  return machines.flatMap(({item,type})=>{
    if (!item.comparisonKey || !(gymMachines as readonly string[]).includes(type) ||
      machines.filter(other=>other.type===type).length!==1) return [];
    return [{equipment:type,key:item.comparisonKey,...(item.minKg===undefined?{}:{minKg:item.minKg}),
      ...(item.maxKg===undefined?{}:{maxKg:item.maxKg}),...(item.stepKg===undefined?{}:{stepKg:item.stepKg})}];
  });
}

export function gymProfileSnapshot({ name, complete, equipment }: GymProfile): GymProfileSnapshot {
  return { name, complete, equipment };
}
