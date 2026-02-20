import { Router } from 'express';
import { authMiddleware, AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { UserBots, UserChatMessages } from '../lib/UserDatabase.js';
import { BotManager } from '../services/BotManager.js';

export function createBotRoutes(botManager: BotManager): Router {
    const router = Router();

    // Get all bots for current user
    router.get('/', authMiddleware, async (req: AuthRequest, res) => {
        try {
            const userId = req.user!.userId;
            const bots = UserBots.findMany(userId);

            // Attach live status + proxy info
            const botsWithStatus = bots.map(bot => {
                let proxy = null;
                if (bot.proxyId) {
                    // Proxy still lives in main DB
                    // We'll do a lazy lookup — this is rare
                }
                return {
                    ...bot,
                    config: bot.config, // Already a string, frontend parses it
                    liveStatus: botManager.getStatus(bot.id),
                };
            });

            res.json(botsWithStatus);
        } catch (e: any) {
            res.status(500).json({ error: e.message });
        }
    });

    // Get single bot
    router.get('/:id', authMiddleware, async (req: AuthRequest, res) => {
        try {
            const userId = req.user!.userId;
            const bot = UserBots.findById(userId, req.params.id as string);
            if (!bot) return res.status(404).json({ error: 'Bot not found' });

            const chatMessages = UserChatMessages.findByBot(userId, bot.id, 100);

            res.json({
                ...bot,
                chatMessages,
                liveStatus: botManager.getStatus(bot.id),
            });
        } catch (e: any) {
            res.status(500).json({ error: e.message });
        }
    });

    // Create bot
    router.post('/', authMiddleware, async (req: AuthRequest, res) => {
        try {
            const userId = req.user!.userId;
            const { name, serverHost, serverPort, username, version, authType, proxyId, config } = req.body;

            if (!name || !serverHost || !username) {
                return res.status(400).json({ error: 'Name, serverHost, and username are required' });
            }

            // Check tier limits (user + tier still in main DB)
            const user = await prisma.user.findUnique({
                where: { id: userId },
                include: { tier: true },
            });

            const botCount = UserBots.count(userId);

            if (user?.tier && user.tier.maxBots !== -1 && botCount >= user.tier.maxBots) {
                return res.status(403).json({
                    error: `Bot limit reached. Your ${user.tier.name} tier allows ${user.tier.maxBots} bots. Upgrade your tier for more.`,
                });
            }

            const bot = UserBots.create(userId, {
                name,
                serverHost,
                serverPort: serverPort || 25565,
                username,
                version: version || '1.20.4',
                authType: authType || 'offline',
                status: 'stopped',
                config: JSON.stringify(config || {}),
                userId,
                proxyId: proxyId || null,
            });

            res.status(201).json(bot);
        } catch (e: any) {
            res.status(500).json({ error: e.message });
        }
    });

    // Update bot
    router.put('/:id', authMiddleware, async (req: AuthRequest, res) => {
        try {
            const userId = req.user!.userId;
            const existing = UserBots.findById(userId, req.params.id as string);
            if (!existing) return res.status(404).json({ error: 'Bot not found' });

            const { name, serverHost, serverPort, username, version, authType, proxyId, config } = req.body;

            const updateData: any = {};
            if (name) updateData.name = name;
            if (serverHost) updateData.serverHost = serverHost;
            if (serverPort) updateData.serverPort = serverPort;
            if (username) updateData.username = username;
            if (version) updateData.version = version;
            if (authType) updateData.authType = authType;
            if (proxyId !== undefined) updateData.proxyId = proxyId;
            if (config) updateData.config = JSON.stringify(config);

            const bot = UserBots.update(userId, req.params.id as string, updateData);
            res.json(bot);
        } catch (e: any) {
            res.status(500).json({ error: e.message });
        }
    });

    // Delete bot
    router.delete('/:id', authMiddleware, async (req: AuthRequest, res) => {
        try {
            const userId = req.user!.userId;
            const existing = UserBots.findById(userId, req.params.id as string);
            if (!existing) return res.status(404).json({ error: 'Bot not found' });

            // Stop bot if running
            try { await botManager.stopBot(req.params.id as string); } catch { /* not running */ }

            // Delete chat messages first, then bot
            UserChatMessages.deleteByBot(userId, req.params.id as string);
            UserBots.delete(userId, req.params.id as string);
            res.json({ message: 'Bot deleted' });
        } catch (e: any) {
            res.status(500).json({ error: e.message });
        }
    });

    // Start bot
    router.post('/:id/start', authMiddleware, async (req: AuthRequest, res) => {
        try {
            const userId = req.user!.userId;
            const existing = UserBots.findById(userId, req.params.id as string);
            if (!existing) return res.status(404).json({ error: 'Bot not found' });

            await botManager.startBot(req.params.id as string, userId);
            res.json({ message: 'Bot starting...' });
        } catch (e: any) {
            res.status(400).json({ error: e.message });
        }
    });

    // Stop bot
    router.post('/:id/stop', authMiddleware, async (req: AuthRequest, res) => {
        try {
            const userId = req.user!.userId;
            const existing = UserBots.findById(userId, req.params.id as string);
            if (!existing) return res.status(404).json({ error: 'Bot not found' });

            await botManager.stopBot(req.params.id as string);
            res.json({ message: 'Bot stopped' });
        } catch (e: any) {
            res.status(400).json({ error: e.message });
        }
    });

    // Send chat
    router.post('/:id/chat', authMiddleware, async (req: AuthRequest, res) => {
        try {
            const { message } = req.body;
            if (!message) return res.status(400).json({ error: 'Message required' });
            await botManager.sendChat(req.params.id as string, message);
            res.json({ message: 'Sent' });
        } catch (e: any) {
            res.status(400).json({ error: e.message });
        }
    });

    // Goto position
    router.post('/:id/goto', authMiddleware, async (req: AuthRequest, res) => {
        try {
            const { x, y, z } = req.body;
            if (x === undefined || y === undefined || z === undefined) {
                return res.status(400).json({ error: 'x, y, z coordinates required' });
            }
            await botManager.gotoPosition(req.params.id as string, x, y, z);
            res.json({ message: 'Navigating...' });
        } catch (e: any) {
            res.status(400).json({ error: e.message });
        }
    });

    // Toggle behavior
    router.post('/:id/behavior', authMiddleware, async (req: AuthRequest, res) => {
        try {
            const userId = req.user!.userId;
            const { behavior, enabled, config } = req.body;
            if (!behavior || enabled === undefined) {
                return res.status(400).json({ error: 'behavior and enabled required' });
            }
            await botManager.toggleBehavior(req.params.id as string, userId, behavior, enabled, config);
            res.json({ message: `${behavior} ${enabled ? 'enabled' : 'disabled'}` });
        } catch (e: any) {
            res.status(400).json({ error: e.message });
        }
    });

    // Follow player
    router.post('/:id/follow', authMiddleware, async (req: AuthRequest, res) => {
        try {
            const { player } = req.body;
            if (!player) {
                return res.status(400).json({ error: 'Player name required' });
            }

            const botInstance = botManager.getBot(req.params.id as string);
            if (!botInstance || !botInstance.behaviors.navigator) {
                return res.status(400).json({ error: 'Bot not running or navigator missing' });
            }

            await botInstance.behaviors.navigator.followPlayer(player);
            res.json({ message: `Following ${player}...` });
        } catch (e: any) {
            res.status(400).json({ error: e.message });
        }
    });

    return router;
}
