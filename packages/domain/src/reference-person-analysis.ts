/** Universal, model-agnostic person detections; no identity or target selection in P0/P1. */
import { z } from 'zod';

const normalizedBox = z
  .tuple([
    z.number().min(0).max(1),
    z.number().min(0).max(1),
    z.number().min(0).max(1),
    z.number().min(0).max(1),
  ])
  .refine(([x1, y1, x2, y2]) => x2 > x1 && y2 > y1, 'Invalid person box');
export const personObservationSchema = z
  .object({
    second: z.number().nonnegative(),
    box: normalizedBox,
    confidence: z.number().min(0).max(1),
    trackId: z
      .string()
      .regex(/^s[1-9]\d*-p[1-9]\d*$/)
      .optional(),
  })
  .strict();
export const personAnalysisSchema = z
  .object({
    version: z.literal(1),
    sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
    modelSha256: z.string().regex(/^[a-f0-9]{64}$/),
    backend: z.enum(['CUDAExecutionProvider', 'CPUExecutionProvider', 'PyTorchCUDA', 'PyTorchCPU']),
    sampledFps: z.number().positive().max(10),
    duration: z.number().positive().max(1800),
    framesEvaluated: z.number().int().positive().max(18000),
    sections: z
      .array(
        z
          .object({
            start: z.number().nonnegative(),
            end: z.number().positive(),
            maxPeople: z.number().int().nonnegative().max(20),
            framesWithPeople: z.number().int().nonnegative(),
            evaluatedFrames: z.number().int().positive(),
          })
          .strict(),
      )
      .min(1)
      .max(1800),
    observations: z.array(personObservationSchema).max(72000),
    status: z.enum(['NO_PERSON', 'SINGLE_PERSON', 'MULTIPLE_PEOPLE']),
    trackingVersion: z.literal(1).optional(),
    sceneCuts: z.array(z.number().positive()).max(10000).optional(),
    tracks: z
      .array(
        z
          .object({
            trackId: z.string().regex(/^s[1-9]\d*-p[1-9]\d*$/),
            shotIndex: z.number().int().nonnegative(),
            start: z.number().nonnegative(),
            end: z.number().nonnegative(),
            observations: z.number().int().positive(),
            meanConfidence: z.number().min(0).max(1),
          })
          .strict(),
      )
      .max(72000)
      .optional(),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (
      r.sections.some(
        (s) => s.end <= s.start || s.end > r.duration + 0.1 || s.framesWithPeople > s.evaluatedFrames,
      )
    )
      ctx.addIssue({ code: 'custom', message: 'Invalid section timing or counts' });
    if (r.observations.some((o) => o.second > r.duration + 0.1))
      ctx.addIssue({ code: 'custom', message: 'Observation exceeds duration' });
    const highest = Math.max(...r.sections.map((s) => s.maxPeople));
    const expected = highest === 0 ? 'NO_PERSON' : highest === 1 ? 'SINGLE_PERSON' : 'MULTIPLE_PEOPLE';
    if (expected !== r.status)
      ctx.addIssue({ code: 'custom', message: 'Person status disagrees with sections' });
  });
export type PersonAnalysis = z.infer<typeof personAnalysisSchema>;
