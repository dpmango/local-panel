import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { locales, resolveLocale, translate, translateRendered } from '../src/i18n.ts';
import { initialLocale } from '../web/i18n.ts';

const catalog = (language: string): Record<string, string> => JSON.parse(readFileSync(new URL(`../locales/web-${language}.json`, import.meta.url), 'utf8'));
const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

describe('interface languages', () => {
  test('first visit uses supported browser preferences, explicit selection wins and unknown languages fall back to English', () => {
    expect(initialLocale(['it-IT', 'de-AT', 'en-US'])).toBe('de');
    expect(initialLocale(['zh-Hans-CN'])).toBe('zh-CN');
    expect(initialLocale(['pt-PT'])).toBe('pt-BR');
    expect(initialLocale(['fr-CA'], 'ja')).toBe('ja');
    expect(initialLocale(['es-MX'], 'invalid')).toBe('es');
    expect(initialLocale([])).toBe('en');
    expect(resolveLocale(['ko-KR'])).toBe('en');
  });

  test('every web catalogue contains the same nonempty messages and interpolation placeholders', () => {
    const reference = catalog('en');
    for (const language of locales) {
      const entries = catalog(language);
      expect(Object.keys(entries).sort(), language).toEqual(Object.keys(reference).sort());
      for (const [key, value] of Object.entries(entries)) {
        expect(value.trim().length, `${language}: ${key}`).toBeGreaterThan(0);
        expect(placeholders(value), `${language}: ${key}`).toEqual(placeholders(key));
        if (language !== 'ru') expect(/[А-Яа-яЁё]/.test(value), `${language}: ${key}`).toBe(false);
      }
    }
  });

  test('known messages translate while interpolation retains user text literally', () => {
    expect(translate('en', 'Проекты')).toBe('Projects');
    expect(translate('de', 'Проекты')).toBe('Projekte');
    expect(translate('en', 'Настроить {0}', { '0': '<img src=x> $& {1}' })).toBe('Configure <img src=x> $& {1}');
    expect(translateRendered('en', 'Проверь поле «Название проекта»')).toBe('Check field “Project name”');
    expect(translateRendered('en', 'A user-defined project name')).toBe('A user-defined project name');
    expect(translate('ru', ' / время MSK')).toBe(' / местное время');
  });
});
