export type SkillJson = { name: string; instructions: string };

/** Keep the portable file contract aligned with the strict shared skill API. */
export function parseSkillJson(text: string): SkillJson {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Invalid skill JSON.');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    throw new Error('Skill JSON must be an object with name and instructions.');
  const keys = Object.keys(raw);
  if (keys.length !== 2 || !keys.includes('name') || !keys.includes('instructions'))
    throw new Error('Skill JSON must contain only name and instructions.');
  const { name, instructions } = raw as Record<string, unknown>;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100)
    throw new Error('Skill name must contain 1–100 characters.');
  if (typeof instructions !== 'string' || !instructions.trim() || instructions.trim().length > 4000)
    throw new Error('Skill instructions must contain 1–4000 characters.');
  return { name: name.trim(), instructions: instructions.trim() };
}
