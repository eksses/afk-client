import { Router } from 'express';
import { authMiddleware, adminMiddleware, AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { aggregateStats, countBotsForUser, deleteUserDb } from '../lib/UserDatabase.js';

const router: Router = Router();

// All admin routes require auth + admin role
router.use(authMiddleware);
router.use(adminMiddleware);

// ===== TIER MANAGEMENT =====

// Get all tiers
router.get('/tiers', async (_req, res) => {
    const tiers = await prisma.tier.findMany({
        include: { _count: { select: { users: true } } },
        orderBy: { price: 'asc' },
    });
    res.json(tiers);
});

// Create tier
router.post('/tiers', async (req, res) => {
    try {
        const { name, maxBots, features, price } = req.body;
        if (!name) return res.status(400).json({ error: 'Tier name required' });

        const tier = await prisma.tier.create({
            data: {
                name,
                maxBots: maxBots || 2,
                features: JSON.stringify(features || {}),
                price: price || 0,
            },
        });
        res.status(201).json(tier);
    } catch (e: any) {
        res.status(400).json({ error: e.message });
    }
});

// Update tier
router.put('/tiers/:id', async (req, res) => {
    try {
        const { name, maxBots, features, price } = req.body;
        const tier = await prisma.tier.update({
            where: { id: req.params.id },
            data: {
                ...(name && { name }),
                ...(maxBots !== undefined && { maxBots }),
                ...(features && { features: JSON.stringify(features) }),
                ...(price !== undefined && { price }),
            },
        });
        res.json(tier);
    } catch (e: any) {
        res.status(400).json({ error: e.message });
    }
});

// Delete tier
router.delete('/tiers/:id', async (req, res) => {
    try {
        // Don't delete if users are assigned
        const users = await prisma.user.count({ where: { tierId: req.params.id } });
        if (users > 0) {
            return res.status(400).json({ error: `Cannot delete tier with ${users} assigned users` });
        }
        await prisma.tier.delete({ where: { id: req.params.id } });
        res.json({ message: 'Tier deleted' });
    } catch (e: any) {
        res.status(400).json({ error: e.message });
    }
});

// ===== USER MANAGEMENT =====

// Get all users
router.get('/users', async (_req, res) => {
    const users = await prisma.user.findMany({
        include: { tier: true },
        orderBy: { createdAt: 'desc' },
    });
    res.json(users.map(u => {
        const { password, ...safe } = u;
        return {
            ...safe,
            _count: { bots: countBotsForUser(u.id) },
        };
    }));
});

// Update user (assign tier, change role)
router.put('/users/:id', async (req, res) => {
    try {
        const { role, tierId } = req.body;
        const user = await prisma.user.update({
            where: { id: req.params.id },
            data: {
                ...(role && { role }),
                ...(tierId && { tierId }),
            },
            include: { tier: true },
        });
        const { password, ...safe } = user;
        res.json(safe);
    } catch (e: any) {
        res.status(400).json({ error: e.message });
    }
});

// Delete user
router.delete('/users/:id', async (req: AuthRequest, res) => {
    try {
        if (req.params.id === req.user!.userId) {
            return res.status(400).json({ error: 'Cannot delete yourself' });
        }
        // Delete the user's per-player database file
        deleteUserDb(req.params.id as string);
        // Delete user from main DB
        await prisma.user.delete({ where: { id: req.params.id as string } });
        res.json({ message: 'User deleted' });
    } catch (e: any) {
        res.status(400).json({ error: e.message });
    }
});

// ===== STATS =====

router.get('/stats', async (_req, res) => {
    const [totalUsers, totalProxies, activeTiers] = await Promise.all([
        prisma.user.count(),
        prisma.proxy.count(),
        prisma.tier.count(),
    ]);

    // Aggregate bot stats from all per-user databases
    const { totalBots, runningBots } = aggregateStats();

    res.json({ totalUsers, totalBots, runningBots, totalProxies, activeTiers });
});

export default router;
