import type { GymGoal, Level, RepRange } from './contracts';

export const engineVersion = 'gym-1.0.0' as const;
export const schemaVersion = 1;
const active = {
  version: 'gym-policy-1',
  exerciseCount: [6, 7, 8] as const,
  workingSets: [2, 3, 4] as const,
  defaultReps: [5, 20] as RepRange,
  roleWeights: [1, 0.5, 0.25] as const,
  volume: { BEGINNER: [6, 4, 8], INTERMEDIATE: [9, 6, 12], ADVANCED: [12, 8, 16] } as Record<Level, readonly [number, number, number]>,
  goalMultiplier: { HYPERTROPHY: 1.1, STRENGTH: 1, WEIGHT_MANAGEMENT: 0.95, ENDURANCE: 0.95, ATHLETICISM: 1, GENERAL_FITNESS: 1 } as Record<GymGoal, number>,
  repGoals: { HYPERTROPHY: [[8,12],[10,15]], STRENGTH: [[5,8],[8,12]], WEIGHT_MANAGEMENT: [[8,12],[10,15]],
    ENDURANCE: [[12,15],[12,20]], ATHLETICISM: [[5,10],[8,15]], GENERAL_FITNESS: [[8,12],[10,15]] } as Record<GymGoal, readonly [RepRange, RepRange]>,
  priorityBonus: 0.15, machineTarget: 0.8, preferencePrior: [2,4] as const,
  shortlist: 12, beam: 32, nodeBudget: 10_000,
  time: [45,120,60] as const, redundant: [0.65,0.35] as const,
  marginal: [0.30,0.20,0.18,0.15,0.10,0.07,0.12] as const,
  objective: [0.30,0.20,0.15,0.12,0.10,0.08,0.05,0.10] as const,
  continuity: [1,0.6,0.3] as const, muscleScore: [0.60,0.40] as const, repScore: [0.7,0.3] as const,
  adaptation: { loadReps: [5,12] as const, epley: 30, baselineSize: 3, minQuality: 0.8, minimumSets: 2,
    improvement: 0.02, maxJump: 0.05, plateau: 0.01, decline: 0.05, blockDays: 7, lighterFactor: 0.75,
    trendSessions: 4, overlap: 0.30, sharedSets: 2 },
  skill: { weights: [0.5,0.3,0.2] as const, evidenceScale: [80,40,40] as const, confidenceScale: [12,8] as const,
    confidence: 0.8, minimumExposure: 2, intermediate: [24,12,8,0.75] as const, advanced: [80,40,24,1.55] as const },
  swap: { weights: [0.35,0.20,0.15,0.10,0.10,0.10] as const, recommendation: [0.50,0.60] as const,
    repeat: [3,6] as const, relatedPattern: 0.6, alternateEquipment: 0.7, reliableTimes: 3 },
  novelty: { days: 28, maximum: 1, fraction: 0.20, maxFitLoss: 0.10 },
};
const comparison = { ...active, version: 'gym-policy-1-compact', exerciseCount: [6,6,8] as const };
const monitored = { ...active, version: 'gym-policy-2', adaptation: { ...active.adaptation, plateauWindow: 14 } };
export const gymPolicies = Object.freeze([monitored.version, active.version, comparison.version]);
export type GymPolicy = (typeof active | typeof comparison) & { adaptation: typeof active.adaptation & { plateauWindow?:number } };
export function gymPolicy(version = monitored.version): GymPolicy {
  if (version === monitored.version) return monitored;
  if (version === active.version) return active;
  if (version === comparison.version) return comparison;
  throw new RangeError('Unsupported gym policy.');
}

type Group = 'input' | 'tunable' | 'derived' | 'output';
type Parameter = { id: string; group: Group; contract: string; default?: unknown; formula?: string;
  consumer: string; provenance: string; paramVersion: string; hard: boolean; decision: boolean };

export const PARAMETER_REGISTRY: readonly Parameter[] = [
  ...Object.entries(monitored).filter(([key]) => key !== 'version').flatMap(([id, value]) => {
    const entries = value && typeof value === 'object' && !Array.isArray(value) &&
      ['adaptation','skill','swap','novelty'].includes(id) ? Object.entries(value).map(([key, setting]) => [id + '.' + key, setting] as const) : [[id, value] as const];
    return entries.map(([key, setting]) => ({ id: key, group: 'tunable' as const, contract: Array.isArray(setting) ? 'finite tuple' :
      typeof setting === 'number' ? 'finite nonnegative number' : 'closed numeric map', default: setting, consumer: id,
      provenance: 'Gym master specification', paramVersion: monitored.version,
      hard: ['nodeBudget','workingSets','defaultReps','volume','adaptation.maxJump'].includes(key), decision: true }));
  }),
  ...Object.entries({ userId:'owner scope', date:'local calendar date', cutoff:'UTC timestamp', id:'plan identifier', seed:'safe integer',
    catalogVersion:'version', configVersion:'version', mode:'training mode', intent:'plan day or custom', profile:'validated gym profile',
    target:'muscle set', equipment:'confirmed capability set', catalog:'exercise records', actuals:'versioned evidence',
    future:'plan records', routine:'prior plan', preferences:'deduplicated user actions', openDates:'local days' }).map(([id, contract]) =>
    ({ id, group:'input' as const, contract, consumer:'planner', provenance:'GymInput', paramVersion:monitored.version, hard:true, decision:true })),
  ...Object.entries({ muscleExposure:'sum(verified sets × catalog coefficients)', targetVolume:'clamp(round(base × goal × priority))',
    repFit:'mean(range intersection/union × weight + goal fit)', machineRatio:'machines / (machines + free weights)',
    preference:'(prior + choices) / (prior count + choices + declines)', performance:'median(Epley estimates or same-load repetitions)',
    plateauTarget:'four recent comparable below-target workouts across at least two weeks -> reduce prescribed working sets by one',
    coverage:'known comparable / confirmed working sets', trend:'(recent median − early median)/early median', muscleLevel:'confidence-weighted evidence',
    swapRank:'weighted similarity, pattern, goal, equipment, history and preference', utility:'weighted coverage, goals, continuity, ratio, efficiency and redundancy' }).map(([id, formula]) =>
    ({ id, group:'derived' as const, contract:'finite ratio, count or nullable evidence', formula, consumer:'planning and adaptation',
      provenance:'Gym master specification', paramVersion:monitored.version, hard:false, decision:true })),
  { id:'movementQuality', group:'derived', contract:'counts with nullable 0–1 pair redundancy', formula:'classified movements and max weighted pair similarity',
    consumer:'independent diagnostics', provenance:'Gym master specification', paramVersion:monitored.version, hard:false, decision:false },
  ...['plan','diagnostics','status','engineVersion','schemaVersion'].map(id => ({ id, group:'output' as const, contract:'GymResult',
    consumer:'Training or Engine Lab', provenance:'engine evaluation', paramVersion:monitored.version, hard:false, decision:false })),
];
export function parameterCounts() {
  const counts = Object.fromEntries(['input','tunable','derived','output'].map(group =>
    ['N_' + group, PARAMETER_REGISTRY.filter(parameter => parameter.group === group).length]));
  return { ...counts, N_decision: PARAMETER_REGISTRY.filter(parameter => parameter.decision).length, N_total: PARAMETER_REGISTRY.length };
}
