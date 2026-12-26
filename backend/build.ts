import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'esbuild'

// Shared files have a hash in their name, so those of older builds would pile up.
await rm(join(import.meta.dirname, 'dist'), { recursive: true, force: true })

/** Joins the server and the shared code into a few files for production. The packages from npm stay outside. */
await build({
  absWorkingDir: import.meta.dirname,
  entryPoints: ['src/main.ts', 'src/cli.ts'],
  outdir: 'dist',
  bundle: true,
  // Without it, everything would be in one file, and that would load the packages of all storages at the start.
  splitting: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  sourcemap: true,
  packages: 'external',
  // The package of this repository is TypeScript, so it has to come along.
  alias: { '@webshop/shared': '../shared/src/index.ts' },
})
