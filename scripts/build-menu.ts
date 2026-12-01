import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { runCommand } from '../src/system.ts'

if (process.platform !== 'darwin') process.exit(0)

const root = resolve(import.meta.dir, '..')
await runCommand(
  [process.execPath, join(root, 'scripts', 'build-notifications.ts')],
  [0],
  120_000,
  'inherit',
)
const app = join(root, 'data', 'Local Panel Menu.app')
const sources = [
  'menu-models.swift',
  'menu-client.swift',
  'menu-status.swift',
  'menu-views.swift',
  'menu.swift',
].map((name) => join(root, 'native', name))
const localeFiles = ['en', 'de', 'es', 'fr', 'ja', 'pt-BR', 'zh-CN'].map((language) =>
  join(root, 'locales', `system-${language}.json`),
)
const version = (await Bun.file(join(root, 'package.json')).json()).version
const icon = join(root, 'data', 'Local Panel.app', 'Contents', 'Resources', 'AppIcon.icns')
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.local-panel.menu</string>
<key>CFBundleName</key><string>Local Panel Menu</string>
<key>CFBundleDisplayName</key><string>Local Panel Menu</string>
<key>CFBundleExecutable</key><string>local-panel-menu</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>${version}</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundleDevelopmentRegion</key><string>en</string>
<key>CFBundleLocalizations</key><array><string>en</string><string>ru</string><string>zh-CN</string><string>de</string><string>es</string><string>fr</string><string>ja</string><string>pt-BR</string></array>
<key>LSUIElement</key><true/>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>`
const hash = createHash('sha256')
  .update(plist)
  .update(await readFile(icon))
for (const source of [...sources, ...localeFiles]) hash.update(await readFile(source))
const digest = hash.digest('hex')
if (
  (await readFile(join(app, 'Contents', 'Resources', 'source.sha256'), 'utf8').catch(() => '')) ===
    digest &&
  (await Bun.file(join(app, 'Contents', 'MacOS', 'local-panel-menu')).exists())
) {
  console.log('Local Panel Menu: current')
  process.exit(0)
}

const work = await mkdtemp(join(root, 'data', '.menu-build-'))
const staging = join(work, 'Local Panel Menu.app')
try {
  await mkdir(join(staging, 'Contents', 'MacOS'), { recursive: true })
  await mkdir(join(staging, 'Contents', 'Resources'), { recursive: true })
  await writeFile(join(staging, 'Contents', 'Info.plist'), plist)
  await copyFile(icon, join(staging, 'Contents', 'Resources', 'AppIcon.icns'))
  for (const file of localeFiles)
    await copyFile(file, join(staging, 'Contents', 'Resources', file.split('/').at(-1)!))
  const target = `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macosx13.0`
  await runCommand(
    [
      '/usr/bin/xcrun',
      'swiftc',
      '-O',
      '-parse-as-library',
      '-target',
      target,
      ...sources,
      '-o',
      join(staging, 'Contents', 'MacOS', 'local-panel-menu'),
    ],
    [0],
    120_000,
    'inherit',
  )
  await writeFile(join(staging, 'Contents', 'Resources', 'source.sha256'), digest)
  await runCommand([
    '/usr/bin/codesign',
    '--force',
    '--sign',
    '-',
    '--identifier',
    'local.local-panel.menu',
    staging,
  ])
  const previous = join(work, 'previous.app')
  const existed = await Bun.file(join(app, 'Contents', 'Info.plist')).exists()
  if (existed) await rename(app, previous)
  try {
    await rename(staging, app)
  } catch (error) {
    if (existed) await rename(previous, app)
    throw error
  }
  await runCommand([
    '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',
    '-f',
    app,
  ])
  console.log('Local Panel Menu: built')
} finally {
  await rm(work, { recursive: true, force: true })
}
