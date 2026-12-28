import { compareText, dayNumber, utcTime } from './dates';
import type { GuardResult } from './recovery';
import type { ScheduleIssue } from './scheduler';

type SessionRevision = {
  id: string;
  date: string;
  programKey: string;
  pinned?: boolean;
  completed?: boolean;
  keySession?: boolean;
};

export type RevisionInput = {
  mode: 'AUTOMATIC' | 'GUIDED' | 'MANUAL';
  localToday: string;
  cutoff: string;
  guard: GuardResult['state'];
  actualBaseId: string | null;
  expectedBaseId: string | null;
  current: readonly SessionRevision[];
  proposed: readonly SessionRevision[];
  approved: readonly SessionRevision[];
  constraintIssues: readonly ScheduleIssue[];
  policy?: { allowSingleNonKeyMove: boolean; lastAutoMoveAt?: string };
};

type RevisionDecision = {
  classification: 'BLOCK' | 'REVIEW' | 'AUTO' | 'NO_CHANGE';
  reason: string;
  changedSessionIds: string[];
  requiresApproval: boolean;
};

export function classifyEngineChange(input: {
  enabled: boolean; valid: boolean; guarded: boolean; minor: boolean; explicitAuto: boolean;
  authority: 'Manual' | 'Assisted' | 'Adaptive';
}) {
  if (!input.enabled || !input.valid) return 'BLOCK' as const;
  if (!input.guarded && input.minor && input.explicitAuto && input.authority === 'Adaptive') return 'AUTO' as const;
  return 'REVIEW' as const;
}

function snapshot(sessions: readonly SessionRevision[]) {
  const index = new Map<string, SessionRevision>();
  for (const session of sessions) {
    dayNumber(session.date);
    if (!session.id || !session.programKey || index.has(session.id)) throw new RangeError('Invalid revision session');
    index.set(session.id, session);
  }
  return index;
}

// Produces a classification only. Publishing requires a fresh validated base and a transactional caller.
export function classifyRevision(input: RevisionInput): RevisionDecision {
  const today = dayNumber(input.localToday);
  const cutoff = utcTime(input.cutoff);
  const current = snapshot(input.current);
  const proposed = snapshot(input.proposed);
  const changedSessionIds = [...new Set([...current.keys(), ...proposed.keys()])].sort(compareText).filter(id => {
    const before = current.get(id);
    const after = proposed.get(id);
    return !before || !after || before.date !== after.date || before.programKey !== after.programKey
      || Boolean(before.pinned) !== Boolean(after.pinned) || Boolean(before.completed) !== Boolean(after.completed)
      || Boolean(before.keySession) !== Boolean(after.keySession);
  });
  const result = (classification: RevisionDecision['classification'], reason: string): RevisionDecision =>
    ({ classification, reason, changedSessionIds, requiresApproval: classification === 'REVIEW' });

  if (input.guard === 'STOP_REVIEW') return result('BLOCK', 'RECOVERY_RESTRICTION');
  if (input.actualBaseId !== input.expectedBaseId) return result('BLOCK', 'STALE_REVISION');
  if (input.constraintIssues.length) return result('BLOCK', 'INVALID_CANDIDATE');
  if (!changedSessionIds.length) return result('NO_CHANGE', 'UNCHANGED');
  for (const id of changedSessionIds) {
    const before = current.get(id);
    const after = proposed.get(id);
    if (before?.pinned || before?.completed || (before && dayNumber(before.date) <= today)
      || after?.completed || (after && dayNumber(after.date) <= today)) return result('BLOCK', 'IMMUTABLE_SESSION');
  }
  if (input.actualBaseId === null) return result('REVIEW', 'FIRST_PLAN');
  if (classifyEngineChange({ enabled: true, valid: true, guarded: input.guard !== 'NO_EXTRA_CAUTION',
    minor: changedSessionIds.length === 1, explicitAuto: input.policy?.allowSingleNonKeyMove === true,
    authority: input.mode === 'MANUAL' ? 'Manual' : 'Adaptive' }) !== 'AUTO') return result('REVIEW', 'APPROVAL_REQUIRED');

  const id = changedSessionIds[0];
  const approved = snapshot(input.approved).get(id);
  const before = current.get(id);
  const after = proposed.get(id);
  const lastMove = input.policy?.lastAutoMoveAt === undefined ? -Infinity : utcTime(input.policy.lastAutoMoveAt);
  if (!before || !after || !approved || approved.pinned || approved.completed || approved.keySession
    || before.keySession || after.keySession || after.pinned || before.programKey !== after.programKey
    || approved.programKey !== after.programKey || before.date === after.date
    || Math.abs(dayNumber(after.date) - dayNumber(before.date)) > 1
    || Math.abs(dayNumber(after.date) - dayNumber(approved.date)) > 1
    || cutoff - lastMove < 48 * 60 * 60 * 1000) return result('REVIEW', 'OUTSIDE_AUTO_POLICY');
  return result('AUTO', 'VALIDATED_SINGLE_DATE_MOVE');
}

export function assessCompletion(input: {
  cutoff: string;
  dueDayEndsAt: string;
  coverage: 'CONFIRMED' | 'UNKNOWN' | 'RESTRICTED';
  explicitStatus?: 'DONE_MANUAL' | 'MISSED_CONFIRMED' | 'EXEMPT';
  matched?: boolean;
}) {
  const graceMs = 24 * 60 * 60 * 1000;
  const now = utcTime(input.cutoff);
  const due = utcTime(input.dueDayEndsAt);
  if (input.matched) return 'DONE_MATCHED';
  if (input.explicitStatus) return input.explicitStatus;
  if (now < due + graceMs) return 'PENDING';
  if (input.coverage !== 'CONFIRMED') return 'UNKNOWN';
  return 'UNKNOWN_NEEDS_CONFIRMATION';
}
