import { Router } from 'express';
import { AuthService } from '../services/AuthService.js';
import prisma from '../lib/prisma.js';

const router: Router = Router();

// Register
router.post('/register', async (req, res) => {
    try {
        const { username, password, email } = req.body;
        if (!username || !password) {
            return res.status(400).json({ error: 'Username and password required' });
        }
        const result = await AuthService.register(username, password, email);
        res.json(result);
    } catch (e: any) {
        res.status(400).json({ error: e.message });
    }
});

// Login
router.post('/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password) {
            return res.status(400).json({ error: 'Username and password required' });
        }
        const result = await AuthService.login(username, password);
        res.json(result);
    } catch (e: any) {
        res.status(401).json({ error: e.message });
    }
});

// Get current user
router.get('/me', async (req: any, res) => {
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader) return res.status(401).json({ error: 'No token' });

        const token = authHeader.split(' ')[1];
        const payload = AuthService.verifyToken(token);

        const user = await prisma.user.findUnique({
            where: { id: payload.userId },
            include: { tier: true },
        });

        if (!user) return res.status(404).json({ error: 'User not found' });
        res.json(AuthService.sanitizeUser(user));
    } catch (e: any) {
        res.status(401).json({ error: 'Invalid token' });
    }
});

export default router;
