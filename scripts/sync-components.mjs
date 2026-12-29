/**
 * Copies the FRAX components from component-draft (their test bench, in the frax-player-playground
 * repo) into src/components, without tests. The copies are committed so the app builds on its own.
 *   npm run sync-components                                   (playground cloned as ../frax-player)
 *   COMPONENT_DRAFT=/path/to/component-draft npm run sync-components
 */
import { cpSync, existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const draft = join(process.env.COMPONENT_DRAFT ?? join(root, '..', 'frax-player', 'component-draft'), 'src')
const COMPONENTS = ['ClockTransport', 'Tracklist', 'VolumeControl', 'SetlistEditor']

if (!existsSync(draft)) throw new Error(`component-draft not found at ${draft}`)
for (const name of COMPONENTS) {
  const to = join(root, 'src', 'components', name)
  rmSync(to, { recursive: true, force: true })
  cpSync(join(draft, 'components', name), to, { recursive: true, filter: (src) => !src.endsWith('.test.ts') })
  console.log(`synced ${name}`)
}
cpSync(join(draft, 'theme.ts'), join(root, 'src', 'theme.ts'))
console.log('synced theme.ts')
