import { useId, useState } from 'react';
import { anteriorRegions, exerciseMuscleRoles, muscleLabel, posteriorRegions, type MuscleRole } from './muscleMap';

const head = 'M85 9 C94 9 98 16 97 26 Q97 36 91 41 Q85 46 79 41 Q73 36 73 26 C72 16 76 9 85 9Z';
const silhouette = `M77 41 Q76 50 68 53 L56 56 Q46 58 42 70 L37 91 Q35 101 33 112
Q28 123 25 141 L21 151 Q19 157 20 164 Q22 168 24 163 L27 157 26 166 Q27 169 30 165
L36 153 38 142 Q45 129 48 116 L55 89 Q59 100 59 109 Q59 123 57 136 Q54 149 54 162
Q53 185 57 203 L61 221 Q57 234 59 247 L62 271 58 279 Q57 285 61 286 L74 286 Q77 285 77 281
L76 269 79 247 Q82 231 77 221 L78 209 Q82 190 83 175 L85 165 87 175 Q88 190 92 209
L93 221 Q88 231 91 247 L94 269 93 281 Q93 285 96 286 L109 286 Q113 285 112 279 L108 271 111 247
Q113 234 109 221 L113 203 Q117 185 116 162 Q116 149 113 136 Q111 123 111 109 Q111 100 115 89
L122 116 Q125 129 132 142 L134 153 140 165 Q143 169 144 166 L143 157 146 163 Q148 168 150 164
Q151 157 149 151 L145 141 Q142 123 137 112 Q135 101 133 91 L128 70 Q124 58 114 56 L102 53
Q94 50 93 41 Q89 45 85 45 Q81 45 77 41Z`;

type BodyViewProps = {
  view: 'Front' | 'Back';
  roles: ReadonlyMap<string, MuscleRole>;
  selected: string | null;
};

function BodyView({ view, roles, selected }: BodyViewProps) {
  const pattern = useId();
  const regions = view === 'Front' ? anteriorRegions : posteriorRegions;

  return <div className="muscle-map-view">
    <svg viewBox="13 5 144 286" aria-hidden="true" focusable="false">
      <defs>
        <pattern id={pattern} width="5" height="5" patternUnits="userSpaceOnUse">
          <rect width="5" height="5" fill="var(--muscle-secondary)" />
          <path d="M-1 1 1-1 M-1 6 6-1 M4 6 6 4" stroke="var(--muscle-secondary-line)" strokeWidth="0.8" />
        </pattern>
      </defs>
      <path className="muscle-map-base" d={head} />
      <path className="muscle-map-base" d={silhouette} />
      {[undefined, 'translate(170 0) scale(-1 1)'].map((transform, index) =>
        <g key={index} transform={transform}>
          {regions.map(([muscle, path]) => {
            const role = roles.get(muscle);
            return <path key={muscle} className="muscle-map-region" data-muscle={muscle} data-role={role}
              data-selected={selected === muscle ? 'true' : undefined}
              data-muted={selected && muscle !== selected && role ? 'true' : undefined}
              fill={role === 'secondary' ? `url(#${pattern})` : undefined} d={path} />;
          })}
        </g>,
      )}
      <path className="muscle-map-midline" d={view === 'Front' ? 'M85 60V151' : 'M85 54V154'} />
    </svg>
    <span className="muscle-map-view-label">{view}</span>
  </div>;
}

export default function ExerciseMuscleMap({ primary, secondary }: { primary: readonly string[]; secondary: readonly string[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const title = useId();
  const roles = exerciseMuscleRoles(primary, secondary);
  const entries = [...roles];
  if (entries.length === 0) return <p className="exercise-status">Muscle involvement is unavailable for this exercise.</p>;

  return <section className="muscle-map" aria-labelledby={title}>
    <h3 id={title}>Muscle map</h3>
    <div className="muscle-map-content">
      <div className="muscle-map-figures" aria-hidden="true">
        <BodyView view="Front" roles={roles} selected={selected} />
        <BodyView view="Back" roles={roles} selected={selected} />
      </div>
      <div className="muscle-map-roles">
        {(['primary', 'secondary'] as const).map(role => {
          const muscles = entries.filter(([, involvement]) => involvement === role);
          if (!muscles.length) return null;
          return <div key={role} className="muscle-map-role" data-role={role}>
            <h4><span className="muscle-map-swatch" aria-hidden="true" />{role === 'primary' ? 'Primary' : 'Secondary'}</h4>
            <ul>{muscles.map(([muscle]) => <li key={muscle}>
              <button type="button" aria-pressed={selected === muscle}
                onClick={() => setSelected(current => current === muscle ? null : muscle)}>
                {muscleLabel(muscle)}
              </button>
            </li>)}</ul>
          </div>;
        })}
        <p>The highlights show each muscle’s role in the exercise.</p>
      </div>
    </div>
  </section>;
}
