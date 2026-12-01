import { For, Show } from 'solid-js'

import { aiIconPaths } from '../assets/ai-icon-paths.ts'

type Brand = keyof typeof aiIconPaths
type Icon = Brand | 'aider' | 'llama' | 'unknown'

const colors: Record<Icon, string> = {
  openai: '#9ebce7',
  claude: '#e5a487',
  deepseek: '#9aa5ff',
  gemini: '#c4adeb',
  grok: '#cad2dd',
  opencode: '#9cc6a0',
  ollama: '#86c7c9',
  lmstudio: '#d4bb86',
  llama: '#e29eaa',
  aider: '#a9b5ed',
  vllm: '#b7c991',
  meta: '#83aff9',
  nvidia: '#a9c876',
  mistral: '#eab073',
  qwen: '#bda7fc',
  zai: '#b5bcc9',
  cursor: '#cbd3df',
  copilot: '#b2a7f2',
  cline: '#a1ccae',
  unknown: 'var(--muted)',
}

const aliases: [Brand, RegExp][] = [
  ['openai', /^(openai|chatgpt|codex|gpt|o[134])\b/],
  ['claude', /^(anthropic|claude)\b/],
  ['deepseek', /^(deepseek|dsh)\b/],
  ['gemini', /^(google|gemini|gemma)\b/],
  ['grok', /^(xai|grok)\b/],
  ['meta', /^(meta|llama)\b/],
  ['nvidia', /^(nvidia|nemotron)\b/],
  ['mistral', /^(mistral|ministral|magistral|codestral|devstral|mixtral)\b/],
  ['qwen', /^(qwen\d*|alibaba)\b/],
  ['zai', /^(z-ai|zhipu|glm)\b/],
  ['copilot', /^(github-copilot|github copilot)\b/],
  ['lmstudio', /^lm studio\b/],
]

function iconFor(id: string): Icon {
  const name = id.toLowerCase().trim().split('/').pop() ?? ''
  if (Object.hasOwn(colors, name)) return name as Icon
  return aliases.find(([, pattern]) => pattern.test(name.replaceAll('_', '-')))?.[0] ?? 'unknown'
}

export const aiToolColor = (id: string) => colors[iconFor(id)]

const fallbackPaths: Record<'aider' | 'llama' | 'unknown', string> = {
  aider: 'm4 7 5 5-5 5m8 0h8',
  llama: 'M6 3v3m6-3v3m6-3v3M6 18v3m6-3v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3M6 6h12v12H6z',
  unknown: 'M5 5h14v14H5zM9 9h6v6H9z',
}

export function AiToolIcon(props: { id: string }) {
  const icon = () => iconFor(props.id)
  const paths = (): { d: string; opacity?: number }[] | undefined => aiIconPaths[icon() as Brand]
  return (
    <span class="ai-tool-icon" style={{ '--ai-tool-color': colors[icon()] }} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd">
        <Show
          when={paths()}
          fallback={
            <path
              d={fallbackPaths[icon() as keyof typeof fallbackPaths]}
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          }
        >
          {(items) => (
            <For each={items()}>{(path) => <path d={path.d} fill-opacity={path.opacity} />}</For>
          )}
        </Show>
      </svg>
    </span>
  )
}
