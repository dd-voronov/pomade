// E-052 test keeper: pomade-kit's keeper library; identity, socket and owner key come from the
// backend's environment.
import { runKeeper } from 'pomade-kit/keeper'

await runKeeper({ version: '1' })
