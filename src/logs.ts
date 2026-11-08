import { open, realpath } from 'node:fs/promises';
import { basename, resolve, sep } from 'node:path';
import { constants } from 'node:fs';

export const MAX_LOG_BYTES = 256 * 1024;
export type LogFile = { id: string; label: string; path: string; root: string };
export class LogError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export function redact(text: string): string {
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)([^\s/@]+)@/gi, '$1[скрыто]@')
    .replace(/(^|\n)(\s*(?:authorization|cookie|set-cookie)\s*:\s*)[^\r\n]*/gi, '$1$2[скрыто]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [скрыто]')
    .replace(/\b\d{7,12}:[A-Za-z0-9_-]{25,}\b/g, '[токен скрыт]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[JWT скрыт]')
    .replace(/(["']?(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token|authorization|cookie|set-cookie|session[_-]?id)["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;&}\]]+)/gi, '$1[скрыто]')
    .replace(/([?&](?:key|auth|signature|session)\s*=)[^&\s]+/gi, '$1[скрыто]');
}

export async function tailLog(source: LogFile, lines = 200) {
  if (!Number.isInteger(lines) || lines < 1 || lines > 500) throw new LogError('Допустимо от 1 до 500 строк');
  const root = await realpath(source.root);
  const filename = resolve(source.path);
  if (basename(filename).startsWith('.env')) throw new LogError('Этот файл не является логом', 403);
  let actual: string;
  try { actual = await realpath(filename); }
  catch (error: any) {
    if (error.code === 'ENOENT') return { source: source.id, label: source.label, lines: [], truncated: false, updatedAt: new Date().toISOString(), missing: true };
    throw new LogError('Не удалось открыть источник логов', 403);
  }
  if (basename(actual).startsWith('.env')) throw new LogError('Этот файл не является логом', 403);
  if (!actual.startsWith(root + sep)) throw new LogError('Лог находится за пределами проекта', 403);
  const file = await open(actual, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new LogError('Источник не является обычным файлом', 403);
    const bytes = Math.min(stat.size, MAX_LOG_BYTES);
    const start = stat.size - bytes;
    const buffer = Buffer.alloc(bytes);
    const result = await file.read(buffer, 0, bytes, start);
    let text = buffer.subarray(0, result.bytesRead).toString('utf8');
    if (start > 0) text = text.includes('\n') ? text.slice(text.indexOf('\n') + 1) : '';
    const parts = text.split(/\r?\n/);
    if (parts.at(-1) === '') parts.pop();
    return {
      source: source.id, label: source.label,
      lines: parts.slice(-lines).map(line => redact(line.slice(0, 8192))),
      truncated: start > 0 || parts.length > lines,
      updatedAt: stat.mtime.toISOString(), missing: false,
    };
  } finally { await file.close(); }
}
