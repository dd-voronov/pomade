// Pomade e2e — a file of this folder made loadable in Electron's main process: bundled with what it
// imports, `electron` left to the process that loads it. The bundle goes to the spec's own temp folder,
// so nothing of it reaches the app's build.

import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

interface Bundler {
  build(options: Record<string, unknown>): Promise<unknown>
}

/** Bundle `e2e/fixtures/<name>.ts` into `dir`; answers the file to load. */
export async function bundleForMain(name: string, dir: string): Promise<string> {
  // The bundler that Vite, which builds Pomade, brings.
  const fromHere = createRequire(__filename)
  const { build } = createRequire(fromHere.resolve('vite/package.json'))('esbuild') as Bundler
  const outfile = join(dir, `${name}.cjs`)
  await build({
    entryPoints: [resolve(__dirname, `${name}.ts`)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    outfile,
    logLevel: 'error'
  })
  return outfile
}
