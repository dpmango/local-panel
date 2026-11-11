import { open, realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import type { LogEntry, Project, ProjectLog } from './types.ts';
import { noEnv } from './config.ts';

export const MAX_LOG_BYTES = 256 * 1024;
export type LogFile = { id: string; label: string; path: string; root: string };
export class LogError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

function maskFields(text: string): string {
  const fields = /\b(authorization|cookie|set-cookie|password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token|session(?:[_-]?id)?|sid|csrf|xsrf)(["']?)[ \t]*[:=][ \t]*/gi;
  let cursor = 0, output = '', match: RegExpExecArray | null;
  while ((match = fields.exec(text))) {
    let start = fields.lastIndex, end = start;
    const next = text.slice(start).match(/^\s*([\[{'"`])/);
    if (next) start += next[0].length - 1;
    const opener = text[start];
    const structured = opener === '[' || opener === '{' || opener === '"' || opener === "'" || opener === '`';
    let quote = '', escaped = false;
    const stack: string[] = [];
    if (structured) {
      end = text.length;
      for (let i = start; i < text.length; i++) {
        const char = text[i]!;
        if (quote) {
          if (escaped) escaped = false;
          else if (char === '\\') escaped = true;
          else if (char === quote) { quote = ''; if (!stack.length) { end = i + 1; break; } }
        } else if (char === '"' || char === "'" || char === '`') quote = char;
        else if (char === '[' || char === '{') stack.push(char === '[' ? ']' : '}');
        else if (char === stack.at(-1)) { stack.pop(); if (!stack.length) { end = i + 1; break; } }
      }
      if (opener === '"' || opener === "'" || opener === '`') {
        let continuation: RegExpMatchArray | null;
        while ((continuation = text.slice(end).match(/^[ \t]*\+[ \t\r\n]*(['"`])/))) {
          const begin = end + continuation[0].length - 1;
          const delimiter = text[begin];
          let escaped = false;
          end = text.length;
          for (let i = begin + 1; i < text.length; i++) {
            if (escaped) escaped = false;
            else if (text[i] === '\\') escaped = true;
            else if (text[i] === delimiter) { end = i + 1; break; }
          }
        }
      }
    } else if (/^(authorization|cookie|set-cookie)$/i.test(match[1]!)) {
      end = text.indexOf('\n', start);
      if (end < 0) end = text.length;
      while (end < text.length) {
        const following = text.slice(end + 1).match(/^[ \t]+[^\n]*/)?.[0];
        if (!following || /^\s*(?:[\w-]+|['"][^'"]+['"])\s*:|^\s*[}\]]/.test(following)) break;
        end += 1 + following.length;
      }
    } else {
      end = start + (text.slice(start).match(/^[^\s,;&}\]]*/)?.[0].length ?? 0);
    }
    const delimiter = opener === '"' || opener === "'" || opener === '`' ? opener : match[2] || (structured ? '"' : '');
    output += text.slice(cursor, start) + delimiter + '[скрыто]' + delimiter;
    cursor = end;
    fields.lastIndex = Math.max(end, fields.lastIndex);
  }
  return output + text.slice(cursor);
}

export function redact(text: string): string {
  return maskFields(text)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)([^\s/@]+)@/gi, '$1[скрыто]@')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [скрыто]')
    .replace(/\b\d{7,12}:[A-Za-z0-9_-]{25,}\b/g, '[токен скрыт]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[JWT скрыт]')
    .replace(/([?&](?:key|auth|signature|session)\s*=)[^&\s]+/gi, '$1[скрыто]');
}

export async function readProjectFile(source: Pick<LogFile, 'path' | 'root'>, maxBytes = MAX_LOG_BYTES, tail = true) {
  const root = await realpath(source.root);
  const filename = resolve(source.path);
  if (!noEnv(filename)) throw new LogError('Этот файл не является логом', 403);
  let actual: string;
  try { actual = await realpath(filename); }
  catch (error: any) {
    if (error.code === 'ENOENT') return { text: '', truncated: false, updatedAt: new Date().toISOString(), missing: true };
    throw new LogError('Не удалось открыть источник логов', 403);
  }
  if (!noEnv(actual)) throw new LogError('Этот файл не является логом', 403);
  if (!actual.startsWith(root + sep)) throw new LogError('Лог находится за пределами проекта', 403);
  const file = await open(actual, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new LogError('Источник не является обычным файлом', 403);
    if (!tail && stat.size > maxBytes) throw new LogError('Файл превышает допустимый размер');
    const bytes = Math.min(stat.size, maxBytes);
    const start = tail ? stat.size - bytes : 0;
    const buffer = Buffer.alloc(bytes);
    const result = await file.read(buffer, 0, bytes, start);
    let text = buffer.subarray(0, result.bytesRead).toString('utf8');
    if (start > 0) text = text.includes('\n') ? text.slice(text.indexOf('\n') + 1) : '';
    return { text, truncated: start > 0, updatedAt: stat.mtime.toISOString(), missing: false };
  } finally { await file.close(); }
}

export async function tailLog(source: LogFile, lines = 200, bytes = MAX_LOG_BYTES) {
  if (!Number.isInteger(lines) || lines < 1 || lines > 500) throw new LogError('Допустимо от 1 до 500 строк');
  const data = await readProjectFile(source, bytes);
  const parts = redact(data.text).split(/\r?\n/);
  if (parts.at(-1) === '') parts.pop();
  return { source: source.id, label: source.label, lines: parts.slice(-lines).map(line => line.slice(0, 8192)), truncated: data.truncated || parts.length > lines || parts.some(line => line.length > 8192), updatedAt: data.updatedAt, missing: data.missing };
}

export function logTimestamp(value: unknown): string | null {
  if (typeof value === 'number') {
    const n = value > 1e12 ? value : value > 1e9 ? value * 1000 : NaN;
    return Number.isFinite(n) && Number.isFinite(new Date(n).getTime()) ? new Date(n).toISOString() : null;
  }
  if (typeof value !== 'string') return null;
  const match = value.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})/);
  if (!match) return null;
  const date = new Date(match[0]);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function parseLogLine(line: string) {
  let record: Record<string, unknown> | null = null;
  try { const parsed = JSON.parse(line); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) record = parsed; } catch {}
  const at = logTimestamp(record?.occurred_at ?? record?.timestamp ?? record?.at ?? record?.ts ?? record?.time ?? line);
  const levelText = String(record?.level ?? record?.severity ?? line).toLowerCase();
  const level: LogEntry['level'] = /\berror\b|\bfatal\b|\bexception\b|\btraceback\b|\bfailed\b|\bfailure\b|job_error/.test(levelText) ? 'error' : /\bwarn(?:ing)?\b|job_partial/.test(levelText) ? 'warn' : /\binfo\b|\bdebug\b|\bready\b|\bstarted\b/.test(levelText) ? 'info' : 'unknown';
  let text = line;
  if (record) {
    const title = record.message ?? record.title ?? record.event ?? record.code;
    if (typeof title === 'string') text = `${record.code && record.code !== title ? `[${record.code}] ` : ''}${title}${record.stack ? `\n${record.stack}` : ''}`;
  }
  return { at, level, text: redact(text.slice(0, 16384)), code: String(record?.code ?? record?.event ?? record?.name ?? '') };
}

export async function projectLogs(project: Project, files: Map<string, LogFile>, lines = 200): Promise<ProjectLog> {
  if (!Number.isInteger(lines) || lines < 1 || lines > 500) throw new LogError('Допустимо от 1 до 500 записей');
  const availableSources = project.services.flatMap(service => service.logs.map(source => ({ service, source })));
  const sources = availableSources.slice(0, 24);
  const entries: LogEntry[] = [];
  const errors: ProjectLog['errors'] = [];
  let truncated = availableSources.length > sources.length;
  for (const { service, source } of sources) {
    const file = files.get(source.id);
    if (!file) continue;
    try {
      const data = await readProjectFile(file, Math.min(MAX_LOG_BYTES, Math.floor(1024 * 1024 / Math.max(1, sources.length))));
      if (data.missing) { errors.push({ source: source.label, error: 'Файл ещё не создан' }); continue; }
      truncated ||= data.truncated;
      const available = redact(data.text).split(/\r?\n/).filter(Boolean);
      truncated ||= available.length > 500 || available.some(line => line.length > 16384);
      const rawLines = available.slice(-500);
      let previous: LogEntry | undefined;
      for (let index = 0; index < rawLines.length; index++) {
        const raw = rawLines[index]!;
        const parsed = parseLogLine(raw);
        const continuation = !parsed.at && (/^\s+|^Traceback|^Caused by:|^During handling/.test(raw) || (previous?.level === 'error' && /^\w*(?:Error|Exception):/.test(raw)));
        if (continuation && previous) {
          const combined = previous.text + '\n' + parsed.text;
          truncated ||= combined.length > 32768;
          previous.text = combined.slice(0, 32768);
          if (parsed.level === 'error') previous.level = 'error';
          continue;
        }
        const entry: LogEntry = { id: createHash('sha256').update(source.id + ':' + index + ':' + raw).digest('hex').slice(0, 20), source: source.id, label: source.label, serviceId: service.id, serviceName: service.name, at: parsed.at, fileUpdatedAt: data.updatedAt, level: parsed.level, text: parsed.text };
        entries.push(entry); previous = entry;
      }
    } catch (error) { errors.push({ source: source.label, error: error instanceof LogError ? error.message : 'Источник недоступен' }); }
  }
  entries.sort((a, b) => Date.parse(a.at ?? a.fileUpdatedAt) - Date.parse(b.at ?? b.fileUpdatedAt));
  return { projectId: project.id, entries: entries.slice(-lines), truncated: truncated || entries.length > lines, updatedAt: new Date().toISOString(), errors };
}
