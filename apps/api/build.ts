import { build } from 'esbuild'

/** Joins the server and the shared contracts into two files for production. The packages from npm stay outside. */
await build({
  absWorkingDir: import.meta.dirname,
  entryPoints: ['src/main.ts', 'src/cli.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  sourcemap: true,
  packages: 'external',
  // The package of this repository is TypeScript, so it has to come along.
  alias: { '@webshop/contracts': '../../packages/contracts/src/index.ts' },
})
