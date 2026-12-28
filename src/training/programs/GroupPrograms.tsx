import { useEffect, useRef, useState } from 'react';
import type { GroupAsset, GroupAssetKind } from '../../../packages/user-sync/src/togetherPrograms';
import type { ProgramDraft, ProgramVersion } from '../../../packages/user-sync/src/strengthProgram';
import { useGymTemplates, saveGymTemplate } from './gymTemplates';
import { ProgramSummary } from './ProgramSummary';
import { readPrograms, readRotation } from './programApi';
import { togetherResource } from './togetherApi';
import './together-programs.css';

type Props = {
  owner: string; groupId: string; groupOwner: boolean; online: boolean; compact: boolean;
  useTemplate: (draft: ProgramDraft) => void; canStart: boolean;
};

export function GroupPrograms({ owner, groupId, groupOwner, online, compact, useTemplate, canStart }: Props) {
  const [open, setOpen] = useState(false);
  const [assets, setAssets] = useState<GroupAsset[] | null>(null);
  const [programs, setPrograms] = useState<ProgramVersion[]>([]);
  const [kind, setKind] = useState<GroupAssetKind>('program');
  const [source, setSource] = useState('');
  const [replace, setReplace] = useState('');
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const mutation = useRef<AbortController | null>(null);
  const loadEpoch = useRef(0);
  const publication = useRef<{ source: string; id: string } | null>(null);
  const templates = useGymTemplates();
  const shareKind = compact ? 'template' : kind;
  const matching = assets?.find(item => item.id === replace && item.kind === shareKind);
  const options = shareKind === 'program' ? programs.map(item => ({ key: item.programId + '/' + item.revision, draft: item.draft }))
    : templates.map(item => ({ key: item.id + '/' + item.revision, draft: item.draft }));
  const selected = options.find(item => item.key === source);
  useEffect(() => () => mutation.current?.abort(), []);
  useEffect(() => {
    if (!open || !online) { setAssets(null); return; }
    const controller = new AbortController();
    async function load() {
      if (mutation.current) return;
      const epoch = ++loadEpoch.current;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
      try {
        const data = await togetherResource<{ assets: GroupAsset[] }>(owner, 'assets', new URLSearchParams({ group: groupId }), signal);
        if (!signal.aborted && epoch === loadEpoch.current) { setAssets(data.assets); setError(''); }
      } catch { if (!controller.signal.aborted && epoch === loadEpoch.current) setError('Could not load shared programs and templates.'); }
    }
    void load();
    if (!compact) void readPrograms(owner, AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]))
      .then(result => { if (!controller.signal.aborted) setPrograms(result); })
      .catch(() => { if (!controller.signal.aborted) setError('Could not read your program library.'); });
    window.addEventListener('focus', load, { signal: controller.signal });
    const timer = window.setInterval(load, 30_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [owner, groupId, compact, open, online, attempt]);

  async function update(change: object, follow?: (draft?: ProgramDraft) => void) {
    if (!online || mutation.current) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    mutation.current = controller;
    loadEpoch.current++;
    setWorking(true);
    setNotice('');
    setError('');
    try {
      const data = await togetherResource<{ assets: GroupAsset[]; draft?: ProgramDraft }>(
        owner, 'assets', new URLSearchParams(), signal, { groupId, ...change },
      );
      if (!controller.signal.aborted) { setAssets(data.assets); follow?.(data.draft); }
    } catch (problem) {
      if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : 'The shared version could not be changed.');
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setWorking(false);
    }
  }

  async function activate(item: GroupAsset) {
    if (!item.acceptedRevision || mutation.current) return;
    try {
      const rotation = await readRotation(owner, AbortSignal.timeout(15_000));
      void update({ action: 'activate', asset: item.id, revision: item.acceptedRevision, baseSelection: rotation?.selectionRevision ?? 0 },
        () => setNotice('Your personal rotation was updated.'));
    } catch { setError('Could not load your current rotation.'); }
  }

  function resource(item: GroupAsset) {
    const request = { asset: item.id, revision: item.revision };
    return <details key={item.id} className="together-resource">
      <summary>{item.draft.name} · Version {item.revision}</summary>
      <ProgramSummary draft={item.draft} />
      <div className="strength-actions">
        {item.kind === 'program' && <>
          {item.acceptedRevision !== item.revision && <button type="button" className="goal-add" disabled={working} onClick={() =>
            void update({ ...request, action: 'accept' }, () => setNotice('Version accepted as a personal program. Your existing copies stay in Training.'))}>
            Accept version {item.revision}
          </button>}
          {item.acceptedRevision && <button type="button" className="goal-add" disabled={working} onClick={() => void activate(item)}>
            Use accepted version {item.acceptedRevision} in my rotation
          </button>}
        </>}
        {item.kind === 'template' && <>
          <button type="button" className="goal-add" disabled={working || (compact && !canStart)} onClick={() =>
            void update({ ...request, action: 'copy' }, draft => { if (draft) useTemplate(draft); })}>Use template</button>
          <button type="button" className="goal-add" disabled={working} onClick={() =>
            void update({ ...request, action: 'copy' }, draft => {
              if (draft) { saveGymTemplate(draft); setNotice('Private copy saved to your workout templates.'); }
            })}>Save a copy</button>
        </>}
        {(item.mine || groupOwner) && <button type="button" className="goal-add" disabled={working} onClick={() =>
          void update({ ...request, action: 'revoke' }, () => { setNotice('Sharing revoked.'); setReplace(''); })}>Unshare</button>}
      </div>
    </details>;
  }

  return <details className="together-panel" onToggle={event => {
    if (event.currentTarget === event.target) setOpen(event.currentTarget.open);
  }}>
    <summary>Group programs and templates</summary>
    {open && (!online ? <p>Reconnect to open group programs and templates.</p> : <>
      {!assets && !error && <p role="status">Loading shared versions…</p>}
      <h4>Group programs</h4>
      {assets?.filter(item => item.kind === 'program').map(resource)}
      {assets && !assets.some(item => item.kind === 'program') && <p>No group programs yet.</p>}
      <h4>Shared templates</h4>
      {assets?.filter(item => item.kind === 'template').map(resource)}
      {assets && !assets.some(item => item.kind === 'template') && <p>No templates shared yet.</p>}
      <details className="together-resource">
        <summary>Share a {compact ? 'template' : 'program or template'}</summary>
        <p>Members can see exercises and targets. Personal loads and training history stay private.</p>
        <form className="together-form" onSubmit={event => {
          event.preventDefault();
          if (!selected || !online || working) return;
          const sourceKey = shareKind + '/' + selected.key + '/' + replace;
          if (publication.current?.source !== sourceKey) publication.current = { source: sourceKey, id: matching?.id ?? crypto.randomUUID() };
          void update({ action: 'publish', asset: publication.current.id, revision: matching?.revision ?? 0, kind: shareKind,
            draft: selected.draft }, () => { publication.current = null; setSource(''); setNotice('Shared version published.'); });
        }}>
          {!compact && <label>Share type<select value={kind} onChange={event => {
            setKind(event.currentTarget.value as GroupAssetKind); setSource(''); setReplace('');
          }}><option value="program">Group program</option><option value="template">Workout template</option></select></label>}
          <label>{compact || kind === 'template' ? 'My templates' : 'My programs'}<select value={source} onChange={event => setSource(event.currentTarget.value)} required>
            <option value="">Choose a saved version</option>
            {options.map(item => <option key={item.key} value={item.key}>{item.draft.name}</option>)}
          </select></label>
          <label>Publish<select value={replace} onChange={event => setReplace(event.currentTarget.value)}>
            <option value="">As a new share</option>
            {assets?.filter(item => item.mine && item.kind === shareKind)
              .map(item => <option key={item.id} value={item.id}>New version of {item.draft.name}</option>)}
          </select></label>
          <button type="submit" className="goal-add" disabled={working || !source}>Publish to group</button>
        </form>
      </details>
      {error && <p role="alert">{error} <button type="button" className="goal-add" onClick={() => setAttempt(value => value + 1)}>Refresh</button></p>}
      {notice && <p role="status">{notice}</p>}
    </>)}
  </details>;
}
