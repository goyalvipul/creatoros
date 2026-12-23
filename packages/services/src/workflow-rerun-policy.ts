/** Only settled runs can be duplicated into a new execution. */
export function canRerunFromStart(state: string): boolean {
  return ['BLOCKED', 'FAILED', 'STOPPED', 'COMPLETED'].includes(state);
}
