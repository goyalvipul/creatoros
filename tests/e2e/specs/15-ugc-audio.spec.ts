import { checkUgcSurfaces } from './ugc-surface-check';
import { expect, test } from '@playwright/test';
import { signIn } from './helpers';
import type { Campaign, Shot } from '../../../packages/domain/src/ugc-model';
test('audio studio shows real recording states, plays and compares takes, and preserves selections', async ({
  page,
}) => {
  await signIn(page);
  const ids = Array.from(
    { length: 14 },
    (_, i) => String(i + 1).padStart(8, '0') + '-2222-4222-8222-222222222222',
  );
  const worker = ids[0]!,
    profile = ids[1]!,
    revision = 'fa5658dc00000001';
  const identity = {
    workerId: worker,
    profileId: profile,
    profileRevision: revision,
    profileName: 'mehak-sound',
    speed: 1,
  };
  const voice = (id: string, status: string, durationMs?: number, extra: Record<string, unknown> = {}) => ({
    id,
    status,
    durationMs,
    provider: 'comfyui-voicestudio-tts',
    ...identity,
    ...extra,
  });
  const jobs = [
    voice(ids[2]!, 'SUCCEEDED', 1000),
    voice(ids[3]!, 'SUCCEEDED', 900),
    voice(ids[4]!, 'SUCCEEDED', 9000),
    voice(ids[5]!, 'FAILED', undefined, { error: 'Worker connection failed' }),
    voice(ids[6]!, 'RUNNING'),
    voice(ids[7]!, 'SUCCEEDED', 1000, { profileRevision: 'otherrevision' }),
    voice(ids[8]!, 'SUCCEEDED', undefined),
    voice(ids[9]!, 'CANCELLED'),
    voice(ids[10]!, 'SUCCEEDED', 1200),
  ];
  const shot = (id: string, i: number, p: Partial<Shot> = {}): Shot => ({
    id,
    type: 'photo',
    mode: 'vo',
    startSec: i * 6,
    endSec: (i + 1) * 6,
    durationSec: 6,
    script: 'A spoken line for ' + id,
    prompt: '',
    references: [],
    photo: 'P',
    ...p,
  });
  let campaign: Campaign = {
    id: 'audio-fixture',
    brand: 'CeraVe',
    product: 'Cream',
    creator: 'Mehak',
    duration: 60,
    projectId: ids[11],
    source: {},
    voiceWorker: worker,
    voiceId: profile,
    voiceRevision: revision,
    assets: [{ id: 'P', kind: 'original_product_photo', path: 'product.jpg', fileId: ids[12] }],
    shots: [
      shot('S01', 0, {
        voiceJob: ids[2],
        previousVoiceJobs: [ids[3]!],
        speechCandidate: {
          jobId: ids[10],
          requestId: ids[13]!,
          workerId: worker,
          profileId: profile,
          profileRevision: revision,
          text: 'Alternative',
          speed: 1,
        },
      }),
      shot('S02', 1, { voiceJob: ids[4] }),
      shot('S03', 2, { voiceJob: ids[5] }),
      shot('S04', 3, { voiceJob: ids[6] }),
      shot('S05', 4, { voiceJob: ids[7] }),
      shot('S06', 5, { voiceJob: ids[8] }),
      shot('S07', 6, { voiceJob: ids[9] }),
      shot('S08', 7),
      shot('S09', 8, { script: '' }),
      shot('S10', 9, { mode: 'nat', script: '' }),
    ],
  };
  let rev = 1,
    submitted: unknown;
  const reply = () => ({
    revision: rev,
    campaignsJson: JSON.stringify([campaign]),
    run: null,
    exports: [],
    animationJobs: [],
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*', async (route) => {
    if (route.request().method() === 'PUT') {
      campaign = JSON.parse(route.request().postDataJSON().campaignsJson)[0];
      rev++;
    }
    await route.fulfill({ json: { data: reply() } });
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*/start', async (route) => {
    submitted = route.request().postDataJSON();
    await route.fulfill({ json: { data: reply() } });
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*/asset-jobs', (route) =>
    route.fulfill({ json: { data: { jobs: [], headroom: { images: 10, tasks: 20 } } } }),
  );
  await page.route('**/api/v1/comfy/ugc/projects/*/jobs', (route) =>
    route.fulfill({ json: { data: { jobs } } }),
  );
  await page.route('**/api/v1/comfy/voicestudio/creators/*/jobs', (route) =>
    route.fulfill({ json: { data: jobs } }),
  );
  await page.route('**/api/v1/comfy/voicestudio/workers', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: worker,
            label: 'RTX 3060',
            available: true,
            profiles: [{ id: profile, name: 'mehak-sound', revision }],
          },
        ],
      },
    }),
  );
  // Real 1-second PCM WAV. Local fixture, no VoiceStudio execution.
  const wav = Buffer.alloc(44 + 16000);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(16000, 40);
  for (let i = 0; i < 8000; i++)
    wav.writeInt16LE(Math.round(Math.sin((i * 2 * Math.PI * 440) / 8000) * 2000), 44 + i * 2);
  await page.route('**/api/v1/comfy/jobs/*/audio', (route) =>
    route.fulfill({ contentType: 'audio/wav', body: wav }),
  );
  await page.goto('/comfy#ugc');
  await page
    .getByRole('navigation', { name: 'UGC workspace' })
    .getByRole('button', { name: /Audio & Voice/ })
    .click();
  const root = page.getByTestId('ugc-audio-studio'),
    card = (id: string) => root.getByTestId('audio-shot-' + id);
  await expect(root).toBeVisible();
  await checkUgcSurfaces(page, 'audio', [
    root.locator('[data-ugc-surface="rail"]').first(),
    card('S01'),
    card('S01').locator('[data-ugc-surface="script"]'),
    root.getByRole('region', { name: 'Campaign voice consistency' }),
  ]);
  await expect(root.getByText('Mixed voices', { exact: true })).toBeVisible();
  await expect(card('S01').getByText('Ready · 1000 ms', { exact: true })).toBeVisible();
  await expect(card('S02').getByText('Too long', { exact: true })).toBeVisible();
  await expect(card('S03').getByText(/Worker connection failed/)).toBeVisible();
  await expect(card('S04').getByText('Recording', { exact: true })).toBeVisible();
  await expect(card('S06').getByText('Duration unverified', { exact: true })).toBeVisible();
  await expect(card('S07').getByText('Cancelled', { exact: true })).toBeVisible();
  await expect(card('S08').getByText('Missing recording', { exact: true })).toBeVisible();
  await expect(card('S09').getByText('Script missing', { exact: true })).toBeVisible();
  await expect(card('S10').getByText('Not required', { exact: true })).toBeVisible();
  await expect(root.getByRole('button', { name: 'Generate missing audio', exact: true })).toBeDisabled();
  await expect(card('S04').getByRole('button', { name: 'Regenerate', exact: true })).toBeDisabled();
  await card('S01').getByRole('button', { name: 'Play S01 recording' }).click();
  await expect
    .poll(() =>
      card('S01')
        .locator('audio')
        .first()
        .evaluate((el: HTMLAudioElement) => el.currentTime),
    )
    .toBeGreaterThan(0);
  await root
    .getByRole('region', { name: 'Campaign voice consistency' })
    .getByRole('button', { name: 'Compare', exact: true })
    .first()
    .click();
  const compare = page.getByRole('dialog', { name: 'Compare recordings · S01' });
  await expect(compare.getByText('Current recording', { exact: true })).toBeVisible();
  await expect(compare.getByText('Previous take', { exact: true })).toBeVisible();
  await expect(compare.getByText('New take', { exact: true })).toBeVisible();
  await compare.getByRole('button', { name: 'Use this take', exact: true }).first().click();
  await expect.poll(() => campaign.shots[0]?.voiceJob).toBe(ids[10]);
  await expect.poll(() => campaign.shots[0]?.previousVoiceJobs).toContain(ids[2]);
  await card('S08').getByRole('button', { name: 'Generate audio', exact: true }).click();
  await expect
    .poll(() => submitted)
    .toMatchObject({ mode: 'retake', shotId: 'S08', campaignId: campaign.id });
  await root.getByRole('button', { name: /Needs attention/ }).click();
  await expect(card('S10')).toHaveCount(0);
  await root.getByRole('button', { name: /^All \(/ }).click();
  for (const width of [1600, 1200, 900, 580, 360]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(() => root.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
    await expect
      .poll(() => card('S02').evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(2);
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.screenshot({ path: '/tmp/ugc-audio-desktop.png', fullPage: true });
});
