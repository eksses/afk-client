import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import prisma from '../lib/prisma.js';

const JWT_SECRET = process.env.JWT_SECRET || 'change-me';
const TOKEN_EXPIRY = '7d';

export interface TokenPayload {
    userId: string;
    username: string;
    role: string;
}

export class AuthService {
    static async register(username: string, password: string, email?: string) {
        const existing = await prisma.user.findUnique({ where: { username } });
        if (existing) throw new Error('Username already taken');

        // Get the free tier
        let freeTier = await prisma.tier.findUnique({ where: { name: 'Free' } });
        if (!freeTier) {
            freeTier = await prisma.tier.create({
                data: { name: 'Free', maxBots: 2, features: '{}', price: 0 },
            });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const user = await prisma.user.create({
            data: {
                username,
                password: hashedPassword,
                email: email || null,
                role: 'USER',
                tierId: freeTier.id,
            },
            include: { tier: true },
        });

        const token = this.generateToken(user);
        return { user: this.sanitizeUser(user), token };
    }

    static async login(username: string, password: string) {
        const user = await prisma.user.findUnique({
            where: { username },
            include: { tier: true },
        });
        if (!user) throw new Error('Invalid credentials');

        const valid = await bcrypt.compare(password, user.password);
        if (!valid) throw new Error('Invalid credentials');

        const token = this.generateToken(user);
        return { user: this.sanitizeUser(user), token };
    }

    static generateToken(user: { id: string; username: string; role: string }): string {
        return jwt.sign(
            { userId: user.id, username: user.username, role: user.role } as TokenPayload,
            JWT_SECRET,
            { expiresIn: TOKEN_EXPIRY }
        );
    }

    static verifyToken(token: string): TokenPayload {
        return jwt.verify(token, JWT_SECRET) as TokenPayload;
    }

    static sanitizeUser(user: any) {
        const { password, ...safe } = user;
        return safe;
    }
}
