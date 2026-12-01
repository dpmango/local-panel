import { basename } from 'node:path'

const children = new Set<ReturnType<typeof Bun.spawn>>()
export async function runCommand(
  args: string[],
  allowedExits = [0],
  timeoutMs = 3500,
  stderr: 'ignore' | 'inherit' = 'ignore',
): Promise<string> {
  const child = Bun.spawn(args, {
    stdout: 'pipe',
    stderr,
    env: { ...process.env, LC_ALL: args[0] === '/usr/sbin/lsof' ? 'en_US.UTF-8' : 'C' },
  })
  children.add(child)
  const name = basename(args[0]!)
  let timedOut = false
  const timer = setTimeout(() => {
    if (child.exitCode != null || child.signalCode != null) return
    timedOut = true
    child.kill()
  }, timeoutMs)
  try {
    const reader = child.stdout.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 2 * 1024 * 1024) {
        child.kill()
        throw new Error('Слишком большой ответ системной команды')
      }
      chunks.push(value)
    }
    const exit = await child.exited
    if (timedOut) throw new Error(`Команда ${name} превысила время ожидания (${timeoutMs} мс)`)
    if (child.signalCode)
      throw new Error(`Команда ${name} остановлена сигналом ${child.signalCode}`)
    if (!allowedExits.includes(exit)) throw new Error(`Команда ${name} завершилась с кодом ${exit}`)
    return Buffer.concat(chunks).toString('utf8')
  } finally {
    clearTimeout(timer)
    children.delete(child)
  }
}
export function stopCommands() {
  for (const child of children) child.kill()
}
