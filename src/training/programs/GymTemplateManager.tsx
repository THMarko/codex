import { useState } from 'react';
import type { ProgramDraft } from '../../../packages/user-sync/src/strengthProgram';
import { ProgramEditor } from './ProgramEditor';
import { saveGymTemplate, useGymTemplates } from './gymTemplates';

export function GymTemplateManager() {
  const templates = useGymTemplates();
  const [editing, setEditing] = useState<{ id: string; draft: ProgramDraft }>();
  const [feedback, setFeedback] = useState('');
  if (!templates.length) return null;
  return <section className="card">
    <details>
      <summary>Workout templates</summary>
      <ul className="session-list">{templates.map(template => <li key={template.id}>
        <span>{template.draft.name}</span>
        <button className="goal-add" type="button" onClick={() => {
          setEditing({ id: template.id, draft: template.draft }); setFeedback('');
        }}>Edit template</button>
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
