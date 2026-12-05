import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { runCommand } from '../src/system.ts'

if (process.platform !== 'darwin') process.exit(0)

const root = resolve(import.meta.dir, '..')
const app = join(root, 'data', 'Local Panel.app')
const source = join(root, 'native', 'notifications.swift')
const svg = await readFile(join(root, 'native', 'notifications-icon.svg'), 'utf8')
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.local-panel.notifications</string>
<key>CFBundleName</key><string>Local Panel</string>
<key>CFBundleDisplayName</key><string>Local Panel</string>
<key>CFBundleExecutable</key><string>notify</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>LSUIElement</key><true/>
<key>LSMinimumSystemVersion</key><string>11.0</string>
</dict></plist>`
const hash = createHash('sha256')
  .update(await readFile(source))
  .update(svg)
  .update(plist)
  .digest('hex')
const marker = join(app, 'Contents', 'Resources', 'source.sha256')
if (
  (await readFile(marker, 'utf8').catch(() => '')) === hash &&
  (await Bun.file(join(app, 'Contents', 'MacOS', 'notify')).exists())
) {
  const signed = await runCommand(['/usr/bin/codesign', '--verify', '--strict', app]).then(
    () => true,
    () => false,
  )
  if (signed) {
    console.log('Local Panel notifications: current')
    process.exit(0)
  }
}

const work = await mkdtemp(join(tmpdir(), 'local-panel-icon-'))
try {
  await mkdir(join(app, 'Contents', 'MacOS'), { recursive: true })
  await mkdir(join(app, 'Contents', 'Resources'), { recursive: true })
  await writeFile(join(app, 'Contents', 'Info.plist'), plist)
  const iconset = join(work, 'AppIcon.iconset')
  await mkdir(iconset)
  const svgPath = join(work, 'icon.svg'),
    pngPath = join(work, 'icon.png')
  await writeFile(svgPath, svg.replace('<svg ', '<svg width="1024" height="1024" '))
  await runCommand(['/usr/bin/sips', '-s', 'format', 'png', svgPath, '--out', pngPath])
  for (const size of [16, 32, 128, 256, 512])
    for (const scale of [1, 2]) {
      await runCommand([
        '/usr/bin/sips',
        '-z',
        String(size * scale),
        String(size * scale),
        pngPath,
        '--out',
        join(iconset, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`),
      ])
    }
  await runCommand([
    '/usr/bin/iconutil',
    '-c',
    'icns',
    iconset,
    '-o',
    join(app, 'Contents', 'Resources', 'AppIcon.icns'),
  ])
  await runCommand(
    ['/usr/bin/xcrun', 'swiftc', '-O', source, '-o', join(app, 'Contents', 'MacOS', 'notify')],
    [0],
    60_000,
    'inherit',
  )
  await writeFile(marker, hash)
  await runCommand([
    '/usr/bin/codesign',
    '--force',
    '--sign',
    '-',
    '--identifier',
    'local.local-panel.notifications',
    app,
  ])
  await runCommand([
    '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',
    '-f',
    app,
  ])
  console.log('Local Panel notifications: built')
} finally {
  await rm(work, { recursive: true, force: true })
}
