import { z } from 'zod';
import { badRequest } from './types';

export const VOICESTUDIO_PROVIDER = 'comfyui-voicestudio-tts';
export const VOICESTUDIO_ENGINE = 'voxcpm2';
export const voiceStudioProfileSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  name: z.string().min(1).max(200),
  kind: z.enum(['design', 'clone']),
  locked: z.boolean(),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
});

export const voiceStudioInput = z
  .object({
    requestId: z.uuid(),
    workerId: z.uuid(),
    projectId: z.uuid().nullable().default(null),
    profileId: voiceStudioProfileSchema.shape.id,
    profileRevision: voiceStudioProfileSchema.shape.revision,
    text: z.string().trim().min(1).max(4000),
    speed: z.number().min(0.75).max(1.25).default(1),
    rightsConfirmed: z.literal(true),
  })
  .strict();

export type VoiceStudioInput = z.infer<typeof voiceStudioInput>;

export async function discoverVoiceStudio(baseUrl: string) {
  const response = await fetch(new URL('/kemokem/voicestudio/profiles', baseUrl), {
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
  }).catch(() => null);
  if (!response?.ok)
    throw badRequest('VoiceStudio is unavailable on this PC. Start the app and install the Kemokem bridge.');
  const result = z
    .object({ engine: z.literal(VOICESTUDIO_ENGINE), profiles: z.array(voiceStudioProfileSchema).max(500) })
    .safeParse(await response.json().catch(() => null));
  if (!result.success) throw badRequest('VoiceStudio returned an invalid profile catalogue.');
  return result.data;
}

export function voiceStudioOutputMatches(
  jobId: string,
  output: { filename: string; subfolder: string; type: string },
) {
  return output.filename === 'voicestudio_' + jobId + '.wav' &&
    output.subfolder === 'CreatorOS' && output.type === 'output';
}

/** Only a fixed, local bridge node is submitted. User input never selects a URL or output path. */
export function voiceStudioGraph(
  input: Pick<VoiceStudioInput, 'requestId' | 'profileId' | 'profileRevision' | 'text' | 'speed'>,
) {
  return {
    '1': {
      class_type: 'KemokemVoiceStudioSpeech',
      inputs: {
        request_id: input.requestId,
        profile_id: input.profileId,
        profile_revision: input.profileRevision,
        text: input.text,
        speed: input.speed,
      },
    },
  };
}
