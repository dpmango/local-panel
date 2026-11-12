import { basename } from 'node:path';

const children = new Set<ReturnType<typeof Bun.spawn>>();
export async function runCommand(args: string[], allowedExits = [0], timeoutMs = 3500): Promise<string> {
  const child = Bun.spawn(args, { stdout: 'pipe', stderr: 'ignore', env: { ...process.env, LC_ALL: args[0] === '/usr/sbin/lsof' ? 'en_US.UTF-8' : 'C' } });
  children.add(child);
  const timer = setTimeout(() => child.kill(), timeoutMs);
  try {
    const reader = child.stdout.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2 * 1024 * 1024) { child.kill(); throw new Error('Слишком большой ответ системной команды'); }
      chunks.push(value);
    }
    const exit = await child.exited;
    if (!allowedExits.includes(exit)) throw new Error(`Не удалось выполнить ${basename(args[0]!)}`);
    return Buffer.concat(chunks).toString('utf8');
  } finally { clearTimeout(timer); children.delete(child); }
}
export function stopCommands() { for (const child of children) child.kill(); }
