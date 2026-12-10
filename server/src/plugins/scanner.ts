/**
 * Static audit of plugin code, run before anything is stored or executed.
 *
 * The sandbox is the real defence: plugins cannot reach the host even if they
 * try. This scanner exists so users are told *honestly* what they are about to
 * run, and so obviously hostile bundles are refused outright.
 */

export type Severity = 'block' | 'warn' | 'info';

export interface ScanFinding {
  severity: Severity;
  code: string;
  message: string;
  line?: number;
}

export interface ScanReport {
  ok: boolean;
  findings: ScanFinding[];
  /** Permissions the code actually appears to need, used to cross-check the manifest. */
  impliedPermissions: string[];
  bytes: number;
  lines: number;
}

const MAX_CODE_BYTES = 512 * 1024;
const MAX_LINES = 12_000;

interface Rule {
  pattern: RegExp;
  severity: Severity;
  code: string;
  message: string;
}

/**
 * Blocked outright: there is no legitimate reason for an AFK plugin to spawn
 * processes or load native code, and the sandbox would refuse it anyway.
 */
const BLOCK_RULES: Rule[] = [
  { pattern: /\bchild_process\b/, severity: 'block', code: 'child-process', message: 'Tries to start other programs on this machine.' },
  { pattern: /\brequire\s*\(|\bimport\s*\(/, severity: 'block', code: 'dynamic-require', message: 'Tries to load outside code at runtime.' },
  { pattern: /\bprocess\s*\.\s*(exit|kill|abort)\b/, severity: 'block', code: 'process-exit', message: 'Tries to stop the app or a process.' },
  { pattern: /\b(?:node:)?(fs|child_process|net|dgram|tls|http|https|http2|worker_threads|cluster|vm|v8|crypto)\b\s*(?:\.|\)|;|,)/, severity: 'block', code: 'io-module', message: 'References a system module it is not allowed to use.' },
  { pattern: /\bprocess\s*\.\s*env\b/, severity: 'block', code: 'process-env', message: 'Tries to read server secrets.' },
  { pattern: /\b__dirname\b|\b__filename\b/, severity: 'block', code: 'path-globals', message: 'Uses file paths relative to the server.' },
  { pattern: /\bWebAssembly\b/, severity: 'block', code: 'wasm', message: 'Loads compiled code.' },
  { pattern: /\b(?:new\s+)?Function\s*\((?![^)]*\)\s*=>)/, severity: 'block', code: 'function-ctor', message: 'Builds code from a string, which can be used to hide what it does.' },
  { pattern: /\bSharedArrayBuffer\b|\bAtomics\b/, severity: 'block', code: 'shared-memory', message: 'Uses shared memory.' }
];

/**
 * Warnings: allowed in the sandbox, but the user should see them in the
 * permission summary. These usually just mean the plugin is doing something
 * unusual or sloppy.
 */
const WARN_RULES: Rule[] = [
  { pattern: /\beval\s*\(/, severity: 'warn', code: 'eval', message: 'Uses eval(). Review before enabling.' },
  { pattern: /\bXMLHttpRequest\b/, severity: 'warn', code: 'xhr', message: 'Uses a legacy network call. Only HTTPS is allowed.' },
  { pattern: /(?:\\x[0-9a-f]{2}){8,}|\bfromCharCode\b|\batob\s*\(/, severity: 'warn', code: 'obfuscation', message: 'Contains encoded or scrambled text, which can hide behaviour.' },
  { pattern: /\bfetch\s*\(/, severity: 'info', code: 'fetch-use', message: 'Makes web requests at runtime.' },
  { pattern: /\bsetInterval\s*\(\s*(?:async\s*)?(?:\(\s*\)|[a-zA-Z_$]+\s*=?>)[^,]*,\s*(?:[1-9]|[1-9]\d)\s*\)/, severity: 'warn', code: 'fast-timer', message: 'Runs a timer more than once a second. It may be throttled.' }
];

/** Crude but useful hints about which capabilities the code actually uses. */
const PERMISSION_HINTS: { pattern: RegExp; permission: string }[] = [
  { pattern: /\bchat\s*\(|\/tellraw\b/, permission: 'bot:chat' },
  { pattern: /\b(jump|look|walk|sneak)\s*\(/, permission: 'bot:movement' },
  { pattern: /\b(on\s*\(|health|food|position)\b/, permission: 'bot:events' },
  { pattern: /\b(storage|kv)\s*[.(]/, permission: 'storage:botKV' },
  { pattern: /\b(fetch|httpFetch)\s*\(/, permission: 'net:fetch' },
  { pattern: /\b(render|setState|ui)\s*[.(]/, permission: 'ui:slot' }
];

export function scanPluginCode(code: string): ScanReport {
  const findings: ScanFinding[] = [];
  const bytes = Buffer.byteLength(code, 'utf8');
  const lines = code.split('\n').length;

  if (!code.trim()) {
    return {
      ok: false,
      findings: [{ severity: 'block', code: 'empty', message: 'The plugin bundle is empty.' }],
      impliedPermissions: [],
      bytes,
      lines
    };
  }

  if (bytes > MAX_CODE_BYTES) {
    findings.push({
      severity: 'block',
      code: 'too-large',
      message: `The plugin is ${Math.round(bytes / 1024)} KB. The limit is ${MAX_CODE_BYTES / 1024} KB.`
    });
  }
  if (lines > MAX_LINES) {
    findings.push({ severity: 'block', code: 'too-many-lines', message: `The bundle has ${lines} lines. The limit is ${MAX_LINES}.` });
  }

  const codeLines = code.split('\n');

  const run = (rules: Rule[]) => {
    for (const rule of rules) {
      for (let index = 0; index < codeLines.length; index += 1) {
        const line = codeLines[index] ?? '';
        // Ignore comments so documentation mentioning `eval` is not flagged.
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
        if (rule.pattern.test(line)) {
          findings.push({
            severity: rule.severity,
            code: rule.code,
            message: rule.message,
            line: index + 1
          });
          break; // one finding per rule is enough for the summary
        }
      }
    }
  };

  run(BLOCK_RULES);
  run(WARN_RULES);

  const implied = new Set<string>();
  for (const hint of PERMISSION_HINTS) {
    if (hint.pattern.test(code)) implied.add(hint.permission);
  }

  return {
    ok: !findings.some((finding) => finding.severity === 'block'),
    findings,
    impliedPermissions: [...implied],
    bytes,
    lines
  };
}

/**
 * Cross-checks the declared permissions against what the code seems to need.
 * Under-declaring is the interesting case: it means the plugin would fail (or
 * be silently blocked) at runtime, so we warn before install rather than after.
 */
export function crossCheckPermissions(declared: string[], implied: string[]): ScanFinding[] {
  const findings: ScanFinding[] = [];
  for (const permission of implied) {
    if (!declared.includes(permission)) {
      findings.push({
        severity: 'warn',
        code: 'undeclared-permission',
        message: `The code looks like it needs "${permission}" but the manifest does not ask for it. That part will not work.`
      });
    }
  }
  return findings;
}
