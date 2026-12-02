import { describe, expect, it } from 'vitest';
import { agentTaskInput, agentResultSchema, validateAgentResult } from './agent-task-contract';
import { styleUpload, styleReferenceDirection } from './backlog-style-reference';
const id = '00000000-0000-4000-8000-000000000076';
describe('Backlog style-only reference contract', () => {
  it('allows only bounded raster attachments', () => {
    expect(styleUpload.safeParse({ fileName: 'a.png', mime: 'image/png', base64: 'AAAA' }).success).toBe(
      true,
    );
    expect(styleUpload.safeParse({ fileName: 'a.svg', mime: 'image/svg+xml', base64: 'AAAA' }).success).toBe(
      false,
    );
    expect(
      styleUpload.safeParse({ fileName: 'a.png', mime: 'image/png', base64: 'A'.repeat(2796205) }).success,
    ).toBe(false);
    expect(styleReferenceDirection).toContain('Ignore the person');
  });
  it('requires a typed style brief only on a planning task with an attachment', () => {
    const input = agentTaskInput.parse({
      taskType: 'PRODUCTION_PLANNING',
      brandId: id,
      projectId: id,
      instructions: 'test',
      styleReferenceId: id,
      durationSec: 8,
      aspect: '9:16',
    });
    const result = {
      taskType: 'PRODUCTION_PLANNING',
      title: 'Test',
      brief: 'Test',
      imagePrompt: 'Canonical person in studio',
      masterPrompt: 'Test',
      segments: [{ prompt: 'Test', durationSec: 8, continuity: 'shot' }],
    };
    expect(() => validateAgentResult(input, result)).toThrow('agent_style_brief_required');
    expect(validateAgentResult(input, { ...result, styleBrief: 'Red blazer and microphone' })).toMatchObject({
      styleBrief: 'Red blazer and microphone',
    });
    expect(agentResultSchema('PRODUCTION_PLANNING', true).required).toContain('styleBrief');
    expect(agentResultSchema('PRODUCTION_PLANNING').required).not.toContain('styleBrief');
  });
});
