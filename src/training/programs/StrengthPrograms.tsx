import { useEffect, useRef, useState } from 'react';
import { uuid } from '../../../packages/user-sync/src/contract';
import { parseProgramChange, parseProgramDraft, type PlannedExercise, type PlannedSets, type ProgramChange,
  type ProgramDraft, type ProgramVersion, type StrengthRotation } from '../../../packages/user-sync/src/strengthProgram';
import { AccountError } from '../../account/api';
import { newProgramDay, ProgramEditor } from './ProgramEditor';
import { readPrograms, readRotation, saveProgram } from './programApi';
import './program-builder.css';

function cached(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
}

function cachedDraft(key: string): ProgramChange | null {
  const change = cached(key) as ProgramChange | null;
  if (!change || !uuid.test(change.programId) || !uuid.test(change.operationId) || !Number.isSafeInteger(change.baseRevision) ||
    change.baseRevision < 0 || typeof change.draft?.name !== 'string' || !Array.isArray(change.draft.days) ||
    !change.draft.days.every(day => day && typeof day.id === 'string' && typeof day.name === 'string' && Array.isArray(day.exercises) &&
      day.exercises.every(exercise => exercise && typeof exercise.id === 'string' && typeof exercise.name === 'string' &&
        Array.isArray(exercise.sets) && exercise.sets.every(group => group && typeof group.id === 'string')))) return null;
  return change;
}

function cachedVersions(key: string): ProgramVersion[] {
  const value = cached(key);
  if (!Array.isArray(value)) return [];
  return value.flatMap(version => {
    try {
      return uuid.test(version.programId) && Number.isSafeInteger(version.revision) && version.revision > 0 &&
        typeof version.savedAt === 'string' ? [{ ...version, draft: parseProgramDraft(version.draft) }] : [];
    } catch { return []; }
  });
}

function setTarget(exercise: PlannedExercise, group: PlannedSets) {
  const target = exercise.measurement === 'Duration' ? group.minimum + ' sec' : exercise.measurement === 'Distance'
    ? group.minimum + ' m' : (group.maximum !== undefined && group.maximum !== group.minimum
      ? group.minimum + '–' + group.maximum : group.minimum) + ' reps';
  const load = group.loadKg === undefined ? '' : ' · ' + group.loadKg + ' kg' +
    (exercise.measurement === 'Assistance + reps' ? ' assistance' : '');
  return `${group.count} × ${target}${load} · ${group.restSeconds} sec rest`;
}

function ProgramSummary({ draft }: { draft: ProgramDraft }) {
  return <ol className="program-summary">
    {draft.days.map(day => <li key={day.id}>
      <h4>{day.name}</h4>
      <ol>
        {day.exercises.map(exercise => <li key={exercise.id}>
          <strong>{exercise.name}</strong> <small>· {exercise.equipment} · {exercise.priority}</small>
          <ul>{exercise.sets.map(group => <li key={group.id}>{group.type} · {setTarget(exercise, group)}</li>)}</ul>
        </li>)}
      </ol>
    </li>)}
  </ol>;
}

function VersionHistory({ owner, programId, latest }: { owner: string; programId: string; latest: number }) {
  const [history, setHistory] = useState<ProgramVersion[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    void readPrograms(owner, signal, programId).then(versions => {
      if (!controller.signal.aborted) setHistory(versions.filter(version => version.revision < latest));
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [owner, programId, latest, attempt]);
  if (error) return <button type="button" className="goal-add" onClick={() => {
    setError(false); setAttempt(value => value + 1);
  }}>Retry loading version history</button>;
  if (!history) return <p role="status">Loading version history…</p>;
  if (!history.length) return <p>No earlier versions available.</p>;
  const version = history.find(item => item.revision === selected) ?? history[0];
  return <div className="program-history">
    <label>Earlier version<select value={version.revision} onChange={event => setSelected(Number(event.target.value))}>
      {history.map(item => <option key={item.revision} value={item.revision}>
        Version {item.revision} · {new Date(item.savedAt).toLocaleString()}
      </option>)}
    </select></label>
    <h4>{version.draft.name}</h4>
    <ProgramSummary draft={version.draft} />
  </div>;
}

function SavedProgram({ version, owner, edit, activate, active, selecting }: {
  version: ProgramVersion; owner: string | null; edit?: () => void; activate?: () => void; active: boolean; selecting: boolean;
}) {
  const [history, setHistory] = useState(false);
  return <details className="program-saved">
    <summary>{version.draft.name} <small>· Version {version.revision} · {version.draft.days.length} {version.draft.days.length === 1 ? 'day' : 'days'}</small></summary>
    <div className="strength-actions">
      {active ? <span>Active version</span> : activate && <button type="button" className="goal-add"
        disabled={selecting} onClick={activate}>Use this version in rotation</button>}
      {edit && <button type="button" className="goal-add" onClick={edit}>Edit program</button>}
      {owner && version.revision > 1 && <button type="button" className="goal-add" aria-expanded={history}
        onClick={() => setHistory(!history)}>{history ? 'Hide version history' : 'View version history'}</button>}
    </div>
    <ProgramSummary draft={version.draft} />
    {history && owner && <VersionHistory owner={owner} programId={version.programId} latest={version.revision} />}
  </details>;
}

export default function StrengthPrograms({ owner, readOnly, startWorkout, starting, recentRotationAdvance }: {
  owner: string | null; readOnly: boolean; startWorkout?: (rotation: StrengthRotation) => void; starting: boolean;
  recentRotationAdvance?: string;
}) {
  const prefix = 'forth.program-builder.v1.' + (owner ?? 'development');
  const draftKey = prefix + '.draft';
  const versionsKey = prefix + '.versions';
  const rotationKey = prefix + '.rotation';
  const [draft, setDraft] = useState(() => cachedDraft(draftKey));
  const [versions, setVersions] = useState(() => cachedVersions(versionsKey));
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState<AbortController | null>(null);
  const [feedback, setFeedback] = useState('');
  const [conflict, setConflict] = useState(false);
  const [draftStorageFailed, setDraftStorageFailed] = useState(false);
  const [cacheFailed, setCacheFailed] = useState(false);
  const [rotation, setRotation] = useState<StrengthRotation | null>(() => {
    const stored = cached(rotationKey) as StrengthRotation | null;
    if (!stored) return null;
    try { return { ...stored, program: { ...stored.program, draft: parseProgramDraft(stored.program.draft) } }; }
    catch { return null; }
  });
  const [rotationReady, setRotationReady] = useState(false);
  const [rotationFeedback, setRotationFeedback] = useState('');
  const [rotationAttempt, setRotationAttempt] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const selectionRequest = useRef<AbortController | null>(null);
  const nextDay = rotation?.program.draft.days.find(day => day.id.toLowerCase() === rotation.nextDayId);

  useEffect(() => () => saving?.abort(), [saving]);
  useEffect(() => () => selectionRequest.current?.abort(), []);
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    setRotationReady(false);
    void readRotation(owner, AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)])).then(result => {
      if (controller.signal.aborted) return;
      setRotation(result);
      setRotationReady(true);
      setRotationFeedback('');
    }).catch(() => {
      if (!controller.signal.aborted) setRotationFeedback('FORTH could not refresh your active rotation.');
    });
    return () => controller.abort();
  }, [owner, rotationAttempt, recentRotationAdvance]);

  useEffect(() => {
    if (!rotationReady) return;
    try {
      if (rotation) localStorage.setItem(rotationKey, JSON.stringify(rotation));
      else localStorage.removeItem(rotationKey);
    } catch { setRotationFeedback('FORTH could not update the offline copy of your rotation.'); }
  }, [rotation, rotationKey, rotationReady]);

  async function activate(version: ProgramVersion) {
    if (!owner || !rotationReady || selectionRequest.current || readOnly) return;
    const controller = new AbortController();
    selectionRequest.current = controller;
    setSelecting(true);
    setRotationFeedback('');
    try {
      const selected = await readRotation(owner, AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        { programId: version.programId, programRevision: version.revision, baseSelection: rotation?.selectionRevision ?? 0 });
      if (!controller.signal.aborted) setRotation(selected);
    } catch (error) {
      if (controller.signal.aborted) return;
      setRotationFeedback(error instanceof AccountError ? error.message : 'FORTH could not confirm your program selection.');
      setRotationReady(false);
    } finally {
      selectionRequest.current = null;
      if (!controller.signal.aborted) setSelecting(false);
    }
  }

  useEffect(() => {
    if (!owner || !expanded) return;
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    void readPrograms(owner, AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)])).then(result => {
      if (!controller.signal.aborted) setVersions(current => {
        const latest = new Map(current.map(version => [version.programId, version]));
        for (const version of result) {
          if ((latest.get(version.programId)?.revision ?? 0) <= version.revision) latest.set(version.programId, version);
        }
        return [...latest.values()].sort((left, right) => right.savedAt.localeCompare(left.savedAt));
      });
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [owner, expanded, attempt]);

  useEffect(() => {
    if (!versions.length) return;
    try { localStorage.setItem(versionsKey, JSON.stringify(versions)); setCacheFailed(false); }
    catch { setCacheFailed(true); }
  }, [versions, versionsKey]);

  function storeDraft(next: ProgramChange | null) {
    setDraft(next);
    try {
      if (next) localStorage.setItem(draftKey, JSON.stringify(next));
      else localStorage.removeItem(draftKey);
      setDraftStorageFailed(false);
    } catch { setDraftStorageFailed(true); }
  }

  function openEditor(version?: ProgramVersion) {
    storeDraft({ programId: version?.programId ?? crypto.randomUUID(), operationId: crypto.randomUUID(),
      baseRevision: version?.revision ?? 0, draft: version?.draft ?? { name: '', days: [newProgramDay()] } });
    setFeedback('');
    setConflict(false);
    setEditing(true);
  }

  async function save() {
    if (!draft || saving || readOnly) return;
    let change: ProgramChange;
    try { change = parseProgramChange(draft); }
    catch (error) { setFeedback((error as Error).message); return; }
    if (!owner) { setFeedback('Draft saved in this browser. Sign in through FORTH to save a program to your account.'); return; }
    const controller = new AbortController();
    setSaving(controller);
    setFeedback('');
    try {
      const version = await saveProgram(owner, change, AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]));
      if (controller.signal.aborted) return;
      setVersions(current => {
        if (current.some(item => item.programId === version.programId && item.revision > version.revision)) return current;
        return [version, ...current.filter(item => item.programId !== version.programId)];
      });
      storeDraft(null);
      setEditing(false);
      setRemoving(false);
      setConflict(false);
      setFeedback(`Saved ${version.draft.name}, version ${version.revision}.`);
    } catch (error) {
      if (controller.signal.aborted) return;
      const stale = error instanceof AccountError && error.code === 'PROGRAM_CONFLICT';
      setConflict(stale);
      if (stale) setAttempt(value => value + 1);
      setFeedback(error instanceof AccountError ? error.message : 'FORTH could not confirm the save. You can retry from this draft.');
    } finally { if (!controller.signal.aborted) setSaving(null); }
  }

  return <section className="card strength-programs">
    {rotation && nextDay && <div className="program-next">
      <h2>Next strength workout</h2>
      <strong>{nextDay.name}</strong>
      <small>{rotation.program.draft.name} · Version {rotation.program.revision} · {nextDay.exercises.length} {nextDay.exercises.length === 1 ? 'exercise' : 'exercises'}</small>
      {startWorkout && <button type="button" className="goal-add" disabled={starting} onClick={() => startWorkout(rotation)}>
        {starting ? 'Saving workout…' : 'Start workout'}
      </button>}
    </div>}
    {rotationFeedback && <p role="status">{rotationFeedback} {!rotationReady && <button type="button" className="goal-add"
      onClick={() => { setRotationFeedback(''); setRotationAttempt(value => value + 1); }}>Refresh rotation</button>}</p>}
    <details onToggle={event => { if (event.target === event.currentTarget) setExpanded(event.currentTarget.open); }}>
      <summary>Strength programs</summary>
      {expanded && <div className="program-panel">
        {!owner && <p>Drafts stay in this browser. Sign in to save programs to your account.</p>}
        {owner && loading && <p role="status">Checking for saved programs…</p>}
        {failed && <p role="status">FORTH could not refresh your programs. <button type="button" className="goal-add"
          onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
        {draftStorageFailed && <p role="alert">FORTH could not update the draft stored in this browser.</p>}
        {cacheFailed && <p role="alert">FORTH could not update the offline program list.</p>}
        {!readOnly && !draft && <button type="button" className="goal-add" onClick={() => openEditor()}>New program</button>}
        {!readOnly && draft && <div className="strength-actions">
          <button type="button" className="goal-add" disabled={!!saving} onClick={() => {
            setEditing(!editing); setRemoving(false);
          }}>{editing ? 'Close editor' : 'Resume draft'}</button>
          {!removing && <button type="button" className="goal-add" disabled={!!saving}
            onClick={() => setRemoving(true)}>Discard draft</button>}
          {removing && <>
            <button type="button" className="goal-add" disabled={!!saving} onClick={() => {
              storeDraft(null); setEditing(false); setRemoving(false); setFeedback(''); setConflict(false);
            }}>Confirm discard</button>
            <button type="button" className="goal-add" onClick={() => setRemoving(false)}>Keep draft</button>
          </>}
          {conflict && <button type="button" className="goal-add" onClick={() => {
            storeDraft({ ...draft, programId: crypto.randomUUID(), baseRevision: 0, operationId: crypto.randomUUID() });
            setConflict(false); setFeedback('This draft will be saved as a new program.');
          }}>Keep as a new program</button>}
        </div>}
        {!readOnly && draft && editing && <ProgramEditor key={draft.programId} draft={draft.draft} busy={!!saving}
          update={next => storeDraft({ ...draft, operationId: crypto.randomUUID(), draft: next })} save={() => void save()} />}
        {feedback && <p role="status">{feedback}</p>}
        {!loading && !failed && !versions.length && <p>No saved strength programs.</p>}
        {versions.map(version => <SavedProgram key={version.programId} version={version} owner={owner}
          active={version.programId === rotation?.program.programId && version.revision === rotation.program.revision}
          activate={!readOnly && owner && rotationReady ? () => void activate(version) : undefined}
          selecting={selecting} edit={!readOnly && !draft ? () => openEditor(version) : undefined} />)}
      </div>}
    </details>
  </section>;
}
