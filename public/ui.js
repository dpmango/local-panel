export const $ = id => document.getElementById(id);

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

export function icon(name) {
  const paths = {
    external: 'M10 3h7v7M17 3l-9 9M7 3H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3',
    logs: 'M5 4h10v12H5zM8 8h4M8 11h4',
    settings: 'M7 3h6l1 3 3 1v6l-3 1-1 3H7l-1-3-3-1V7l3-1 1-3zm3 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
    compact: 'M3 4h14v4H3zM3 12h14v4H3z',
    bell: 'M5 8a5 5 0 0 1 10 0v5l2 2H3l2-2V8zm3 9h4',
    plus: 'M10 3v14M3 10h14',
    copy: 'M7 3h10v11H7zM3 7v10h10',
    download: 'M10 3v10m-4-4 4 4 4-4M3 14v3h14v-3',
    edit: 'm4 13-1 4 4-1L17 6l-3-3L4 13zm8-8 3 3',
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', paths[name] || paths.logs);
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.4');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

export function replaceContent(container, content) {
  const focused = container.contains(document.activeElement) ? document.activeElement.dataset.focusKey : '';
  container.replaceChildren(content);
  if (focused) [...container.querySelectorAll('[data-focus-key]')].find(node => node.dataset.focusKey === focused)?.focus({ preventScroll: true });
}

export function formatBytes(value) {
  if (!Number.isFinite(value)) return '—';
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} КБ`;
  if (value < 1024 * 1024 * 1024) return `${Math.round(value / 1024 / 1024)} МБ`;
  return `${(value / 1024 / 1024 / 1024).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} ГБ`;
}

export function formatCpu(value) {
  return Number.isFinite(value) ? `${value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%` : '—';
}

export function formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatMoment(value) {
  if (!value) return 'нет данных';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'нет данных' : date.toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function localUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ? url.href : null;
  } catch { return null; }
}

let confirmationSequence = 0;
let activeConfirmation = null;

export function confirmAction({ title, message, danger = false }) {
  if (activeConfirmation) return Promise.resolve(false);
  const previousFocus = document.activeElement;
  const focusKey = previousFocus?.dataset?.focusKey;
  const id = `confirm-action-${++confirmationSequence}`;
  const dialog = el('dialog', 'confirmation-dialog');
  dialog.setAttribute('aria-label', `Подтверждение: ${title}`);
  dialog.setAttribute('aria-describedby', `${id}-description`);
  const heading = el('h2', 'confirmation-title', title);
  const description = el('p', 'confirmation-description', message); description.id = `${id}-description`;
  const actions = el('div', 'confirmation-actions');
  const cancel = el('button', 'button button-link', 'Отмена'); cancel.type = 'button';
  cancel.setAttribute('aria-label', `Отменить: ${title}`);
  const confirm = el('button', `button ${danger ? 'button-danger' : 'button-primary'}`, 'Подтвердить'); confirm.type = 'button';
  confirm.setAttribute('aria-label', `Подтвердить: ${title}`);
  actions.append(cancel, confirm); dialog.append(heading, description, actions);
  document.body.append(dialog); activeConfirmation = dialog;
  return new Promise(resolve => {
    let accepted = false;
    cancel.addEventListener('click', () => dialog.close());
    confirm.addEventListener('click', () => { accepted = true; dialog.close(); });
    dialog.addEventListener('cancel', event => { event.preventDefault(); dialog.close(); });
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Tab') return;
      if (event.shiftKey && document.activeElement === cancel) { event.preventDefault(); confirm.focus(); }
      else if (!event.shiftKey && document.activeElement === confirm) { event.preventDefault(); cancel.focus(); }
    });
    dialog.addEventListener('close', () => {
      dialog.remove(); activeConfirmation = null;
      const target = previousFocus?.isConnected ? previousFocus : focusKey ? [...document.querySelectorAll('[data-focus-key]')].find(node => node.dataset.focusKey === focusKey) : null;
      target?.focus({ preventScroll: true });
      resolve(accepted);
    }, { once: true });
    dialog.showModal(); cancel.focus({ preventScroll: true });
  });
}
