import { bundle } from '@remotion/bundler';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, mkdtemp, cp, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
// Cache only code and bundled fonts, never campaign assets. Invalidate on source/dependency changes.
export async function bundleForJob(jobDir, publicDir, status = console.log) {
  const hash = createHash('sha256');
  for (const path of [
    'apps/web/creative-renderer/entry.tsx',
    'apps/web/creative-renderer/CreativeComposition.tsx',
    'apps/web/creative-renderer/AnimationScene.tsx',
    'packages/domain/src/animation.ts',
    'packages/domain/src/product-cutout.ts',
    'apps/web/creative-renderer/LiveDepthMatte.tsx',
    'apps/web/creative-renderer/CaptionLayer.tsx',
    'apps/web/creative-renderer/CaptionIcon.tsx',
    'apps/web/creative-renderer/font-loader.ts',
    'packages/domain/src/ugc-captions.ts',
    'packages/domain/src/ugc-creative.ts',
    'apps/web/package.json',
    'packages/domain/package.json',
    'pnpm-lock.yaml',
  ])
    hash.update(path).update(await readFile(join(repo, path)));
  hash.update(process.platform).update(process.arch).update(process.versions.node);
  const key = hash.digest('hex');
  const root = resolve(process.env.UGC_CREATIVE_BUNDLE_CACHE || join(here, '.bundle-cache'));
  await mkdir(root, { recursive: true, mode: 0o700 });
  const cache = join(root, key);
  const ready = async () =>
    (await readFile(join(cache, '.ready'), 'utf8').catch(() => '')) === key &&
    (await stat(join(cache, 'index.html')).catch(() => null))?.isFile();
  if (!(await ready())) {
    status('Building reusable Remotion bundle (first use or changed code)');
    const temp = await mkdtemp(join(root, '.build-'));
    try {
      const empty = join(temp, 'empty');
      await mkdir(empty);
      const build = join(temp, 'bundle');
      await bundle({
        entryPoint: join(here, 'entry.tsx'),
        publicDir: empty,
        outDir: build,
        onProgress: () => {},
      });
      await writeFile(join(build, '.ready'), key);
      try {
        await rename(build, cache);
      } catch (e) {
        if (!(await ready())) throw e;
      }
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  } else status('Reusing cached Remotion bundle');
  // Isolated per-job copy so concurrent jobs cannot see each other's product media.
  const out = join(jobDir, 'creative-bundle');
  await cp(cache, out, { recursive: true });
  await cp(publicDir, join(out, 'public'), { recursive: true });
  return out;
}
