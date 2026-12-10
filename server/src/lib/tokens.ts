import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import type { Plan } from '../types.js';

export interface TokenPayload {
  sub: string;
  email: string;
  plan: Plan;
}

export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, 10);
}

export function verifyPassword(plain: string, hash: string): boolean {
  try {
    return bcrypt.compareSync(plain, hash);
  } catch {
    return false;
  }
}

export function signToken(payload: TokenPayload): string {
  return jwt.sign(payload, config.jwtSecret, { expiresIn: '30d' });
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const decoded = jwt.verify(token, config.jwtSecret);
    if (typeof decoded === 'string') return null;
    const { sub, email, plan } = decoded as jwt.JwtPayload & Partial<TokenPayload>;
    if (!sub || !email) return null;
    return { sub, email, plan: plan === 'pro' ? 'pro' : 'free' };
  } catch {
    return null;
  }
}

export function newId(prefix = ''): string {
  return prefix + crypto.randomUUID();
}

/** Short, human-typable license code, e.g. AFK-7K2M-9QX4-PL8T */
export function newLicenseKey(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const block = () =>
    Array.from({ length: 4 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
  return ['AFK', block(), block(), block()].join('-');
}
