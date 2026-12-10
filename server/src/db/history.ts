import { randomUUID } from 'node:crypto';
import type { ChatLine, SessionEvent } from '../types.js';
import type { IHistoryStore } from './repositories.js';
import type { SqlDriver } from './sqlDriver.js';

/** Chat + session history for local mode, stored in the same SQLite file. */
export class SqlHistoryStore implements IHistoryStore {
  readonly info = 'SQLite';

  constructor(private readonly db: SqlDriver) {}

  async appendChat(line: ChatLine): Promise<void> {
    await this.db.run(
      'INSERT INTO chat_lines (id, bot_id, kind, sender, message, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [line.id, line.botId, line.kind, line.sender, line.message, line.createdAt]
    );
  }

  async listChat(botId: string, limit: number, before?: string): Promise<ChatLine[]> {
    const rows = before
      ? await this.db.all<Record<string, string>>(
          'SELECT * FROM chat_lines WHERE bot_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?',
          [botId, before, limit]
        )
      : await this.db.all<Record<string, string>>(
          'SELECT * FROM chat_lines WHERE bot_id = ? ORDER BY created_at DESC LIMIT ?',
          [botId, limit]
        );
    return rows
      .map((row) => ({
        id: String(row.id),
        botId: String(row.bot_id),
        kind: String(row.kind) as ChatLine['kind'],
        sender: String(row.sender),
        message: String(row.message),
        createdAt: String(row.created_at)
      }))
      .reverse();
  }

  async clearChat(botId: string): Promise<void> {
    await this.db.run('DELETE FROM chat_lines WHERE bot_id = ?', [botId]);
  }

  async appendEvent(event: SessionEvent): Promise<void> {
    await this.db.run(
      'INSERT INTO session_events (id, bot_id, user_id, kind, message, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [event.id, event.botId, event.userId, event.kind, event.message, event.createdAt]
    );
  }

  async listEvents(botId: string, limit: number): Promise<SessionEvent[]> {
    const rows = await this.db.all<Record<string, string>>(
      'SELECT * FROM session_events WHERE bot_id = ? ORDER BY created_at DESC LIMIT ?',
      [botId, limit]
    );
    return rows.map((row) => ({
      id: String(row.id),
      botId: String(row.bot_id),
      userId: String(row.user_id),
      kind: String(row.kind) as SessionEvent['kind'],
      message: String(row.message),
      createdAt: String(row.created_at)
    }));
  }
}

/**
 * High-volume chat log for cloud deployments. Falls back to SQLite if the
 * connection string is missing or the cluster is unreachable at boot.
 */
export class MongoHistoryStore implements IHistoryStore {
  readonly info = 'MongoDB';

  private constructor(
    private readonly client: { close(): Promise<void> },
    private readonly chat: import('mongodb').Collection<ChatLine & { _id?: unknown }>,
    private readonly events: import('mongodb').Collection<SessionEvent & { _id?: unknown }>
  ) {}

  static async connect(uri: string): Promise<MongoHistoryStore> {
    const { MongoClient } = await import('mongodb');
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
    await client.connect();
    const db = client.db('afk_studio');
    const chat = db.collection<ChatLine & { _id?: unknown }>('chat_logs');
    const events = db.collection<SessionEvent & { _id?: unknown }>('session_events');

    // TTL index: keep raw chat for 30 days so the cluster stays small.
    await chat.createIndex({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });
    await chat.createIndex({ botId: 1, createdAt: -1 });
    await events.createIndex({ botId: 1, createdAt: -1 });

    return new MongoHistoryStore(client, chat, events);
  }

  async appendChat(line: ChatLine): Promise<void> {
    await this.chat.insertOne({ ...line });
  }

  async listChat(botId: string, limit: number, before?: string): Promise<ChatLine[]> {
    const filter: Record<string, unknown> = { botId };
    if (before) filter.createdAt = { $lt: before };
    const docs = await this.chat
      .find({ ...filter }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
    return docs.reverse().map(({ botId: _b, kind, sender, message, createdAt, id }) => ({
      id: id ?? randomUUID(),
      botId,
      kind,
      sender,
      message,
      createdAt
    }));
  }

  async clearChat(botId: string): Promise<void> {
    await this.chat.deleteMany({ botId });
  }

  async appendEvent(event: SessionEvent): Promise<void> {
    await this.events.insertOne({ ...event });
  }

  async listEvents(botId: string, limit: number): Promise<SessionEvent[]> {
    const docs = await this.events
      .find({ botId }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
    return docs as SessionEvent[];
  }
}
