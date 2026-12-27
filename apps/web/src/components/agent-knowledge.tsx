'use client';

import { useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { Button } from '@/components/ui';
import { post, useApi } from '@/lib/api';
import { parseSkillJson } from '@/lib/skill-json';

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
type AgentOption = { id: string; name: string; config: { brandId: string; sharedSkills?: SkillRef[] } };
export function AgentKnowledge({
  skills,
  brands,
  runs,
  agents,
  onSaved,
  section,
}: {
  skills: SkillVersion[];
  brands: Brand[];
  runs: RunOption[];
  agents: AgentOption[];
  onSaved: () => unknown;
  section?: 'skills' | 'memory';
}) {
  const importInput = useRef<HTMLInputElement>(null);
  const [importNotice, setImportNotice] = useState('');
  const [skillId, setSkillId] = useState('');
  const [previewVersion, setPreviewVersion] = useState(0);
  const [statusFilter, setStatusFilter] = useState('ALL');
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
  async function importSkill(file: File) {
    setBusy(true);
    setFailure('');
    setImportNotice('');
    try {
      if (file.size > 256 * 1024) throw new Error('Skill JSON must be 256 KB or smaller.');
      const imported = parseSkillJson(await file.text());
      const matches = unique.filter((skill) => skill.name === imported.name);
      if (matches.length > 1)
        throw new Error('Multiple skills have this name. Select a skill and edit it manually.');
      const existing = matches[0];
      setSkillId(existing?.skillId ?? '');
      setPreviewVersion(existing?.version ?? 0);
      setName(imported.name);
      setInstructions(imported.instructions);
      setImportNotice(
        existing
          ? 'JSON validated. Review and save to create a new immutable version of this skill.'
          : 'JSON validated. Review and select Create skill to save it.',
      );
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Cannot import skill JSON.');
    } finally {
      setBusy(false);
    }
  }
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
    <section className="rounded-xl border border-border bg-panel p-4 sm:p-5 text-sm space-y-4">
      <h2 className="text-lg font-semibold">
        {section === 'skills'
          ? 'Skills library'
          : section === 'memory'
            ? 'Creator memory'
            : 'Shared skills and creator learning'}
      </h2>
      <p className="mt-2 text-xs text-muted">
        Skill versions are immutable. Approved lessons are creator-specific and can be selected when saving a
        new agent revision. Existing runs are not changed.
      </p>
      {section === 'memory' && (
        <div className="rounded-lg border border-border bg-panel2 p-3 text-sm">
          <h3 className="font-semibold">What memory is for</h3>
          <p className="mt-1 text-muted">
            Memory stores approved, creator-specific lessons that agents can use in future revisions. It is a
            feedback loop for preferences such as identity, wardrobe, pacing, expressions, and QA corrections;
            it does not rewrite completed runs.
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
            <li>Choose a creator and a source run to record a concrete lesson.</li>
            <li>Include the change and the evidence or rejection reason so it can be reviewed.</li>
            <li>Approve useful lessons, then pin them to a new agent revision when you want them applied.</li>
          </ul>
        </div>
      )}
      {section !== 'memory' && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importInput}
              type="file"
              accept=".json,application/json"
              aria-label="Skill JSON file"
              hidden
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void importSkill(file);
              }}
            />
            <Button
              disabled={busy}
              onClick={() => {
                if (
                  (!name && !instructions) ||
                  window.confirm('Replace the current skill editor with imported JSON?')
                )
                  importInput.current?.click();
              }}
            >
              <Upload className="size-4" />
              Import JSON
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                const json = JSON.stringify(
                  {
                    name: name || 'New shared skill',
                    instructions: instructions || 'Describe the reusable instructions.',
                  },
                  null,
                  2,
                );
                const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
                const link = document.createElement('a');
                link.href = url;
                link.download = 'kemokem-skill.json';
                link.click();
                URL.revokeObjectURL(url);
              }}
            >
              <Download className="size-4" />
              {name && instructions ? 'Export JSON' : 'JSON template'}
            </Button>
          </div>
          <p className="text-xs text-muted">
            Import one shared skill JSON file at a time. Review before saving.
          </p>
          {importNotice && <p role="status">{importNotice}</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            {unique.map((skill) => (
              <button
                type="button"
                key={skill.skillId}
                disabled={busy}
                onClick={() => {
                  setImportNotice('');
                  setSkillId(skill.skillId);
                  setName(skill.name);
                  setInstructions(skill.instructions);
                  setPreviewVersion(skill.version);
                }}
                className="rounded-lg border border-border p-3 text-left hover:bg-panel2"
              >
                <strong>{skill.name}</strong>
                <span className="block text-xs text-muted">
                  Latest v{skill.version} ·{' '}
                  {
                    agents.filter((a) => a.config.sharedSkills?.some((r) => r.skillId === skill.skillId))
                      .length
                  }{' '}
                  assigned agents
                </span>
              </button>
            ))}
          </div>
          <label className="mt-2 block">
            Skill
            <select
              className={field}
              value={skillId}
              disabled={busy}
              onChange={(e) => {
                setImportNotice('');
                const selected = unique.find((s) => s.skillId === e.target.value);
                setSkillId(e.target.value);
                setPreviewVersion(selected?.version ?? 0);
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
          {skillId && (
            <div className="rounded-lg bg-panel2 p-3">
              <label>
                Version history
                <select
                  className={field}
                  value={previewVersion}
                  disabled={busy}
                  onChange={(e) => {
                    setImportNotice('');
                    const version = Number(e.target.value);
                    setPreviewVersion(version);
                    setInstructions(
                      skills.find((s) => s.skillId === skillId && s.version === version)?.instructions ?? '',
                    );
                  }}
                >
                  {skills
                    .filter((s) => s.skillId === skillId)
                    .map((s) => (
                      <option key={s.version} value={s.version}>
                        Version {s.version}
                      </option>
                    ))}
                </select>
              </label>
              <p className="mt-2 text-xs text-muted">
                Editing creates a new version. Existing revisions remain pinned.
              </p>
            </div>
          )}
          <label>
            Name
            <input
              className={field}
              value={name}
              disabled={busy || !!skillId}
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
              disabled={busy}
              rows={4}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </label>
          <Button
            disabled={busy || !name.trim() || !instructions.trim()}
            onClick={async () => {
              if (await save('/skills' + (skillId ? '/' + skillId : ''), { name, instructions })) {
                setImportNotice('');
                setSkillId('');
                setName('');
                setInstructions('');
                setPreviewVersion(0);
              }
            }}
          >
            {skillId ? 'Create new immutable version' : 'Create skill'}
          </Button>
        </>
      )}
      {section !== 'skills' && (
        <>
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
                <input
                  className={field}
                  value={key}
                  maxLength={100}
                  onChange={(e) => setKey(e.target.value)}
                />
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
              <label className="block">
                Lesson status
                <select
                  className={field}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  {['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'REVOKED'].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              {!learning?.length && !error && (
                <p className="text-sm text-muted">No learning records yet for this creator.</p>
              )}
              {(learning ?? [])
                .filter((l) => statusFilter === 'ALL' || statusFilter === l.state)
                .map((l) => (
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
                            onClick={() =>
                              void save('/learning/' + l.id + '/review', { decision: 'APPROVED' })
                            }
                          >
                            Approve
                          </Button>
                          <Button
                            disabled={busy}
                            onClick={() =>
                              void save('/learning/' + l.id + '/review', { decision: 'REJECTED' })
                            }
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
        </>
      )}
      {(failure || error) && (
        <p role="alert" className="text-bad">
          {failure || error?.message}
        </p>
      )}
    </section>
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
