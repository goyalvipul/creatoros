import { describe, expect, it } from 'vitest';
import { selectMehakReply, MEHAK_SPOTIFY, MEHAK_YOUTUBE, MEHAK_REPLY_TEMPLATE } from './mehak-replies';
import { validateDefinition } from './workflow';
import { WORKFLOW_TEMPLATES } from './workflow-templates';

describe('Mehak contextual drafts', () => {
  it.each(['❤️', '❤️❤️❤️', '💙💕', 'Bahut vadiya', 'बहुत सुंदर', 'Har Har Mahadev'])(
    'uses exactly one heart for %s',
    (text) => {
      expect(selectMehakReply(text, 'one', ['❤️'])?.text).toBe('❤️');
    },
  );
  it('routes a compliment by intent and avoids the last reply', () => {
    const first = selectMehakReply('Great voice 👏❤️', 'one');
    expect(first?.intent).toBe('voice');
    expect(selectMehakReply('Great voice 👏❤️', 'one', [first!.text])?.text).not.toBe(first?.text);
  });
  it.each([
    'Where can I listen to your music?',
    'Spotify link please',
    'gana kaha milega?',
    'Amazing song! Where can I listen to it?',
  ])('includes both artist links for %s', (text) => {
    const reply = selectMehakReply(text, 'one');
    expect(reply?.text).toContain(MEHAK_SPOTIFY);
    expect(reply?.text).toContain(MEHAK_YOUTUBE);
  });
  it.each([
    '',
    'not great voice',
    'I hate this song ❤️',
    'Are you married?',
    'What is the song title?',
    '知らない',
    'stop',
    'paid sponsorship',
    'I want your password',
    'Great voice but this is bad',
  ])('holds unclear or risky %s', (text) => {
    expect(selectMehakReply(text, 'one')).toBeNull();
  });
  it('admits the exact contextual placeholder in all delivery modes', () => {
    const templates = WORKFLOW_TEMPLATES.filter((t) => t.key.startsWith('mehak-contextual-'));
    expect(templates).toHaveLength(2);
    for (const t of templates) {
      expect(validateDefinition(t.definition, 'DRAFT_ONLY').ok).toBe(true);
      expect(validateDefinition(t.definition, 'APPROVAL').ok).toBe(true);
      expect(validateDefinition(t.definition, 'AUTOMATIC').ok).toBe(true);
      expect(t.definition.steps[0]).toMatchObject({
        action: { type: 'draft_reply', template: MEHAK_REPLY_TEMPLATE },
      });
    }
  });
});
