import { growthLeaguePolicy, growthScore, leagueWindow, rankGrowthLeague } from '../../../packages/engine-core/src/growthLeague';
import { isRevision } from '../../../packages/user-sync/src/contract';
import { sharedProgramDraft, type GroupAsset, type LeagueBoard, type LeagueEntry } from '../../../packages/user-sync/src/togetherPrograms';
import { workoutDraft } from '../../../packages/user-sync/src/workoutSession';
import exerciseCatalog from '../../../src/training/exercises/exercise-catalog.json';
import { ApiError, uuid } from './http';
import type { Supabase } from './supabase';

const catalog = new Set(exerciseCatalog.exercises.map(item => item.id));
type StoredSession = {
  id: string; revision: number; status: string; started_at: string; finished_at: string; time_zone: string;
  gym_workout: unknown; gym_sets: unknown; gym_adjustments: unknown; gym_finish: unknown;
};
type MemberEvidence = {
  userId: string; epoch: string; name: string; preferences: LeagueBoard['preferences'];
  commitment: { weekly: number; goal: number; revision: number } | null;
  baseline: StoredSession[]; work: StoredSession[];
};

function groupId(value: unknown) {
  if (typeof value !== 'string' || !uuid.test(value)) throw new ApiError(400, 'INVALID_GROUP', 'Choose a FORTH group.');
  return value.toLowerCase();
}

export async function readGroupAssets(db: Supabase, group: unknown) {
  return { assets: await db.rpc<GroupAsset[]>('forth_read_group_assets', { p_group_id: groupId(group) }) };
}

export async function changeGroupAsset(db: Supabase, input: Record<string, unknown>) {
  const group = groupId(input.groupId);
  const { action, asset, revision, kind, baseSelection } = input;
  if (typeof asset !== 'string' || !uuid.test(asset) || !isRevision(revision) || revision > 100 ||
    (action !== 'publish' && action !== 'revoke' && action !== 'accept' && action !== 'activate' && action !== 'copy')
    || (action === 'activate' && (!isRevision(baseSelection) || baseSelection >= 2147483647))) {
    throw new ApiError(400, 'INVALID_GROUP_ASSET', 'Choose a valid shared program or template.');
  }
  let draft = null;
  if (action === 'publish') {
    if (kind !== 'program' && kind !== 'template') throw new ApiError(400, 'INVALID_GROUP_ASSET', 'Choose a program or template.');
    try { draft = sharedProgramDraft(input.draft, kind, asset.toLowerCase(), catalog); }
    catch (error) { throw new ApiError(400, 'INVALID_GROUP_ASSET', (error as Error).message); }
  }
  const result = await db.rpc<{ status: string; draft?: GroupAsset['draft'] }>('forth_change_group_asset', {
    p_group_id: group, p_asset: asset, p_revision: revision, p_action: action, p_kind: draft ? kind : null,
    p_draft: draft, p_base_selection: action === 'activate' ? baseSelection : null,
  });
  if (result.status === 'unavailable' || result.status === 'missing') throw new ApiError(404, 'GROUP_ASSET_UNAVAILABLE', 'This shared version is unavailable.');
  if (result.status === 'active') throw new ApiError(409, 'ACTIVE_WORKOUT', 'Finish or discard your active workout before setting a new rotation.');
  if (result.status === 'conflict') throw new ApiError(409, 'GROUP_VERSION_CHANGED', 'The version or rotation changed. Reload and review it.');
  if (result.status === 'limit') throw new ApiError(409, 'GROUP_ASSET_LIMIT', 'This group or account has reached its program limit.');
  if (result.status !== 'saved') throw new ApiError(400, 'INVALID_GROUP_ASSET', 'This shared change could not be saved.');
  return { ...await readGroupAssets(db, group), ...(result.draft ? { draft: result.draft } : {}) };
}

function leagueDraft(rows: StoredSession[]) {
  return rows.flatMap(row => {
    const draft = workoutDraft({
      id: row.id, startedAt: new Date(row.started_at).toISOString(), finishedAt: new Date(row.finished_at).toISOString(),
      status: row.status, timeZone: row.time_zone, title: 'Gym workout', notes: '',
      gymWorkout: row.gym_workout, gymSets: row.gym_sets ?? undefined, gymAdjustments: row.gym_adjustments ?? undefined,
      gymFinish: row.gym_finish ?? undefined,
    });
    return draft ?? [];
  });
}

async function fingerprint(member: MemberEvidence, score: Pick<LeagueEntry, 'status' | 'score' | 'components'>) {
  const input = JSON.stringify({
    commitment: member.commitment, baseline: member.baseline.map(row => [row.id, row.revision]),
    work: member.work.map(row => [row.id, row.revision]), score,
  });
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function readGrowthLeague(db: Supabase, group: unknown, period: unknown, past: boolean): Promise<LeagueBoard> {
  const id = groupId(group);
  if (period !== 'week' && period !== 'month') throw new ApiError(400, 'INVALID_LEAGUE_PERIOD', 'Choose a week or month.');
  const now = new Date().toISOString();
  const window = leagueWindow(now, period, past);
  const evidence = await db.rpc<{ asOf: string; members: MemberEvidence[] }>('forth_read_league_evidence', {
    p_group_id: id, p_from: window.baselineFrom, p_start: window.starts, p_end: window.endsBefore,
  });
  const scores = await Promise.all(evidence.members.map(async member => {
    const result = member.commitment ? growthScore(leagueDraft(member.baseline), leagueDraft(member.work), member.commitment, window)
      : { status: 'Calibrating' as const };
    return { userId: member.userId, epoch: member.epoch, result, fingerprint: await fingerprint(member, result) };
  }));
  const entries = scores.length ? await db.rpc<Omit<LeagueEntry, 'rank'>[]>('forth_publish_league_board', {
    p_group_id: id, p_period: period, p_start: window.starts, p_formula: growthLeaguePolicy.version,
    p_evaluated: evidence.asOf, p_scores: scores,
  }) : [];
  return {
    starts: window.starts, endsBefore: window.endsBefore, ongoing: !past, version: growthLeaguePolicy.version,
    entries: rankGrowthLeague(entries), preferences: evidence.members.find(member => member.userId === db.owner)?.preferences ?? null,
  };
}

export async function changeGrowthLeague(db: Supabase, input: Record<string, unknown>) {
  const id = groupId(input.groupId);
  const { enabled, weekly, goal } = input;
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (typeof enabled !== 'boolean' || (enabled && (!name || name.length > 40 || !isRevision(weekly) || weekly < 1 || weekly > 5
    || !isRevision(goal) || goal < 1 || goal > 20))) {
    throw new ApiError(400, 'INVALID_LEAGUE_COMMITMENT', 'Choose a display name, a weekly commitment and a progress goal.');
  }
  const saved = await db.rpc<boolean>('forth_change_league_membership', {
    p_group_id: id, p_enabled: enabled, p_name: enabled ? name : null, p_weekly: enabled ? weekly : null, p_goal: enabled ? goal : null,
  });
  if (!saved) throw new ApiError(409, 'LEAGUE_UNAVAILABLE', 'This league is unavailable or has reached its participant limit.');
  return { saved };
}
