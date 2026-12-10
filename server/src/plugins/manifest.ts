import { z } from 'zod';
import { ALL_PERMISSIONS, UI_SLOTS, type ConfigField, type PluginManifest, type UiBlockDescriptor, type UiSlot } from './types.js';

const SLUG = /^[a-z0-9][a-z0-9-]{1,40}$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[a-z0-9.]+)?$/i;
const DEFAULT_ENTRY = 'index.js';

const configField = z.object({
  key: z.string().min(1).max(40).regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, 'Config keys use letters, numbers and underscore.'),
  label: z.string().min(1).max(60),
  type: z.enum(['number', 'text', 'password', 'boolean', 'select', 'url']),
  default: z.union([z.string().max(500), z.number(), z.boolean()]).optional(),
  hint: z.string().max(200).optional(),
  placeholder: z.string().max(120).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  options: z.array(z.object({ value: z.string().max(60), label: z.string().max(60) })).max(20).optional(),
  required: z.boolean().optional()
});

const uiBlock = z.object({
  id: z.string().min(1).max(40).regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/),
  title: z.string().min(1).max(60),
  slot: z.enum(UI_SLOTS),
  icon: z.string().max(40).optional(),
  actions: z
    .array(
      z.object({
        name: z.string().min(1).max(40).regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/),
        label: z.string().min(1).max(40),
        icon: z.string().max(40).optional(),
        variant: z.enum(['primary', 'secondary']).optional()
      })
    )
    .max(6)
    .optional()
});

export const manifestSchema = z.object({
  id: z.string().min(1).max(90).optional(),
  slug: z.string().regex(SLUG, 'Slugs are lowercase words joined by dashes.'),
  name: z.string().min(1).max(60),
  version: z.string().regex(VERSION, 'Versions look like 1.0.0.'),
  author: z.string().min(1).max(60),
  description: z.string().min(1).max(280),
  icon: z.string().max(40).default('puzzle'),
  entry: z.string().max(80).default(DEFAULT_ENTRY),
  permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])).default([]),
  config: z.array(configField).max(20).default([]),
  ui: z.array(uiBlock).max(6).default([]),
  homepage: z.string().url().max(300).optional(),
  license: z.string().max(40).optional(),
  checksum: z.string().max(128).optional(),
  minAppVersion: z.string().max(20).optional()
});

export interface ManifestValidation {
  ok: boolean;
  manifest?: PluginManifest;
  errors: string[];
}

/** Validates and normalises a manifest from a registry entry or an upload. */
export function validateManifest(input: unknown): ManifestValidation {
  const parsed = manifestSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => `${issue.path.join('.') || 'manifest'}: ${issue.message}`)
    };
  }

  const data = parsed.data;

  // The entry file must stay inside the bundle.
  const entry = data.entry.replace(/\\/g, '/');
  if (entry.includes('..') || entry.startsWith('/') || !entry.endsWith('.js')) {
    return { ok: false, errors: ['entry: the entry file must be a relative .js path inside the bundle.'] };
  }

  // Config defaults must match their declared type, otherwise the settings form
  // would render an unusable control.
  const configErrors: string[] = [];
  for (const field of data.config as ConfigField[]) {
    if (field.default === undefined) continue;
    const typeOk =
      (field.type === 'number' && typeof field.default === 'number') ||
      (field.type === 'boolean' && typeof field.default === 'boolean') ||
      (['text', 'password', 'url', 'select'].includes(field.type) && typeof field.default === 'string');
    if (!typeOk) configErrors.push(`config.${field.key}: default value does not match type "${field.type}".`);
    if (field.type === 'select' && !field.options?.length) {
      configErrors.push(`config.${field.key}: select fields need options.`);
    }
  }
  if (configErrors.length) return { ok: false, errors: configErrors };

  // Duplicate UI ids would collide in React keys and in the host registry.
  const seen = new Set<string>();
  for (const block of data.ui as UiBlockDescriptor[]) {
    if (seen.has(block.id)) return { ok: false, errors: [`ui.${block.id}: duplicate block id.`] };
    seen.add(block.id);
  }

  const manifest: PluginManifest = {
    id: data.id ?? data.slug,
    slug: data.slug,
    name: data.name,
    version: data.version,
    author: data.author,
    description: data.description,
    icon: data.icon,
    entry,
    permissions: data.permissions as PluginManifest['permissions'],
    config: data.config as ConfigField[],
    ui: data.ui as UiBlockDescriptor[],
    homepage: data.homepage,
    license: data.license,
    checksum: data.checksum,
    minAppVersion: data.minAppVersion
  };

  return { ok: true, manifest, errors: [] };
}

/** Fills defaults so a plugin always receives a complete config object. */
export function withConfigDefaults(manifest: PluginManifest, config: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const field of manifest.config) {
    const value = config[field.key];
    result[field.key] = value === undefined || value === null ? field.default ?? (field.type === 'boolean' ? false : '') : value;
  }
  // Keep unknown keys out: a plugin must not receive data it never declared.
  return result;
}

/** Validates user-entered settings against the manifest before they are saved. */
export function validateConfig(manifest: PluginManifest, input: Record<string, unknown>): { ok: boolean; config: Record<string, unknown>; errors: string[] } {
  const errors: string[] = [];
  const config: Record<string, unknown> = {};

  for (const field of manifest.config) {
    const raw = input[field.key];
    if (raw === undefined || raw === null || raw === '') {
      if (field.required) errors.push(`${field.label} is required.`);
      config[field.key] = field.default ?? (field.type === 'boolean' ? false : field.type === 'number' ? 0 : '');
      continue;
    }

    switch (field.type) {
      case 'number': {
        const value = typeof raw === 'number' ? raw : Number(raw);
        if (!Number.isFinite(value)) {
          errors.push(`${field.label} must be a number.`);
          break;
        }
        if (field.min !== undefined && value < field.min) errors.push(`${field.label} must be at least ${field.min}.`);
        if (field.max !== undefined && value > field.max) errors.push(`${field.label} must be ${field.max} or less.`);
        config[field.key] = value;
        break;
      }
      case 'boolean':
        config[field.key] = raw === true || raw === 'true';
        break;
      case 'select': {
        const value = String(raw);
        if (field.options && !field.options.some((option) => option.value === value)) {
          errors.push(`${field.label} has an unknown value.`);
        } else {
          config[field.key] = value;
        }
        break;
      }
      case 'url': {
        const value = String(raw).trim();
        if (value && !/^https:\/\/[^\s]+$/i.test(value)) {
          errors.push(`${field.label} must start with https://`);
        } else {
          config[field.key] = value;
        }
        break;
      }
      default: {
        const value = String(raw);
        if (value.length > 500) errors.push(`${field.label} is too long.`);
        config[field.key] = value;
        break;
      }
    }
  }

  return { ok: errors.length === 0, config, errors };
}

export function slotLabel(slot: UiSlot): string {
  switch (slot) {
    case 'bot.page.top':
      return 'Top of the bot page';
    case 'bot.page.consoleFooter':
      return 'Under the chat console';
    default:
      return 'Plugins panel';
  }
}
