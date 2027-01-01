import { describe, expect, it } from 'vitest';
import {
  AGY_FALLBACK_ALLOWED_TASKS,
  readAgyFallbackConfig,
  verifyAgyFallbackBearer,
} from './ai-gateway-agy-fallback';

const VALID_TOKEN = 'a'.repeat(64);
const VALID_ORG = '11111111-1111-4111-8111-111111111111';

describe('agy fallback config and auth guards', () => {
  it('stays disabled when token or org ID is missing or invalid', () => {
    expect(readAgyFallbackConfig({})).toBeNull();
    expect(
      readAgyFallbackConfig({ KEMOKEM_AGY_FALLBACK_TOKEN: 'short', KEMOKEM_AGY_FALLBACK_ORG_ID: VALID_ORG }),
    ).toBeNull();
    expect(
      readAgyFallbackConfig({
        KEMOKEM_AGY_FALLBACK_TOKEN: VALID_TOKEN,
        KEMOKEM_AGY_FALLBACK_ORG_ID: 'not-a-uuid',
      }),
    ).toBeNull();
  });

  it('parses valid config and clamps fallback delay safely', () => {
    expect(
      readAgyFallbackConfig({
        KEMOKEM_AGY_FALLBACK_TOKEN: VALID_TOKEN,
        KEMOKEM_AGY_FALLBACK_ORG_ID: VALID_ORG,
      }),
    ).toEqual({
      enabled: true,
      token: VALID_TOKEN,
      orgId: VALID_ORG,
      afterSec: 180,
    });
    expect(
      readAgyFallbackConfig({
        KEMOKEM_AGY_FALLBACK_TOKEN: VALID_TOKEN,
        KEMOKEM_AGY_FALLBACK_ORG_ID: VALID_ORG,
        KEMOKEM_AGY_FALLBACK_AFTER_SEC: '5',
      })?.afterSec,
    ).toBe(30);
    expect(
      readAgyFallbackConfig({
        KEMOKEM_AGY_FALLBACK_TOKEN: VALID_TOKEN,
        KEMOKEM_AGY_FALLBACK_ORG_ID: VALID_ORG,
        KEMOKEM_AGY_FALLBACK_AFTER_SEC: '9999',
      })?.afterSec,
    ).toBe(1800);
  });

  it('validates bearer token with strict hex format and timing-safe equality', () => {
    expect(verifyAgyFallbackBearer(`Bearer ${VALID_TOKEN}`, VALID_TOKEN)).toBe(true);
    expect(verifyAgyFallbackBearer(`Bearer ${'b'.repeat(64)}`, VALID_TOKEN)).toBe(false);
    expect(verifyAgyFallbackBearer(VALID_TOKEN, VALID_TOKEN)).toBe(false);
    expect(verifyAgyFallbackBearer('Bearer not-hex', VALID_TOKEN)).toBe(false);
    expect(verifyAgyFallbackBearer(undefined, VALID_TOKEN)).toBe(false);
  });

  it('excludes paid RESEARCH tasks from subscription fallback', () => {
    expect(AGY_FALLBACK_ALLOWED_TASKS).not.toContain('RESEARCH');
    expect(AGY_FALLBACK_ALLOWED_TASKS).toContain('VIDEO_REVIEW');
    expect(AGY_FALLBACK_ALLOWED_TASKS).toContain('IMAGE_REVIEW');
    expect(AGY_FALLBACK_ALLOWED_TASKS).toContain('IMAGE_GENERATION');
  });
});
