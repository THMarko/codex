import type { GroupDashboard, SharedGymProfile, TogetherGroup } from '../../../packages/user-sync/src/together';
import { gymProfileSnapshot, parseGymProfile, type GymProfileSnapshot } from '../../../packages/user-sync/src/gymProfile';
import { ApiError, uuid } from './http';
import type { Supabase } from './supabase';

export async function readTogether(db: Supabase): Promise<GroupDashboard> {
  return { groups: await db.rpc<TogetherGroup[]>('forth_read_groups', {}) };
}

async function verifier(token: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function changeTogether(db: Supabase, input: Record<string, unknown>, origin: string): Promise<GroupDashboard> {
  const { action } = input;
  const args: { p_action: unknown; p_group_id: string | null; p_name: string | null; p_invitation_id: string | null; p_verifier: string | null } = {
    p_action: action, p_group_id: null, p_name: null, p_invitation_id: null, p_verifier: null,
  };
  let link: string | undefined;
  if (action === 'create') {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 80) throw new ApiError(400, 'INVALID_GROUP_NAME', 'Enter a group name of up to 80 characters.');
    if (typeof input.groupId !== 'string' || !uuid.test(input.groupId)) {
      throw new ApiError(400, 'INVALID_GROUP', 'Open the group form again and try saving.');
    }
    args.p_group_id = input.groupId;
    args.p_name = name;
  } else if (action === 'accept' || action === 'decline') {
    if (typeof input.token !== 'string' || !/^[0-9a-f]{48}$/.test(input.token)) {
      throw new ApiError(400, 'INVALID_GROUP_INVITATION', 'Open a valid FORTH invitation link.');
    }
    args.p_verifier = await verifier(input.token);
  } else if (action === 'invite' || action === 'revoke' || action === 'leave') {
    if (typeof input.groupId !== 'string' || !uuid.test(input.groupId)) {
      throw new ApiError(400, 'INVALID_GROUP', 'Choose a FORTH group.');
    }
    args.p_group_id = input.groupId;
    if (action === 'invite') {
      const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, '0')).join('');
      args.p_invitation_id = crypto.randomUUID();
      args.p_verifier = await verifier(token);
      link = new URL('/together#invite=' + token, origin).href;
    } else if (action === 'revoke') {
      if (typeof input.invitationId !== 'string' || !uuid.test(input.invitationId)) {
        throw new ApiError(400, 'INVALID_GROUP_INVITATION', 'Choose an invitation.');
      }
      args.p_invitation_id = input.invitationId;
    }
  } else {
    throw new ApiError(400, 'INVALID_GROUP_ACTION', 'Choose a valid group action.');
  }
  const status = await db.rpc<'changed' | 'unchanged' | 'limit' | 'unavailable'>('forth_change_group', args);
  if (status === 'unavailable') throw new ApiError(404, 'GROUP_UNAVAILABLE', 'This group or invitation is unavailable.');
  if (status === 'limit') throw new ApiError(409, 'GROUP_INVITATION_LIMIT', 'Revoke an active invitation before creating another.');
  return { ...await readTogether(db), ...(link ? { invitationLink: link } : {}) };
}

export async function readWorkoutShares(db: Supabase, groupId: unknown) {
  if (typeof groupId !== 'string' || !uuid.test(groupId)) throw new ApiError(400, 'INVALID_GROUP', 'Choose a FORTH group.');
  return { summaries: await db.rpc<import('../../../packages/user-sync/src/together').SharedGymSummary[]>(
    'forth_read_workout_shares', { p_group_id: groupId }) };
}

export async function changeWorkoutShare(db: Supabase, data: Record<string, unknown>) {
  const { groupId, sessionId, share } = data;
  if (typeof groupId !== 'string' || !uuid.test(groupId) || typeof sessionId !== 'string' || !uuid.test(sessionId)
    || typeof share !== 'boolean') throw new ApiError(400, 'INVALID_WORKOUT_SHARE', 'Choose a group and a completed gym workout.');
  const applied = await db.rpc<boolean>('forth_change_workout_share',
    { p_group_id: groupId, p_session_id: sessionId, p_share: share });
  if (!applied) throw new ApiError(404, 'WORKOUT_SHARE_UNAVAILABLE', 'The workout or group is unavailable.');
  return readWorkoutShares(db, groupId);
}

export async function readGymProfileShares(db: Supabase, groupId: unknown) {
  if (typeof groupId !== 'string' || !uuid.test(groupId)) throw new ApiError(400, 'INVALID_GROUP', 'Choose a FORTH group.');
  const profiles = await db.rpc<SharedGymProfile[] | null>('forth_read_gym_profile_shares', { p_group_id: groupId });
  if (profiles === null) throw new ApiError(404, 'GROUP_UNAVAILABLE', 'This group is unavailable.');
  return { profiles };
}

export async function changeGymProfileShare(db: Supabase, data: Record<string, unknown>) {
  const { groupId, profileId, share } = data;
  if (typeof groupId !== 'string' || !uuid.test(groupId) ||
      typeof profileId !== 'string' || !uuid.test(profileId) || typeof share !== 'boolean') {
    throw new ApiError(400, 'INVALID_GYM_SHARE', 'Choose a group and a gym profile.');
  }
  let snapshot: GymProfileSnapshot | null = null;
  if (share) {
    try {
      const profile = parseGymProfile(profileId, data.profile);
      if (profile.archived) throw new Error('Choose a gym that is active.');
      snapshot = gymProfileSnapshot(profile);
    } catch (error) {
      throw new ApiError(400, 'INVALID_GYM_SHARE', error instanceof Error ? error.message : 'Choose a valid gym profile.');
    }
  }
  const changed = await db.rpc<boolean>('forth_change_gym_profile_share', {
    p_group_id: groupId, p_profile_id: profileId, p_profile: snapshot,
  });
  if (!changed) throw new ApiError(404, 'GROUP_UNAVAILABLE', 'This group is unavailable.');
  return readGymProfileShares(db, groupId);
}
