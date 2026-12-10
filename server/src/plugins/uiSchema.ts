import type { UiBlockState, UiNode } from './types.js';

/**
 * Declarative UI is deliberately tiny and closed.
 *
 * A plugin can describe rows, badges, progress bars, lists and buttons. It can
 * never emit HTML, styles, image sources or script: every node is mapped to a
 * React component on the client. Text is interpolated as a plain string.
 */

const MAX_NODES = 24;
const MAX_LIST_ITEMS = 12;
const MAX_TEXT = 240;

const TONES = new Set(['default', 'live', 'wait', 'stop']);

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_.]{1,40})\s*\}\}/g;

function text(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value.slice(0, MAX_TEXT);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return fallback;
}

function tone(value: unknown): 'default' | 'live' | 'wait' | 'stop' {
  return (TONES.has(String(value)) ? value : 'default') as 'default' | 'live' | 'wait' | 'stop';
}

/**
 * Renders a template against plugin state. Placeholders resolve to plain text,
 * so `{{config.prefix}}` can never become markup.
 */
export function interpolate(input: string, state: UiBlockState): string {
  return input.replace(PLACEHOLDER, (_match, key: string) => {
    const parts = key.split('.');
    let current: unknown = state;
    for (const part of parts) {
      if (current === null || typeof current !== 'object') return '';
      current = (current as Record<string, unknown>)[part];
    }
    return text(current);
  });
}

/** Validates and sanitises a UI node tree coming from plugin code. */
export function sanitizeNodes(input: unknown, actions: Set<string>): { nodes: UiNode[]; dropped: number } {
  if (!Array.isArray(input)) return { nodes: [], dropped: 0 };

  const nodes: UiNode[] = [];
  let dropped = 0;

  for (const raw of input.slice(0, MAX_NODES)) {
    if (!raw || typeof raw !== 'object') {
      dropped += 1;
      continue;
    }
    const node = raw as Record<string, unknown>;

    switch (node.type) {
      case 'row':
        nodes.push({ type: 'row', label: text(node.label, 'Value'), value: text(node.value), tone: tone(node.tone) });
        break;

      case 'text':
        nodes.push({ type: 'text', value: text(node.value), muted: node.muted === true });
        break;

      case 'badge':
        nodes.push({
          type: 'badge',
          label: text(node.label, 'Status'),
          value: node.value === undefined ? undefined : text(node.value),
          tone: tone(node.tone)
        });
        break;

      case 'progress': {
        const max = typeof node.max === 'number' && node.max > 0 ? Math.min(node.max, 1_000_000) : 100;
        const value = typeof node.value === 'number' ? node.value : Number(text(node.value, '0'));
        nodes.push({
          type: 'progress',
          label: text(node.label, 'Progress'),
          value: Number.isFinite(value) ? value : 0,
          max,
          tone: tone(node.tone)
        });
        break;
      }

      case 'divider':
        nodes.push({ type: 'divider' });
        break;

      case 'stat':
        nodes.push({
          type: 'stat',
          label: text(node.label, 'Value'),
          value: text(node.value),
          hint: node.hint === undefined ? undefined : text(node.hint)
        });
        break;

      case 'list': {
        const items = Array.isArray(node.items) ? node.items.slice(0, MAX_LIST_ITEMS) : [];
        nodes.push({
          type: 'list',
          empty: node.empty === undefined ? undefined : text(node.empty),
          items: items
            .filter((item) => item && typeof item === 'object')
            .map((item) => {
              const entry = item as Record<string, unknown>;
              return {
                label: text(entry.label),
                detail: entry.detail === undefined ? undefined : text(entry.detail),
                value: entry.value === undefined ? undefined : text(entry.value)
              };
            })
        });
        break;
      }

      case 'button': {
        const action = text(node.action);
        // Only actions declared in the manifest may be dispatched.
        if (!action || !actions.has(action)) {
          dropped += 1;
          break;
        }
        nodes.push({
          type: 'button',
          label: text(node.label, 'Run'),
          action,
          variant: node.variant === 'primary' ? 'primary' : 'secondary',
          confirm: node.confirm === undefined ? undefined : text(node.confirm)
        });
        break;
      }

      default:
        dropped += 1;
    }
  }

  return { nodes, dropped };
}

/** Plugin state is flat, small and JSON-safe. Nothing else is stored. */
export function sanitizeState(input: unknown): UiBlockState {
  if (!input || typeof input !== 'object') return {};
  const result: UiBlockState = {};
  let count = 0;
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (count >= 40) break;
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(key)) continue;
    if (typeof value === 'string') result[key] = value.slice(0, 300);
    else if (typeof value === 'number' && Number.isFinite(value)) result[key] = value;
    else if (typeof value === 'boolean') result[key] = value;
    else if (value === null) result[key] = null;
    else continue;
    count += 1;
  }
  return result;
}
