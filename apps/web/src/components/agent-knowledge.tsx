'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import { post, useApi } from '@/lib/api';

const base = '/integrations/ai-gateway/agent-studio';
const field = 'block w-full rounded border border-border bg-transparent p-2 text-sm';
export type SkillVersion = { skillId: string; name: string; version: number; instructions: string };
export type SkillRef = { skillId: string; version: number };
export type Learning = {
  id: string;
  key: string;
  value: string;
  evidence: string;
  state: string;
  source: string;
  runId: string | null;
};
type Brand = { id: string; name: string };
type RunOption = { id: string; agentId: string; slot: string; state: string };
type AgentOption = { id: string; name: string; config: { brandId: string } };
export function AgentKnowledge({
  skills,
  brands,
  runs,
  agents,
  onSaved,
}: {
  skills: SkillVersion[];
  brands: Brand[];
  runs: RunOption[];
  agents: AgentOption[];
  onSaved: () => unknown;
}) {
  const [skillId, setSkillId] = useState('');
  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [brand, setBrand] = useState('');
  const [runId, setRunId] = useState('');
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const {
    data: learning,
    mutate,
    error,
  } = useApi<Learning[]>(brand ? base + '/learning/' + brand : null, { keepPreviousData: false });
  const unique = skills.filter((s, i) => skills.findIndex((x) => x.skillId === s.skillId) === i);
  async function save(path: string, body: unknown) {
    setBusy(true);
    setFailure('');
    try {
      await post(base + path, body);
      await mutate();
      await onSaved();
      return true;
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Request failed.');
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded border border-border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Shared skills and creator learning</summary>
      <p className="mt-2 text-xs text-muted">
        Skill versions are immutable. Approved lessons are creator-specific and can be selected when saving a
        new agent revision. Existing runs are not changed.
      </p>
      <label className="mt-2 block">
        Skill
        <select
          className={field}
          value={skillId}
          onChange={(e) => {
            const selected = unique.find((s) => s.skillId === e.target.value);
            setSkillId(e.target.value);
            setName(selected?.name ?? '');
            setInstructions(selected?.instructions ?? '');
          }}
        >
          <option value="">Create shared skill</option>
          {unique.map((s) => (
            <option key={s.skillId} value={s.skillId}>
              {s.name} · latest v{s.version}
            </option>
          ))}
        </select>
      </label>
      <label>
        Name
        <input
          className={field}
          value={name}
          disabled={!!skillId}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label>
        Instructions
        <textarea
          className={field}
          value={instructions}
          maxLength={4000}
          rows={4}
          onChange={(e) => setInstructions(e.target.value)}
        />
      </label>
      <Button
        disabled={busy || !name.trim() || !instructions.trim()}
        onClick={() => void save('/skills' + (skillId ? '/' + skillId : ''), { name, instructions })}
      >
        {skillId ? 'Create new immutable version' : 'Create skill'}
      </Button>
      <h4 className="mt-4 font-semibold">Feedback and learning</h4>
      <label>
        Creator
        <select
          className={field}
          value={brand}
          onChange={(e) => {
            setBrand(e.target.value);
            setRunId('');
          }}
        >
          <option value="">Select creator</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      {brand && (
        <>
          <label>
            Source run
            <select className={field} value={runId} onChange={(e) => setRunId(e.target.value)}>
              <option value="">Choose existing run</option>
              {runs
                .filter((r) => agents.some((a) => a.id === r.agentId && a.config.brandId === brand))
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.slot} · {r.state} · {r.id.slice(0, 8)}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Lesson key
            <input className={field} value={key} maxLength={100} onChange={(e) => setKey(e.target.value)} />
          </label>
          <label>
            Proposed change
            <textarea
              className={field}
              value={value}
              rows={3}
              maxLength={2000}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <label>
            Evidence / rejection reason
            <textarea
              className={field}
              value={evidence}
              rows={3}
              maxLength={2000}
              onChange={(e) => setEvidence(e.target.value)}
            />
          </label>
          <Button
            disabled={busy || !runId || !key.trim() || !value.trim() || !evidence.trim()}
            onClick={async () => {
              if (await save('/feedback', { runId, key, value, evidence })) {
                setKey('');
                setValue('');
                setEvidence('');
              }
            }}
          >
            Propose lesson
          </Button>
          {(learning ?? []).map((l) => (
            <details className="mt-2 rounded border border-border p-2" key={l.id}>
              <summary>
                {l.key} · {l.state} · {l.source}
              </summary>
              <p className="whitespace-pre-wrap">{l.value}</p>
              <pre className="whitespace-pre-wrap break-all text-xs">{l.evidence}</pre>
              <div className="flex flex-wrap gap-2">
                {l.state === 'PENDING' && (
                  <>
                    <Button
                      disabled={busy}
                      onClick={() => void save('/learning/' + l.id + '/review', { decision: 'APPROVED' })}
                    >
                      Approve
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() => void save('/learning/' + l.id + '/review', { decision: 'REJECTED' })}
                    >
                      Reject
                    </Button>
                  </>
                )}
                {l.state === 'APPROVED' && (
                  <Button
                    disabled={busy}
                    onClick={() => void save('/learning/' + l.id + '/review', { decision: 'REVOKED' })}
                  >
                    Revoke for future runs
                  </Button>
                )}
              </div>
            </details>
          ))}
        </>
      )}
      {(failure || error) && (
        <p role="alert" className="text-bad">
          {failure || error?.message}
        </p>
      )}
    </details>
  );
}
export function AgentContextFields({
  brandId,
  skills,
  selected,
  lessons,
  onSkills,
  onLessons,
}: {
  brandId: string;
  skills: SkillVersion[];
  selected: SkillRef[];
  lessons: string[];
  onSkills: (v: SkillRef[]) => void;
  onLessons: (v: string[]) => void;
}) {
  const { data, error } = useApi<Learning[]>(brandId ? base + '/learning/' + brandId : null, {
    keepPreviousData: false,
  });
  const unique = skills.filter((s, i) => skills.findIndex((x) => x.skillId === s.skillId) === i);
  return (
    <div className="space-y-2 rounded border border-border p-2 text-sm">
      <h5 className="font-medium">Pinned shared skills</h5>
      {unique.map((s) => (
        <label className="block" key={s.skillId}>
          {s.name}
          <select
            className={field}
            value={selected.find((r) => r.skillId === s.skillId)?.version ?? ''}
            onChange={(e) =>
              onSkills([
                ...selected.filter((r) => r.skillId !== s.skillId),
                ...(e.target.value ? [{ skillId: s.skillId, version: Number(e.target.value) }] : []),
              ])
            }
          >
            <option value="">Not selected</option>
            {skills
              .filter((x) => x.skillId === s.skillId)
              .map((x) => (
                <option key={x.version} value={x.version}>
                  Version {x.version}
                </option>
              ))}
          </select>
        </label>
      ))}
      {unique.length === 0 && <p className="text-xs text-muted">Create shared skills above.</p>}
      <h5 className="font-medium">Approved creator lessons</h5>
      {(data ?? [])
        .filter((l) => l.state === 'APPROVED' || lessons.includes(l.id))
        .map((l) => (
          <label key={l.id} className="flex gap-2">
            <input
              type="checkbox"
              checked={lessons.includes(l.id)}
              disabled={l.state !== 'APPROVED' && !lessons.includes(l.id)}
              onChange={(e) =>
                onLessons(e.target.checked ? [...lessons, l.id] : lessons.filter((id) => id !== l.id))
              }
            />
            <span>
              {l.key} · {l.value}
              {l.state !== 'APPROVED' ? ' (revoked; remove before saving)' : ''}
            </span>
          </label>
        ))}
      {error && (
        <p role="alert" className="text-bad">
          {error.message}
        </p>
      )}
    </div>
  );
}
