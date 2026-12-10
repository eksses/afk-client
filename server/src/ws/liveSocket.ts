import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { verifyToken } from '../lib/tokens.js';
import { getServices } from '../http/context.js';
import type { BotManager } from '../engine/BotManager.js';
import type { BotLiveState, ChatLine, EngineEvent } from '../types.js';

interface LiveMessage {
  t: 'live' | 'chat' | 'session' | 'log' | 'status' | 'ready' | 'error' | 'plugin';
  botId?: string;
  [key: string]: unknown;
}

interface Client {
  socket: WebSocket;
  userId: string;
  botIds: Set<string>;
}

/**
 * WebSocket for the live console.
 *
 * Browser:   ws://host/ws?token=<session token>
 * Desktop / BYO server: same URL, same token.
 *
 * Clients subscribe per bot, so a user can watch chat on a phone while the
 * desktop app stays on the dashboard without duplicate traffic.
 */
export function attachLiveSocket(server: Server, manager: BotManager): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const clients = new Map<WebSocket, Client>();

  const send = (socket: WebSocket, message: LiveMessage) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };

  wss.on('connection', async (socket, request) => {
    const url = new URL(request.url ?? '/ws', 'http://localhost');
    const token = url.searchParams.get('token') ?? request.headers['sec-websocket-protocol'];
    const payload = token ? verifyToken(String(token)) : null;

    if (!payload) {
      send(socket, { t: 'error', message: 'Please sign in again.' });
      socket.close(4401, 'unauthorized');
      return;
    }

    const client: Client = { socket, userId: payload.sub, botIds: new Set() };
    clients.set(socket, client);
    send(socket, { t: 'ready' });

    socket.on('message', async (raw) => {
      let message: { t: string; botId?: string } | null = null;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return send(socket, { t: 'error', message: 'Unreadable message' });
      }
      if (!message?.t) return;

      const { store } = getServices().db;

      if (message.t === 'subscribe' && message.botId) {
        const bot = await store.bots.findById(message.botId);
        if (!bot || bot.userId !== client.userId) {
          return send(socket, { t: 'error', botId: message.botId, message: 'Bot not found' });
        }
        client.botIds.add(message.botId);
        const live = manager.getLive(message.botId);
        if (live) send(socket, { t: 'live', botId: message.botId, live });
        for (const line of manager.recentLogs(message.botId).slice(-40)) {
          send(socket, { t: 'log', botId: message.botId, line });
        }
        // Plugins that are already running: replay their last UI state so the
        // panels render immediately instead of waiting for the next tick.
        const states = manager.plugins?.statesForBot(message.botId) ?? {};
        for (const [pluginId, state] of Object.entries(states)) {
          send(socket, {
            t: 'plugin',
            botId: message.botId,
            pluginId,
            event: { t: 'plugin:state', pluginId, state: { ...state, __nodes: manager.plugins?.nodesFor(message.botId, pluginId) ?? [] } }
          });
        }
        return;
      }

      if (message.t === 'unsubscribe' && message.botId) {
        client.botIds.delete(message.botId);
        return;
      }
    });

    socket.on('close', () => clients.delete(socket));
    socket.on('error', () => clients.delete(socket));
  });

  // A single subscription fans engine events out to the right sockets.
  manager.subscribe((botId: string, event: EngineEvent | { type: 'log'; line: string } | { type: 'live'; live: BotLiveState }) => {
    for (const client of clients.values()) {
      if (!client.botIds.has(botId)) continue;

      if ((event as { type: string }).type === 'live') {
        send(client.socket, { t: 'live', botId, live: (event as { live: BotLiveState }).live });
        continue;
      }
      if ((event as { type: string }).type === 'plugin') {
        const pluginEvent = event as unknown as { botId: string; pluginId: string; event: unknown };
        send(client.socket, { t: 'plugin', botId, pluginId: pluginEvent.pluginId, event: pluginEvent.event });
        continue;
      }
      if ((event as { type: string }).type === 'log') {
        send(client.socket, { t: 'log', botId, line: (event as { line: string }).line });
        continue;
      }

      const engineEvent = event as EngineEvent;
      switch (engineEvent.type) {
        case 'status':
          send(client.socket, { t: 'status', botId, status: engineEvent.status, detail: engineEvent.detail });
          break;
        case 'chat':
          send(client.socket, { t: 'chat', botId, line: engineEvent.line satisfies ChatLine });
          break;
        case 'vitals':
          send(client.socket, {
            t: 'live',
            botId,
            live: {
              ...(manager.getLive(botId) ?? {}),
              health: engineEvent.health,
              food: engineEvent.food,
              position: engineEvent.position,
              playersOnline: engineEvent.playersOnline
            }
          });
          break;
        case 'session':
          send(client.socket, { t: 'session', botId, kind: engineEvent.kind, message: engineEvent.message });
          break;
      }
    }
  });

  // Stamp the current time on the socket so the client can measure latency.
  const heartbeat = setInterval(() => {
    for (const client of clients.values()) {
      send(client.socket, { t: 'ready', at: Date.now() });
    }
  }, 25_000);

  wss.on('close', () => clearInterval(heartbeat));
  return wss;
}
