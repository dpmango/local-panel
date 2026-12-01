import { Select } from '@kobalte/core/select'
import { createMemo, createSignal, onCleanup, onMount, Show } from 'solid-js'

import { Icon } from './ui.tsx'

type SelectOption = { value: string; label: string; flag?: string; lang?: string }
type SelectControlProps = {
  options: readonly SelectOption[]
  value: string
  onChange(value: string): void
  label: string
  id?: string
  name?: string
  title?: string
  class?: string
  disabled?: boolean
  iconOnly?: boolean
}

export function SelectControl(props: SelectControlProps) {
  let trigger!: HTMLButtonElement
  const selected = createMemo(
    () => props.options.find((option) => option.value === props.value) ?? null,
  )
  const [open, setOpen] = createSignal(false)
  const close = () => setOpen(false)
  onMount(() => window.addEventListener('hashchange', close))
  onCleanup(() => window.removeEventListener('hashchange', close))
  return (
    <Select
      class={`select-control${props.class ? ` ${props.class}` : ''}`}
      options={[...props.options]}
      optionValue={(option) => {
        // Kobalte reserves an empty collection key for its placeholder.
        return `option:${option.value}`
      }}
      optionTextValue="label"
      value={selected()}
      onChange={(option) => {
        if (option && option.value !== props.value) props.onChange(option.value)
      }}
      open={open()}
      onOpenChange={setOpen}
      disabled={props.disabled}
      name={props.name}
      disallowEmptySelection
      placement="bottom-end"
      gutter={8}
      modal={false}
      fitViewport
      itemComponent={(itemProps) => (
        <Select.Item item={itemProps.item} class="select-option">
          <Show when={itemProps.item.rawValue.flag}>
            {(flag) => (
              <span class="select-flag" aria-hidden="true">
                {flag()}
              </span>
            )}
          </Show>
          <Select.ItemLabel class="select-option-label" lang={itemProps.item.rawValue.lang}>
            {itemProps.item.rawValue.label}
          </Select.ItemLabel>
          <Select.ItemIndicator class="select-option-check">
            <Icon name="check" />
          </Select.ItemIndicator>
        </Select.Item>
      )}
    >
      <Select.Trigger
        ref={trigger}
        id={props.id}
        class="select-trigger"
        aria-label={props.label}
        title={props.title}
      >
        <Select.Value class="select-value">
          <Show when={selected()?.flag}>
            {(flag) => (
              <span class="select-flag" aria-hidden="true">
                {flag()}
              </span>
            )}
          </Show>
          <span class={props.iconOnly ? 'sr-only' : 'select-value-label'}>{selected()?.label}</span>
        </Select.Value>
        <Select.Icon class="select-caret">
          <Icon name="chevron-down" />
        </Select.Icon>
      </Select.Trigger>
      <Show when={props.name}>
        <input type="hidden" name={props.name} value={props.value} disabled={props.disabled} />
      </Show>
      <Select.Portal mount={trigger?.closest('dialog') ?? undefined}>
        <Select.Content class="select-menu">
          <Select.Listbox class="select-listbox" aria-label={props.label} />
        </Select.Content>
      </Select.Portal>
    </Select>
  )
}
