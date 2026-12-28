import { useState } from 'react';
import type { ProgramDraft } from '../../../packages/user-sync/src/strengthProgram';
import { ProgramEditor } from './ProgramEditor';
import { archiveGymTemplate, removeGymTemplate, saveGymTemplate, useGymTemplates } from './gymTemplates';

export function GymTemplateManager() {
  const templates = useGymTemplates(true);
  const [editing, setEditing] = useState<{ id: string; draft: ProgramDraft }>();
  const [feedback, setFeedback] = useState('');
  if (!templates.length && !feedback) return null;
  return <section className="card">
    <details>
      <summary>Workout templates</summary>
      <ul className="session-list">{templates.map(template => <li key={template.id}>
        <span>{template.draft.name}{template.archived ? ' · Archived' : ''}</span>
        {!template.archived && <button className="goal-add" type="button" onClick={() => {
          setEditing({ id: template.id, draft: template.draft }); setFeedback('');
        }}>Edit template</button>}
        <button className="goal-add" type="button" onClick={() => {
          try { archiveGymTemplate(template.id, !template.archived); if (editing?.id === template.id) setEditing(undefined);
            setFeedback(template.archived ? 'Template restored.' : 'Template archived.'); }
          catch (error) { setFeedback(error instanceof Error ? error.message : 'The template could not be updated.'); }
        }}>{template.archived ? 'Restore template' : 'Archive template'}</button>
        {template.archived && <button className="goal-add" type="button" onClick={() => {
          if (!window.confirm('Delete the archived template “' + template.draft.name + '”?')) return;
          try { removeGymTemplate(template.id); setFeedback('Template deleted.'); }
          catch (error) { setFeedback(error instanceof Error ? error.message : 'The template could not be deleted.'); }
        }}>Delete template</button>}
      </li>)}</ul>
      {editing && <>
        <button className="goal-add" type="button" onClick={() => setEditing(undefined)}>Cancel template edit</button>
        <ProgramEditor key={editing.id} draft={editing.draft} busy={false} template
          update={draft => setEditing(current => current ? { ...current, draft } : undefined)} save={() => {
            try { saveGymTemplate(editing.draft, editing.id); setEditing(undefined); setFeedback('Template saved.'); }
            catch (error) { setFeedback(error instanceof Error ? error.message : 'Template could not be saved.'); }
          }} />
      </>}
      {feedback && <p role="status">{feedback}</p>}
    </details>
  </section>;
}
