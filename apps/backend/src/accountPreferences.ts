import { isRevision } from '../../../packages/user-sync/src/contract';
import { readTrainingPreferences } from '../../../packages/user-sync/src/trainingPreferences';
import { timeZoneName, type AccountPreferences } from '../../../packages/user-sync/src/workoutSession';
import { ApiError } from './http';
import type { Supabase } from './supabase';

type PreferencesRow = { time_zone: string; revision: number; training?: unknown };

function preferencesFromRow(fallback: string, row?: PreferencesRow | null): AccountPreferences {
  return row?.revision ? { timeZone: row.time_zone, revision: row.revision,
    training: readTrainingPreferences(row.training) } : { timeZone: fallback, revision: 0, training: null };
}

export async function readAccountPreferences(db: Supabase, fallback: string): Promise<AccountPreferences> {
  const [row] = await db.data<PreferencesRow[]>('user_preferences?select=time_zone,revision,training&limit=1');
  return preferencesFromRow(fallback, row);
}

export async function saveAccountPreferences(db: Supabase, fallback: string, input: Record<string, unknown>) {
  if (!isRevision(input.revision) || input.revision >= 2_147_483_647) {
    throw new ApiError(400, 'INVALID_PREFERENCES', 'Reload your account preferences and try again.');
  }
  type Result = { status: 'applied' | 'review'; row: PreferencesRow | null };
  let result: Result;
  if ('training' in input) {
    const training = readTrainingPreferences(input.training);
    if (!training) throw new ApiError(400, 'INVALID_PREFERENCES', 'Choose supported training preferences.');
    result = await db.rpc<Result>('forth_set_training_preferences', {
      p_expected_revision: input.revision, p_time_zone: fallback, p_training: training,
    });
  } else {
    const zone = timeZoneName(input.timeZone);
    if (!zone) throw new ApiError(400, 'INVALID_PREFERENCES', 'Choose a valid time zone.');
    result = await db.rpc<Result>('forth_set_time_zone', { p_expected_revision: input.revision, p_time_zone: zone });
  }
  return { status: result.status, preferences: preferencesFromRow(fallback, result.row) };
}
