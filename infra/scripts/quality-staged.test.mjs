import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const script = fileURLToPath(new URL('./quality-staged.mjs', import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'kemokem-quality-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const write = (path, content) => writeFileSync(join(cwd, path), content);
  const read = (path) => readFileSync(join(cwd, path), 'utf8');
  const run = (mode) => spawnSync(process.execPath, [script, mode], { cwd, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.name', 'Quality test');
  git('config', 'user.email', 'quality@example.invalid');
  git('config', 'core.hooksPath', '.no-hooks');
  write('.gitignore', 'ignored.js\n');
  write('.prettierignore', '');
  write('.prettierrc.json', '{"singleQuote":true,"semi":true}\n');
  write('eslint.config.mjs', 'export default [{files:["**/*.js"],rules:{"no-debugger":"error"}}];\n');
  git('add', '.');
  git('commit', '-qm', 'Fixture');
  return { git, write, read, run };
}

test('formats and stages only fully staged files', (t) => {
  const f = fixture(t);
  f.write('example file.js', 'export const  value = "yes"\n');
  f.write('untouched.js', 'export const  untouched = "no"\n');
  f.git('add', '--', 'example file.js');
  const before = f.run('--check');
  assert.notEqual(before.status, 0);
  assert.match(before.stderr, /Formatting required/);
  const result = f.run('--fix');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(f.git('show', ':example file.js'), "export const value = 'yes';\n");
  assert.equal(f.read('untouched.js'), 'export const  untouched = "no"\n');
  assert.equal(f.run('--check').status, 0);
});

test('rejects partial staging without touching the worktree or index', (t) => {
  const f = fixture(t);
  f.write('mixed.js', 'export const  a=1\n');
  f.git('add', 'mixed.js');
  const staged = f.git('show', ':mixed.js');
  f.write('mixed.js', 'export const  a=1\nexport const b=2\n');
  const result = f.run('--fix');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Partially staged/);
  assert.equal(f.git('show', ':mixed.js'), staged);
  assert.equal(f.read('mixed.js'), 'export const  a=1\nexport const b=2\n');
});

test('non-fixable ESLint errors block commits without staging other fixes', (t) => {
  const f = fixture(t);
  f.write('format.js', 'export const  a=1\n');
  f.write('bad.js', 'debugger;\n');
  f.git('add', 'format.js', 'bad.js');
  const result = f.run('--fix');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /no-debugger/);
  assert.equal(f.git('show', ':format.js'), 'export const  a=1\n');
  assert.equal(f.read('format.js'), 'export const  a=1\n');
});
