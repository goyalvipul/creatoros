import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const root = git('rev-parse', '--show-toplevel');
process.chdir(root);
let existing;
try {
  existing = git('config', '--get', 'core.hooksPath');
} catch (error) {
  if (error.status !== 1) throw error;
}
if (existing && existing !== '.githooks') {
  throw new Error(
    'A custom Git hooks directory is already configured. Integrate the Kemokem pre-commit hook manually.',
  );
}
if (!existing) {
  const hooks = git('rev-parse', '--git-path', 'hooks');
  if (existsSync(hooks) && readdirSync(hooks).some((name) => !name.endsWith('.sample'))) {
    throw new Error('Existing Git hooks found. Integrate the Kemokem hook manually; none were replaced.');
  }
  git('config', '--local', 'core.hooksPath', '.githooks');
}
console.log('Kemokem Git hooks enabled for this checkout.');
