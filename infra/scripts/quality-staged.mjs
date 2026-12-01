import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { ESLint } from 'eslint';
import * as prettier from 'prettier';

const git = (...args) =>
  execFileSync('git', ['--literal-pathspecs', ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const paths = (output) => output.split('\0').filter(Boolean);
const isCode = /\.(?:[cm]?[jt]s|[jt]sx)$/i;

async function main() {
  const mode = process.argv[2];
  if (mode !== '--check' && mode !== '--fix') throw new Error('Use --check or --fix.');
  const root = realpathSync(git('rev-parse', '--show-toplevel').trim());
  process.chdir(root);
  const staged = paths(git('diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z', '--'));
  const unstaged = new Set(paths(git('diff', '--name-only', '-z', '--')));
  const mixed = staged.filter((path) => unstaged.has(path));
  if (mixed.length) {
    throw new Error(
      'Partially staged files cannot be safely auto-formatted. Stage or stash the remaining hunks:\n' +
        mixed.join('\n'),
    );
  }
  const lint = new ESLint({ cwd: root, fix: mode === '--fix' });
  const verify = new ESLint({ cwd: root, fix: false });
  const formatter = await verify.loadFormatter('stylish');
  const updates = [];
  const errors = [];
  const warnings = [];
  for (const path of staged) {
    const absolute = resolve(root, path);
    // Do not follow symlinks, submodules, or paths outside the checkout.
    if (!lstatSync(absolute).isFile() || !realpathSync(absolute).startsWith(root + sep)) continue;
    const info = await prettier.getFileInfo(absolute, {
      ignorePath: [resolve(root, '.gitignore'), resolve(root, '.prettierignore')],
    });
    const shouldFormat = !info.ignored && !!info.inferredParser;
    const shouldLint = isCode.test(path) && !(await lint.isPathIgnored(absolute));
    if (!shouldFormat && !shouldLint) continue;
    const original = readFileSync(absolute, 'utf8');
    let content = original;
    if (shouldLint && mode === '--fix') {
      const [result] = await lint.lintText(content, { filePath: absolute });
      content = result.output ?? content;
    }
    if (shouldFormat) {
      const options = await prettier.resolveConfig(absolute, { editorconfig: true });
      content = await prettier.format(content, { ...options, filepath: absolute });
    }
    if (shouldLint) {
      const results = await verify.lintText(content, { filePath: absolute });
      for (const result of results) {
        if (result.errorCount) errors.push(result);
        else if (result.warningCount) warnings.push(result);
      }
    }
    if (content !== original) {
      if (mode === '--check') console.error('Formatting required: ' + path);
      updates.push({ path, absolute, original, content });
    }
  }
  if (warnings.length) console.log(formatter.format(warnings));
  if (errors.length) {
    console.error(formatter.format(errors));
    throw new Error('Fix ESLint errors before committing. No files were rewritten or staged.');
  }
  if (mode === '--check' && updates.length) throw new Error('Run pnpm quality:staged:fix.');
  // Check every target again before writing anything; never stage unstaged edits.
  for (const update of updates) {
    if (
      readFileSync(update.absolute, 'utf8') !== update.original ||
      paths(git('diff', '--name-only', '-z', '--', update.path)).length
    ) {
      throw new Error('File changed during validation: ' + update.path);
    }
  }
  for (const { path, absolute, content } of updates) {
    writeFileSync(absolute, content, 'utf8');
    git('add', '--', path);
    console.log('Formatted and staged: ' + path);
  }
  console.log('Staged quality check passed (' + staged.length + ' paths).');
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
