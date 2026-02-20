import { Router } from 'express';
import { authMiddleware, adminMiddleware } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';

const router: Router = Router();

router.use(authMiddleware);
router.use(adminMiddleware);

// Get all proxies
router.get('/', async (_req, res) => {
    const proxies = await prisma.proxy.findMany({
        orderBy: { createdAt: 'desc' },
    });
    res.json(proxies);
});

// Create proxy
router.post('/', async (req, res) => {
    try {
        const { host, port, type, username, password } = req.body;
        if (!host || !port) return res.status(400).json({ error: 'Host and port required' });

        const proxy = await prisma.proxy.create({
            data: { host, port, type: type || 'socks5', username, password },
        });
        res.status(201).json(proxy);
    } catch (e: any) {
        res.status(400).json({ error: e.message });
    }
});

// Update proxy
router.put('/:id', async (req, res) => {
    try {
        const { host, port, type, username, password } = req.body;
        const proxy = await prisma.proxy.update({
            where: { id: req.params.id },
            data: {
                ...(host && { host }),
                ...(port && { port }),
                ...(type && { type }),
                ...(username !== undefined && { username }),
                ...(password !== undefined && { password }),
            },
        });
        res.json(proxy);
    } catch (e: any) {
        res.status(400).json({ error: e.message });
    }
});

// Delete proxy
router.delete('/:id', async (req, res) => {
    try {
        await prisma.proxy.delete({ where: { id: req.params.id } });
        res.json({ message: 'Proxy deleted' });
    } catch (e: any) {
        res.status(400).json({ error: e.message });
    }
});

export default router;
