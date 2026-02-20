// @ts-ignore
import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { randomUUID } from 'crypto';

// ─── Types ───────────────────────────────────────────────────────────

export interface BotRow {
    id: string;
    name: string;
    serverHost: string;
    serverPort: number;
    username: string;
    version: string;
    authType: string;
    status: string;
    config: string;
    userId: string;
    proxyId: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface ChatMessageRow {
    id: string;
    botId: string;
    sender: string;
    message: string;
    type: string;
    createdAt: string;
}

// ─── Per-User Database Manager ───────────────────────────────────────

const DATA_DIR = path.resolve(process.cwd(), 'data', 'users');

// Cache of open DB connections (userId → Database)
const dbCache = new Map<string, { db: Database.Database; lastAccess: number }>();

// Close idle connections every 5 minutes
const IDLE_TIMEOUT_MS = 5 * 60 * 1000;
let cleanupInterval: NodeJS.Timeout | null = null;

function startCleanup() {
    if (cleanupInterval) return;
    cleanupInterval = setInterval(() => {
        const now = Date.now();
        for (const [userId, entry] of dbCache.entries()) {
            if (now - entry.lastAccess > IDLE_TIMEOUT_MS) {
                entry.db.close();
                dbCache.delete(userId);
            }
        }
    }, 60_000);
}

function ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }
}

function initSchema(db: Database.Database) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS bots (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL,
            serverHost  TEXT NOT NULL,
            serverPort  INTEGER NOT NULL DEFAULT 25565,
            username    TEXT NOT NULL,
            version     TEXT NOT NULL DEFAULT '1.20.4',
            authType    TEXT NOT NULL DEFAULT 'offline',
            status      TEXT NOT NULL DEFAULT 'stopped',
            config      TEXT NOT NULL DEFAULT '{}',
            userId      TEXT NOT NULL,
            proxyId     TEXT,
            createdAt   TEXT NOT NULL DEFAULT (datetime('now')),
            updatedAt   TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS chat_messages (
            id          TEXT PRIMARY KEY,
            botId       TEXT NOT NULL,
            sender      TEXT NOT NULL,
            message     TEXT NOT NULL,
            type        TEXT NOT NULL DEFAULT 'chat',
            createdAt   TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (botId) REFERENCES bots(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_bots_userId ON bots(userId);
        CREATE INDEX IF NOT EXISTS idx_chat_botId ON chat_messages(botId);
        CREATE INDEX IF NOT EXISTS idx_chat_createdAt ON chat_messages(createdAt);
    `);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
}

// ─── Public API ──────────────────────────────────────────────────────

/**
 * Get (or create) the per-user database for the given userId.
 * Returns a synchronous better-sqlite3 Database instance.
 */
export function getUserDb(userId: string): Database.Database {
    ensureDataDir();
    startCleanup();

    const cached = dbCache.get(userId);
    if (cached) {
        cached.lastAccess = Date.now();
        return cached.db;
    }

    const dbPath = path.join(DATA_DIR, `${userId}.db`);
    const db = new Database(dbPath);
    initSchema(db);
    dbCache.set(userId, { db, lastAccess: Date.now() });
    return db;
}

/**
 * Close all cached connections (for graceful shutdown).
 */
export function closeAllUserDbs() {
    for (const [, entry] of dbCache) {
        try { entry.db.close(); } catch { /* already closed */ }
    }
    dbCache.clear();
    if (cleanupInterval) {
        clearInterval(cleanupInterval);
        cleanupInterval = null;
    }
}

/**
 * List all user DB files (for admin stats aggregation).
 */
export function listUserDbFiles(): string[] {
    ensureDataDir();
    return fs.readdirSync(DATA_DIR)
        .filter(f => f.endsWith('.db'))
        .map(f => f.replace('.db', ''));
}

// ─── Helper query functions with stable interfaces ───────────────────

export const UserBots = {
    findMany(userId: string): BotRow[] {
        const db = getUserDb(userId);
        return db.prepare('SELECT * FROM bots WHERE userId = ? ORDER BY createdAt DESC').all(userId) as BotRow[];
    },

    findById(userId: string, botId: string): BotRow | undefined {
        const db = getUserDb(userId);
        return db.prepare('SELECT * FROM bots WHERE id = ? AND userId = ?').get(botId, userId) as BotRow | undefined;
    },

    findByIdAnyUser(userId: string, botId: string): BotRow | undefined {
        const db = getUserDb(userId);
        return db.prepare('SELECT * FROM bots WHERE id = ?').get(botId) as BotRow | undefined;
    },

    count(userId: string): number {
        const db = getUserDb(userId);
        return (db.prepare('SELECT COUNT(*) as count FROM bots WHERE userId = ?').get(userId) as any).count;
    },

    create(userId: string, data: Omit<BotRow, 'id' | 'createdAt' | 'updatedAt'>): BotRow {
        const db = getUserDb(userId);
        const id = randomUUID();
        const now = new Date().toISOString();
        db.prepare(`
            INSERT INTO bots (id, name, serverHost, serverPort, username, version, authType, status, config, userId, proxyId, createdAt, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id, data.name, data.serverHost, data.serverPort, data.username, data.version, data.authType, data.status, data.config, data.userId, data.proxyId, now, now);
        return this.findByIdAnyUser(userId, id)!;
    },

    update(userId: string, botId: string, data: Partial<BotRow>): BotRow | undefined {
        const db = getUserDb(userId);
        const existing = this.findById(userId, botId);
        if (!existing) return undefined;

        const fields: string[] = [];
        const values: any[] = [];
        for (const [key, value] of Object.entries(data)) {
            if (key === 'id' || key === 'createdAt') continue;
            fields.push(`${key} = ?`);
            values.push(value);
        }
        fields.push('updatedAt = ?');
        values.push(new Date().toISOString());
        values.push(botId);

        db.prepare(`UPDATE bots SET ${fields.join(', ')} WHERE id = ?`).run(...values);
        return this.findByIdAnyUser(userId, botId);
    },

    updateStatus(userId: string, botId: string, status: string) {
        const db = getUserDb(userId);
        db.prepare('UPDATE bots SET status = ?, updatedAt = ? WHERE id = ?')
            .run(status, new Date().toISOString(), botId);
    },

    delete(userId: string, botId: string): boolean {
        const db = getUserDb(userId);
        const result = db.prepare('DELETE FROM bots WHERE id = ? AND userId = ?').run(botId, userId);
        return result.changes > 0;
    },

    deleteAllForUser(userId: string) {
        const db = getUserDb(userId);
        db.prepare('DELETE FROM bots WHERE userId = ?').run(userId);
    },
};

export const UserChatMessages = {
    findByBot(userId: string, botId: string, limit = 100): ChatMessageRow[] {
        const db = getUserDb(userId);
        return db.prepare('SELECT * FROM chat_messages WHERE botId = ? ORDER BY createdAt DESC LIMIT ?')
            .all(botId, limit) as ChatMessageRow[];
    },

    create(userId: string, data: { botId: string; sender: string; message: string; type: string }): ChatMessageRow {
        const db = getUserDb(userId);
        const id = randomUUID();
        const now = new Date().toISOString();
        db.prepare(`
            INSERT INTO chat_messages (id, botId, sender, message, type, createdAt)
            VALUES (?, ?, ?, ?, ?, ?)
        `).run(id, data.botId, data.sender, data.message, data.type, now);
        return db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id) as ChatMessageRow;
    },

    deleteByBot(userId: string, botId: string) {
        const db = getUserDb(userId);
        db.prepare('DELETE FROM chat_messages WHERE botId = ?').run(botId);
    },
};

// ─── Admin Aggregation ───────────────────────────────────────────────

export function aggregateStats(): { totalBots: number; runningBots: number } {
    let totalBots = 0;
    let runningBots = 0;

    const userIds = listUserDbFiles();
    for (const userId of userIds) {
        try {
            const db = getUserDb(userId);
            totalBots += (db.prepare('SELECT COUNT(*) as count FROM bots').get() as any).count;
            runningBots += (db.prepare("SELECT COUNT(*) as count FROM bots WHERE status = 'running'").get() as any).count;
        } catch { /* corrupted or empty db */ }
    }

    return { totalBots, runningBots };
}

export function countBotsForUser(userId: string): number {
    try {
        return UserBots.count(userId);
    } catch {
        return 0;
    }
}

/**
 * Delete the entire per-user database file (used when deleting a user).
 */
export function deleteUserDb(userId: string) {
    const cached = dbCache.get(userId);
    if (cached) {
        try { cached.db.close(); } catch { /* ignore */ }
        dbCache.delete(userId);
    }
    const dbPath = path.join(DATA_DIR, `${userId}.db`);
    try { fs.unlinkSync(dbPath); } catch { /* file doesn't exist */ }
    // Also clean up WAL/SHM files
    try { fs.unlinkSync(dbPath + '-wal'); } catch { /* ignore */ }
    try { fs.unlinkSync(dbPath + '-shm'); } catch { /* ignore */ }
}
