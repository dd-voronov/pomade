// Pomade — the `pomade` command's built entry (docs/HOST-API.md §2). Built by electron-vite next to
// the main process (out/main/pomade.js) and run by the `pomade` shim in a Pomade's command folder
// with Pomade's runtime (`ELECTRON_RUN_AS_NODE`), so a packaged Pomade's command needs no Node and
// no source checkout. A source checkout's `bin/pomade` runs `pomade.ts` under Node instead.

import { builtFlavor } from '../git-core/pomade-homes.ts'
import { main } from './pomade.ts'

main(process.argv.slice(2), undefined, undefined, builtFlavor(__dirname)).then(
  (code) => {
    process.exitCode = code
  },
  (err: unknown) => {
    process.stderr.write(`pomade: ${(err as Error)?.stack ?? String(err)}\n`)
    process.exitCode = 1
  }
)
