import 'dotenv/config';
import express, { Express } from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import authRoutes from './routes/auth.js';
import { createBotRoutes } from './routes/bots.js';
import adminRoutes from './routes/admin.js';
import proxyRoutes from './routes/proxy.js';
import { BotManager } from './services/BotManager.js';
import { AuthService } from './services/AuthService.js';

const PORT = parseInt(process.env.PORT || '3001');
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';

const app: Express = express();
const httpServer = createServer(app);

// Socket.IO
const io = new SocketIOServer(httpServer, {
    cors: {
        origin: FRONTEND_URL,
        methods: ['GET', 'POST'],
        credentials: true,
    },
});

// Middleware
app.use(cors({ origin: FRONTEND_URL, credentials: true }));
app.use(express.json());

// Bot Manager
const botManager = new BotManager(io);

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/bots', createBotRoutes(botManager));
app.use('/api/admin', adminRoutes);
app.use('/api/proxies', proxyRoutes);

// Health check
app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', uptime: process.uptime() });
});

// WebSocket authentication & events
io.use((socket, next) => {
    const token = socket.handshake.auth.token;
    if (!token) return next(new Error('Authentication required'));

    try {
        const payload = AuthService.verifyToken(token);
        (socket as any).user = payload;
        next();
    } catch {
        next(new Error('Invalid token'));
    }
});

io.on('connection', (socket) => {
    const user = (socket as any).user;
    console.log(`🔌 Socket connected: ${user.username}`);

    // Subscribe to bot events
    socket.on('bot:subscribe', (botId: string) => {
        socket.join(`bot:${botId}`);
        console.log(`📡 ${user.username} subscribed to bot ${botId}`);
    });

    socket.on('bot:unsubscribe', (botId: string) => {
        socket.leave(`bot:${botId}`);
    });

    // Real-time chat
    socket.on('bot:sendChat', async ({ botId, message }: { botId: string; message: string }) => {
        try {
            await botManager.sendChat(botId, message);
        } catch (e: any) {
            socket.emit('error', { message: e.message });
        }
    });

    // Real-time goto
    socket.on('bot:goto', async ({ botId, x, y, z }: { botId: string; x: number; y: number; z: number }) => {
        try {
            await botManager.gotoPosition(botId, x, y, z);
            socket.emit('bot:gotoComplete', { botId, x, y, z });
        } catch (e: any) {
            socket.emit('error', { message: e.message });
        }
    });

    socket.on('disconnect', () => {
        console.log(`🔌 Socket disconnected: ${user.username}`);
    });
});

// Start server
httpServer.listen(PORT, () => {
    console.log(`
  ╔══════════════════════════════════════╗
  ║    🤖 AFK Bot Platform Backend      ║
  ║    Running on port ${PORT}             ║
  ║    Frontend: ${FRONTEND_URL}  ║
  ╚══════════════════════════════════════╝
  `);
});

export { app, io, botManager };
