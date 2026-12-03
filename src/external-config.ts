import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { Store } from './store.ts'

const [action, id, ...extra] = Bun.argv.slice(2)
if (!extra.length && ((action === 'set' && !id) || (action === 'remove' && id))) {
  const root = resolve(import.meta.dir, '..')
  const store = new Store(resolve(root, 'data/panel.sqlite'), () =>
    JSON.parse(readFileSync(resolve(root, 'projects.json'), 'utf8')),
  )
  try {
    if (action === 'set') store.saveExternalServer(JSON.parse(await Bun.stdin.text()))
    else store.deleteExternalServer(id!)
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Could not save external server')
    process.exitCode = 1
  } finally {
    store.close()
  }
} else {
  console.error('Usage: bun src/external-config.ts set < server.json | remove <server-id>')
  process.exitCode = 1
}
