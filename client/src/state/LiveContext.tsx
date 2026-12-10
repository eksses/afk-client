import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getToken, liveSocketUrl } from '../lib/api';
import type { ChatLine, LiveState } from '../lib/types';
import type { PluginStreamEvent } from '../lib/plugins';

type Handler = (event: LiveEvent) => void;

export type LiveEvent =
  | { type: 'live'; botId: string; live: LiveState }
  | { type: 'chat'; botId: string; line: ChatLine }
  | { type: 'log'; botId: string; line: string }
  | { type: 'session'; botId: string; kind: string; message: string }
  | { type: 'status'; botId: string; status: LiveState['status']; detail: string | null }
  | { type: 'plugin'; botId: string; pluginId: string; event: PluginStreamEvent };

interface LiveValue {
  connected: boolean;
  subscribe(botIds: string[], handler: Handler): () => void;
  send(fn: (socket: WebSocket) => void): void;
}

const LiveContext = createContext<LiveValue | null>(null);

/**
 * One shared WebSocket for the whole app. Screens subscribe per bot, so the
 * dashboard, bot console and desktop tray all see the same events without
 * opening extra connections.
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const handlersRef = useRef(new Map<string, Set<Handler>>());
  const wantedRef = useRef(new Set<string>());
  const reconnectRef = useRef<number | null>(null);
  const attemptsRef = useRef(0);

  const dispatch = useCallback((botId: string | undefined, event: LiveEvent) => {
    if (!botId) return;
    const handlers = handlersRef.current.get(botId);
    if (!handlers) return;
    for (const handler of handlers) {
      try {
        handler(event);
      } catch {
        /* one bad component must not break the feed */
      }
    }
  }, []);

  const connect = useCallback(() => {
    const token = getToken();
    if (!token) return;
    if (socketRef.current && socketRef.current.readyState <= WebSocket.OPEN) return;

    const socket = new WebSocket(liveSocketUrl(token));
    socketRef.current = socket;

    socket.onopen = () => {
      attemptsRef.current = 0;
      setConnected(true);
      for (const botId of wantedRef.current) {
        socket.send(JSON.stringify({ t: 'subscribe', botId }));
      }
    };

    socket.onmessage = (message) => {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(String(message.data));
      } catch {
        return;
      }
      const botId = typeof data.botId === 'string' ? data.botId : undefined;
      switch (data.t) {
        case 'live':
          dispatch(botId, { type: 'live', botId: botId!, live: data.live as LiveState });
          break;
        case 'chat':
          dispatch(botId, { type: 'chat', botId: botId!, line: data.line as ChatLine });
          break;
        case 'log':
          dispatch(botId, { type: 'log', botId: botId!, line: String(data.line) });
          break;
        case 'session':
          dispatch(botId, {
            type: 'session',
            botId: botId!,
            kind: String(data.kind),
            message: String(data.message)
          });
          break;
        case 'plugin':
          dispatch(botId, {
            type: 'plugin',
            botId: botId!,
            pluginId: String(data.pluginId ?? (data.event as { pluginId?: string })?.pluginId ?? ''),
            event: data.event as PluginStreamEvent
          });
          break;
        case 'status':
          dispatch(botId, {
            type: 'status',
            botId: botId!,
            status: data.status as LiveState['status'],
            detail: (data.detail as string | null) ?? null
          });
          break;
      }
    };

    socket.onclose = (event) => {
      setConnected(false);
      socketRef.current = null;
      if (event.code === 4401) return; // signed out
      // Gentle reconnect; the engine keeps running regardless.
      attemptsRef.current += 1;
      const delay = Math.min(15_000, 1_000 * 2 ** (attemptsRef.current - 1));
      reconnectRef.current = window.setTimeout(connect, delay);
    };

    socket.onerror = () => socket.close();
  }, [dispatch]);

  useEffect(() => {
    if (getToken()) connect();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && getToken() && !socketRef.current) connect();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      if (reconnectRef.current) window.clearTimeout(reconnectRef.current);
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [connect]);

  const subscribe = useCallback(
    (botIds: string[], handler: Handler) => {
      for (const botId of botIds) {
        const set = handlersRef.current.get(botId) ?? new Set<Handler>();
        set.add(handler);
        handlersRef.current.set(botId, set);

        if (!wantedRef.current.has(botId)) {
          wantedRef.current.add(botId);
          const socket = socketRef.current;
          if (socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ t: 'subscribe', botId }));
          }
        }
      }

      // Kick the socket if the component mounted before login finished.
      if (!socketRef.current) connect();

      return () => {
        for (const botId of botIds) {
          const set = handlersRef.current.get(botId);
          if (!set) continue;
          set.delete(handler);
          if (set.size === 0) {
            handlersRef.current.delete(botId);
            wantedRef.current.delete(botId);
            const socket = socketRef.current;
            if (socket && socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ t: 'unsubscribe', botId }));
            }
          }
        }
      };
    },
    [connect]
  );

  const send = useCallback((fn: (socket: WebSocket) => void) => {
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) fn(socket);
  }, []);

  const value = useMemo(() => ({ connected, subscribe, send }), [connected, subscribe, send]);

  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLive(): LiveValue {
  const value = useContext(LiveContext);
  if (!value) throw new Error('useLive must be used inside LiveProvider');
  return value;
}
