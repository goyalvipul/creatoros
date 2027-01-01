/** Baked at build time. The preview image sets this to 1. A normal build leaves the current shell. */
export function uxV5(): boolean {
  return process.env.NEXT_PUBLIC_CREATOROS_UX_V5 === '1' && !uxRibbon();
}

/**
 * Baked at build time for the parallel Kemokem Ribbon UX app (`--profile ribbon`).
 * Uses the exact same live API, database, auth, media streams, and Creative Studio
 * without modifying or replacing the production `web` container.
 */
export function uxRibbon(): boolean {
  return process.env.NEXT_PUBLIC_CREATOROS_UX_RIBBON === '1';
}
