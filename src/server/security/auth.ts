import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { CITY_CENTERS, config, resolveCity } from '../config.js';
import type { DietType, UserProfile } from '../../shared/types.js';
import { normalizeAllergens, normalizeDiet } from './guardrails.js';

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  const candidate = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(hash, 'hex');
  if (candidate.length !== stored.length) return false;
  return crypto.timingSafeEqual(candidate, stored);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSessionToken(db: DatabaseSync, userId: string, ttlMs = config.tokenTtlMs): string {
  const token = `twg_${crypto.randomBytes(24).toString('base64url')}`;
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userId, expiresAt.toISOString(), now.toISOString());
  return token;
}

export function revokeToken(db: DatabaseSync, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

interface RawUserRow {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens_json: string;
  default_budget: number;
  is_eval_user: number;
  created_at: string;
}

export function toUserProfile(row: RawUserRow): UserProfile {
  let allergens: string[] = [];
  try {
    allergens = JSON.parse(row.allergens_json);
  } catch {
    allergens = [];
  }
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    phone: row.phone ?? null,
    address: row.address,
    city: row.city,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens,
    default_budget: row.default_budget,
    is_eval_user: row.is_eval_user === 1,
    created_at: row.created_at,
  };
}

export function getUserById(db: DatabaseSync, userId: string): UserProfile | null {
  const row = db
    .prepare(
      `SELECT id, email, name, phone, address, city, lat, lng, diet, allergens_json, default_budget, is_eval_user, created_at
       FROM users WHERE id = ?`,
    )
    .get(userId) as RawUserRow | undefined;
  return row ? toUserProfile(row) : null;
}

export function getUserByToken(db: DatabaseSync, token: string | undefined | null): UserProfile | null {
  if (!token) return null;
  const trimmed = token.trim();
  if (!trimmed) return null;
  const tokenHash = hashToken(trimmed);
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.phone, u.address, u.city, u.lat, u.lng, u.diet, u.allergens_json, u.default_budget, u.is_eval_user, u.created_at, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(tokenHash) as (RawUserRow & { expires_at: string }) | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return toUserProfile(row);
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  // Allow query token ONLY for EventSource (SSE) where browsers cannot set custom Authorization headers
  if (typeof req.query.token === 'string' && req.path.includes('/stream')) {
    return req.query.token.trim();
  }
  return null;
}

export interface AuthedRequest extends Request {
  user?: UserProfile;
  bearerToken?: string;
}

export function requireAuth(db: DatabaseSync) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req);
    const user = getUserByToken(db, token);
    if (!user || !token) {
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Valid Bearer token required. Sign in at /api/auth/login or generate a test token at POST /api/eval/token.',
      });
      return;
    }
    req.user = user;
    req.bearerToken = token;
    next();
  };
}

export function createUser(
  db: DatabaseSync,
  input: {
    email: string;
    password: string;
    name?: string;
    phone?: string;
    city?: string;
    address?: string;
    lat?: number;
    lng?: number;
    diet?: string;
    allergens?: string[];
    default_budget?: number;
    is_eval_user?: boolean;
  },
): UserProfile {
  const id = `U_${crypto.randomUUID().slice(0, 12)}`;
  const city = resolveCity(input.city);
  const center = CITY_CENTERS[city] ?? CITY_CENTERS.Bengaluru;
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens ?? []);
  const defaultBudget =
    typeof input.default_budget === 'number' && Number.isFinite(input.default_budget) && input.default_budget > 0
      ? Math.round(input.default_budget)
      : 500;
  const { hash, salt } = hashPassword(input.password);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (id, email, name, phone, password_hash, password_salt, address, city, lat, lng, diet, allergens_json, default_budget, is_eval_user, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.email.trim().toLowerCase(),
    (input.name ?? input.email.split('@')[0] ?? 'Twiggy User').trim(),
    input.phone?.trim() || null,
    hash,
    salt,
    (input.address ?? center.defaultAddress).trim(),
    city,
    typeof input.lat === 'number' ? input.lat : center.lat,
    typeof input.lng === 'number' ? input.lng : center.lng,
    diet,
    JSON.stringify(allergens),
    defaultBudget,
    input.is_eval_user ? 1 : 0,
    now,
  );

  return getUserById(db, id)!;
}
