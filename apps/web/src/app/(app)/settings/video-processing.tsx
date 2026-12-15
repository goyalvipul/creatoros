'use client';

import { useEffect, useState } from 'react';
import { Button, Card, CardTitle, Field, Input, Notice, Select, Spinner, useToast } from '@/components/ui';
import { put, useApi } from '@/lib/api';

type Config = {
  worker: 'ubuntu' | 'windows' | 'auto';
  rootId: string | null;
  encoder: 'auto' | 'cpu' | 'nvenc';
  cacheGB: number;
  retentionDays: number;
  reuseLocalMedia: boolean;
  ubuntuFallback: boolean;
  concurrency: 1;
};
type ProcessingSettings = {
  settings: Config;
  roots: { id: string; path: string; label: string; state: string }[];
};
const url = '/comfy/video-processing/settings';

export function VideoProcessingSettings() {
  const res = useApi<ProcessingSettings>(url);
  const [config, setConfig] = useState<Config | null>(null);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  useEffect(() => {
    if (res.data) setConfig(res.data.settings);
  }, [res.data]);
  if (!config || !res.data)
    return (
      <Card>
        <CardTitle>Kemokem Video Processing</CardTitle>
        {res.error ? <Notice tone="warn">Could not load video processing settings.</Notice> : <Spinner />}
      </Card>
    );
  const choices = res.data.roots;
  const root = choices.find((r) => r.id === config.rootId);
  function change(patch: Partial<Config>) {
    setConfig((c) => (c ? { ...c, ...patch } : c));
  }
  async function save() {
    if (!config) return;
    setSaving(true);
    try {
      const result = await put<ProcessingSettings>(url, config);
      setConfig(result.settings);
      toast.ok('Video processing settings saved.');
    } catch (e) {
      toast.error(e);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Card>
      <CardTitle>Kemokem Video Processing</CardTitle>
      <p className="mb-4 text-sm text-muted">
        Choose where UGC footage analysis and final video assembly execute. The browser preview remains local
        to the browser; validated exports return to Ubuntu for playback and download.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Processing worker">
          <Select
            value={config.worker}
            onChange={(e) =>
              change({
                worker: e.target.value as Config['worker'],
                rootId: config.rootId ?? choices[0]?.id ?? null,
              })
            }
          >
            <option value="ubuntu">Ubuntu — CPU</option>
            <option value="windows">Windows — selected processing machine</option>
            <option value="auto">Automatic — prefer selected Windows machine</option>
          </Select>
        </Field>
        <Field label="Indexed KemokemProcessing folder">
          <Select
            value={config.rootId ?? ''}
            disabled={config.worker === 'ubuntu'}
            onChange={(e) => change({ rootId: e.target.value || null })}
          >
            <option value="">Select folder</option>
            {choices.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label} · {r.path} · {r.state}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Windows encoding">
          <Select
            value={config.encoder}
            disabled={config.worker === 'ubuntu'}
            onChange={(e) => change({ encoder: e.target.value as Config['encoder'] })}
          >
            <option value="auto">Automatic — NVENC if supported</option>
            <option value="nvenc">NVIDIA NVENC required</option>
            <option value="cpu">CPU — libx264</option>
          </Select>
        </Field>
        <Field label="Concurrent Windows editing jobs">
          <Input value="1" readOnly />
        </Field>
        <Field label="Cache limit (GB)">
          <Input
            type="number"
            min={5}
            max={500}
            value={config.cacheGB}
            onChange={(e) => change({ cacheGB: Number(e.target.value) })}
          />
        </Field>
        <Field label="Unused cache retention (days)">
          <Input
            type="number"
            min={1}
            max={90}
            value={config.retentionDays}
            onChange={(e) => change({ retentionDays: Number(e.target.value) })}
          />
        </Field>
      </div>
      <div className="my-4 space-y-2 text-sm">
        <label className="flex gap-2">
          <input
            type="checkbox"
            checked={config.reuseLocalMedia}
            onChange={(e) => change({ reuseLocalMedia: e.target.checked })}
          />{' '}
          Reuse checksum-matched indexed media on the selected machine.
        </label>
        <label className="flex gap-2">
          <input
            type="checkbox"
            checked={config.ubuntuFallback}
            onChange={(e) => change({ ubuntuFallback: e.target.checked })}
          />{' '}
          Allow Ubuntu CPU fallback before a Windows job starts.
        </label>
        <p className="text-xs text-muted">
          Verified cache files are reused automatically. Only the managed cache is eligible for eviction;
          production files and published MP4s are preserved. No automatic fallback after dispatch, to avoid
          duplicate renders.
        </p>
      </div>
      {config.worker !== 'ubuntu' && (
        <Notice tone="info">
          {root
            ? root.label + ' · ' + root.state + ' · ' + root.path
            : 'Select the indexed processing folder.'}{' '}
          The Windows agent must have the video-processing runtime installed and explicitly enabled. Library
          online status alone does not prove rendering readiness.
        </Notice>
      )}
      <Button
        variant="primary"
        busy={saving}
        disabled={config.worker !== 'ubuntu' && !config.rootId}
        onClick={() => void save()}
      >
        Save video processing settings
      </Button>
    </Card>
  );
}
