import { defineConfig } from 'tsup';
export default defineConfig({
  entry: { 'kemokem-video-worker': '../../packages/services/src/ugc-video-worker.ts' },
  format: ['cjs'],
  target: 'node22',
  platform: 'node',
  outDir: '../scanner-agent/dist',
  clean: false,
  noExternal: [/.*/],
  outExtension: () => ({ js: '.cjs' }),
});
