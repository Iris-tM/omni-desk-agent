import { build } from 'esbuild';

await Promise.all([
  build({
    entryPoints: ['src/main/index.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    outfile: 'dist-electron/main.cjs',
  }),
  build({
    entryPoints: ['src/preload/index.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    outfile: 'dist-electron/preload.cjs',
  }),
]);

console.log('Electron main & preload built to dist-electron/.');
