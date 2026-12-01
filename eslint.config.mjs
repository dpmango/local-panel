import babelParser from '@babel/eslint-parser'
import js from '@eslint/js'
import next from '@next/eslint-plugin-next'
import solid from 'eslint-plugin-solid'
import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'

export default defineConfig([
  globalIgnores([
    '.claude/**',
    '.codex/**',
    '.agents/**',
    'data/**',
    'dist/**',
    'docs/internal/**',
    'docs/.vitepress/**',
    'docs-site/.next/**',
    'docs-site/.source/**',
    'docs-site/out/**',
    'docs-site/next-env.d.ts',
  ]),
  js.configs.recommended,
  {
    files: ['src/config.ts', 'src/logs.ts', 'src/usage.ts'],
    // These parsers reject control characters or strip terminal escape sequences.
    rules: { 'no-control-regex': 'off' },
  },
  {
    files: ['**/*.{mjs,cjs,js,ts,tsx}'],
    languageOptions: { globals: { ...globals.node, Bun: 'readonly' } },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-useless-escape': ['error', { allowRegexCharacters: ['['] }],
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          babelrc: false,
          configFile: false,
          parserOpts: { plugins: ['typescript'] },
        },
      },
    },
    rules: { 'no-undef': 'off', 'no-unused-vars': 'off' },
  },
  {
    files: ['**/*.tsx'],
    languageOptions: {
      parserOptions: { babelOptions: { parserOpts: { plugins: ['typescript', 'jsx'] } } },
    },
  },
  {
    files: ['web/**/*.{ts,tsx}'],
    extends: [solid.configs['flat/typescript']],
    rules: { 'solid/reactivity': ['warn', { customReactiveFunctions: ['queueMicrotask'] }] },
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['docs-site/**/*.{ts,tsx,mjs}'],
    extends: [next.configs['core-web-vitals']],
    settings: { next: { rootDir: 'docs-site/' } },
    rules: { '@next/next/no-img-element': 'off' },
  },
])
