import type { BotStatus, Plan } from './types';

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 'never';
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} d ago`;
  return new Date(iso).toLocaleDateString();
}

export function clockTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function durationSince(iso: string | null): string {
  if (!iso) return '—';
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms) || ms < 0) return '—';
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'just started';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return rest ? `${hours} h ${rest} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return `${days} d ${hours % 24} h`;
}

export interface StatusCopy {
  label: string;
  tone: 'live' | 'wait' | 'stop' | 'idle';
  hint: string;
}

/** Plain-English status language. Never show raw socket codes here. */
export function statusCopy(status: BotStatus): StatusCopy {
  switch (status) {
    case 'online':
      return { label: 'In game', tone: 'live', hint: 'Online and holding the AFK spot' };
    case 'connecting':
      return { label: 'Joining', tone: 'wait', hint: 'Waking up and joining the server' };
    case 'reconnecting':
      return { label: 'Reconnecting', tone: 'wait', hint: 'The server closed the session, retrying' };
    case 'needs_attention':
      return { label: 'Needs attention', tone: 'stop', hint: 'Stopped. Open the bot to fix it' };
    case 'offline':
    default:
      return { label: 'Offline', tone: 'idle', hint: 'Not connected to any server' };
  }
}

export function planLabel(plan: Plan): string {
  return plan === 'pro' ? 'Pro' : 'Free';
}

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/**
 * Minecraft legacy colour codes (§a, §c ...) become spans with real colours so
 * the chat console reads like the in-game chat.
 */
const MC_COLORS: Record<string, string> = {
  '0': '#000000',
  '1': '#0000AA',
  '2': '#00AA00',
  '3': '#00AAAA',
  '4': '#AA0000',
  '5': '#AA00AA',
  '6': '#FFAA00',
  '7': '#AAAAAA',
  '8': '#555555',
  '9': '#5555FF',
  a: '#55FF55',
  b: '#55FFFF',
  c: '#FF5555',
  d: '#FF55FF',
  e: '#FFFF55',
  f: '#FFFFFF',
  g: '#DDD605',
  l: 'bold',
  m: 'strikethrough',
  n: 'underline',
  o: 'italic',
  r: 'reset'
};

export interface ChatSegment {
  text: string;
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
}

export function parseMinecraftText(input: string): ChatSegment[] {
  const segments: ChatSegment[] = [];
  let color = '#E4E4E7';
  let bold = false;
  let italic = false;
  let underline = false;
  let strike = false;
  let buffer = '';

  const flush = () => {
    if (buffer) {
      segments.push({ text: buffer, color, bold, italic, underline, strike });
      buffer = '';
    }
  };

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (char === '§' && i + 1 < input.length) {
      const code = input[i + 1]!.toLowerCase();
      flush();
      i += 1;
      const value = MC_COLORS[code];
      if (!value) continue;
      if (value === 'bold') bold = true;
      else if (value === 'italic') italic = true;
      else if (value === 'underline') underline = true;
      else if (value === 'strikethrough') strike = true;
      else if (value === 'reset') {
        color = '#E4E4E7';
        bold = italic = underline = strike = false;
      } else {
        color = value;
      }
      continue;
    }
    buffer += char;
  }
  flush();
  return segments.length ? segments : [{ text: input, color, bold, italic, underline, strike }];
}
