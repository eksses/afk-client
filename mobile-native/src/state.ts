import { useEffect, useMemo, useReducer, useRef } from 'react';
import { onEngineEvent, sendCommand, startEngine } from './native';

/**
 * One store for the whole app, fed only by engine events.
 *
 * The screens never compute bot state themselves: the engine is the single
 * source of truth, so "online" means the same thing in the list, the drawer
 * and the notification.
 */

export type BotStatus = 'offline' | 'connecting' | 'online' | 'reconnecting' | 'needs_attention';

export type Bot = {
  id: string;
  name: string;
  username: string;
  address: string;
  host: string;
  port: number;
  edition: 'java' | 'bedrock';
  preset: string;
  status: BotStatus;
  detail: string | null;
  hasPassword?: boolean;
  vitals?: { health?: number; food?: number; ping?: number } | null;
  where: 'phone' | 'cloud';
  serverId?: string | null;
  startOnBoot?: boolean;
  autoEat?: boolean;
};

export type Server = {
  id: string;
  name: string;
  address: string;
  edition: 'java' | 'bedrock';
  note: string | null;
  featured: boolean;
};

export type LogEntry = { id: string; line: string; at: string };
export type ChatLine = { id: string; username: string; message: string; at?: string };

export type Cloud = { url: string | null; email: string | null; signedIn: boolean };

export type Defaults = {
  cloudUrl: string | null;
  cloudLabel: string | null;
  serversUrl: string | null;
  links: { guide?: string; selfHost?: string };
  fetchedFromRepo: boolean;
};

export type Preset = { id: string; name: string; description: string };

export type State = {
  ready: boolean;
  bots: Bot[];
  cloudBots: Bot[];
  servers: Server[];
  presets: Preset[];
  cloud: Cloud;
  defaults: Defaults;
  settings: Record<string, unknown>;
  logs: Record<string, LogEntry[]>;
  chats: Record<string, ChatLine[]>;
  /** The last thing that went wrong, said plainly. Cleared on dismiss. */
  notice: { message: string; at: number } | null;
};

const initial: State = {
  ready: false,
  bots: [],
  cloudBots: [],
  servers: [],
  presets: [],
  cloud: { url: null, email: null, signedIn: false },
  settings: {},
  defaults: {
    cloudUrl: null,
    cloudLabel: null,
    serversUrl: null,
    links: {},
    fetchedFromRepo: false
  },
  logs: {},
  chats: {},
  notice: null
};

type Action = { type: 'event'; payload: Record<string, any> } | { type: 'dismiss' };

const MAX_LINES = 200;

function append<T>(list: T[] | undefined, item: T): T[] {
  const next = [...(list ?? []), item];
  return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
}

function reducer(state: State, action: Action): State {
  if (action.type === 'dismiss') return { ...state, notice: null };
  const payload = action.payload;

  switch (payload.type) {
    case 'ready':
      return {
        ...state,
        ready: true,
        bots: (payload.bots ?? []).map((bot: Bot) => ({ ...bot, where: 'phone' })),
        servers: payload.servers ?? state.servers,
        presets: payload.presets ?? state.presets,
        cloud: payload.cloud ?? state.cloud,
        settings: payload.settings ?? state.settings,
        defaults: payload.defaults ?? state.defaults
      };

    case 'bots':
      return {
        ...state,
        bots: (payload.bots ?? []).map((bot: Bot) => ({ ...bot, where: 'phone' }))
      };

    case 'status': {
      const bot = payload.bot as Partial<Bot> & { id: string };
      return {
        ...state,
        bots: state.bots.map((item) =>
          item.id === bot.id
            ? {
                ...item,
                status: (bot.status ?? item.status) as BotStatus,
                detail: bot.detail ?? null,
                vitals: (bot as any).vitals ?? item.vitals
              }
            : item
        )
      };
    }

    case 'vitals': {
      const { id, ...vitals } = payload;
      return {
        ...state,
        bots: state.bots.map((item) => (item.id === id ? { ...item, vitals } : item))
      };
    }

    case 'log': {
      const entry = payload.entry as LogEntry;
      return {
        ...state,
        logs: { ...state.logs, [entry.id]: append(state.logs[entry.id], entry) }
      };
    }

    case 'chat': {
      const line = payload.line as ChatLine;
      return {
        ...state,
        chats: { ...state.chats, [line.id]: append(state.chats[line.id], line) }
      };
    }

    case 'servers':
      return { ...state, servers: payload.servers ?? state.servers };

    case 'settings':
      return { ...state, settings: payload.settings };

    case 'cloud':
      return { ...state, cloud: payload.cloud ?? state.cloud };

    case 'cloudBots':
      return {
        ...state,
        cloudBots: payload.added
          ? [...state.cloudBots, ...(payload.bots ?? [])]
          : (payload.bots ?? []).map((bot: Bot) => ({ ...bot, where: 'cloud' }))
      };

    case 'cloudAction':
      return {
        ...state,
        cloudBots: state.cloudBots.map((bot) =>
          bot.id === payload.id ? { ...bot, status: payload.action === 'start' ? 'connecting' : 'offline' } : bot
        )
      };

    case 'cloudRemoved':
      return { ...state, cloudBots: state.cloudBots.filter((bot) => bot.id !== payload.id) };

    case 'error':
      return {
        ...state,
        notice: { message: String(payload.message ?? 'Something went wrong.'), at: Date.now() }
      };

    default:
      // Unknown events are ignored on purpose: a newer engine must not break an
      // older screen.
      return state;
  }
}

/** A quiet log of what the interface did, for the Developer logs drawer. */
export function useApp() {
  const [state, dispatch] = useReducer(reducer, initial);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const unsubscribe = onEngineEvent((raw) => {
      try {
        dispatch({ type: 'event', payload: JSON.parse(raw) });
      } catch {
        // A malformed line is not worth an error dialog.
      }
    });
    startEngine();
    return unsubscribe;
  }, []);

  const actions = useMemo(
    () => ({
      addBot: (bot: Record<string, unknown>) => sendCommand({ t: 'addBot', bot }),
      updateBot: (id: string, changes: Record<string, unknown>) =>
        sendCommand({ t: 'updateBot', id, changes }),
      removeBot: (id: string) => sendCommand({ t: 'removeBot', id }),
      start: (id: string) => sendCommand({ t: 'start', id }),
      stop: (id: string) => sendCommand({ t: 'stop', id }),
      startAll: () => sendCommand({ t: 'startAll' }),
      stopAll: () => sendCommand({ t: 'stopAll' }),
      chat: (id: string, text: string) => sendCommand({ t: 'chat', id, text }),
      refreshServers: () => sendCommand({ t: 'refreshServers' }),
      updateSettings: (settings: Record<string, unknown>) =>
        sendCommand({ t: 'saveSettings', settings }),

      signIn: (url: string, email: string, password: string) =>
        sendCommand({ t: 'signIn', url, email, password }),
      signOut: () => sendCommand({ t: 'signOut' }),
      loadCloudBots: () => sendCommand({ t: 'cloudBots' }),
      cloudAddBot: (bot: Record<string, unknown>) => sendCommand({ t: 'cloudAddBot', bot }),
      cloudStart: (id: string) => sendCommand({ t: 'cloudStart', id }),
      cloudStop: (id: string) => sendCommand({ t: 'cloudStop', id }),
      cloudRemove: (id: string) => sendCommand({ t: 'cloudRemove', id }),
      cloudChat: (id: string, text: string) => sendCommand({ t: 'cloudChat', id, text }),

      dismissNotice: () => dispatch({ type: 'dismiss' })
    }),
    []
  );

  return { state, actions };
}

export type AppActions = ReturnType<typeof useApp>['actions'];
