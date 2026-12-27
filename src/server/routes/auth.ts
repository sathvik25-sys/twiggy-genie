import { Router } from 'express';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { CITY_CENTERS, SUPPORTED_CITIES, config, resolveCity } from '../config.js';
import {
  type AuthedRequest,
  createSessionToken,
  createUser,
  extractBearerToken,
  getUserById,
  requireAuth,
  revokeToken,
  verifyPassword,
} from '../security/auth.js';
import { normalizeAllergens, normalizeDiet } from '../security/guardrails.js';

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1).max(80).optional(),
  phone: z.string().max(24).optional(),
  city: z.string().optional(),
  address: z.string().min(3).max(200).optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  default_budget: z.number().positive().max(20000).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const profileUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  phone: z.string().max(24).nullable().optional(),
  city: z.string().optional(),
  address: z.string().min(3).max(200).optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  default_budget: z.number().positive().max(20000).optional(),
});

const evalTokenSchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).or(z.string()).default('veg'),
  allergens: z.array(z.string()).default([]),
  city: z.string().default('Bengaluru'),
  budget: z.number().positive().max(50000).default(500),
  address: z.string().optional(),
  name: z.string().optional(),
});

export function createAuthRouter(db: DatabaseSync): Router {
  const router = Router();
  const auth = requireAuth(db);

  // POST /api/eval/token — REQUIRED automated evaluation contract
  router.post('/eval/token', (req, res) => {
    const parsed = evalTokenSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_PROFILE', details: parsed.error.flatten() });
      return;
    }
    const { diet, allergens, city, budget, address, name } = parsed.data;
    const resolvedCity = resolveCity(city);
    const center = CITY_CENTERS[resolvedCity] ?? CITY_CENTERS.Bengaluru;
    const tag = crypto.randomBytes(6).toString('hex');

    const user = createUser(db, {
      email: `eval-${tag}@twiggy.eval`,
      password: crypto.randomBytes(16).toString('hex'),
      name: name ?? `Eval User (${tag.slice(0, 4)})`,
      city: resolvedCity,
      address: address ?? center.defaultAddress,
      lat: center.lat,
      lng: center.lng,
      diet: normalizeDiet(diet),
      allergens: normalizeAllergens(allergens),
      default_budget: budget,
      is_eval_user: true,
    });

    const token = createSessionToken(db, user.id, config.evalTokenTtlMs);
    res.status(201).json({
      token,
      user,
      mcp_endpoint: '/mcp',
      expires_in_seconds: Math.round(config.evalTokenTtlMs / 1000),
    });
  });

  // POST /api/auth/signup
  router.post('/auth/signup', (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
      return;
    }
    const email = parsed.data.email.trim().toLowerCase();
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists.' });
      return;
    }
    const user = createUser(db, {
      ...parsed.data,
      email,
      is_eval_user: false,
    });
    const token = createSessionToken(db, user.id);
    res.status(201).json({ token, user });
  });

  // POST /api/auth/login
  router.post('/auth/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
      return;
    }
    const email = parsed.data.email.trim().toLowerCase();
    const row = db
      .prepare('SELECT id, password_hash, password_salt FROM users WHERE email = ?')
      .get(email) as { id: string; password_hash: string; password_salt: string } | undefined;

    if (!row || !verifyPassword(parsed.data.password, row.password_hash, row.password_salt)) {
      res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Incorrect email or password.' });
      return;
    }

    const user = getUserById(db, row.id)!;
    const token = createSessionToken(db, user.id);
    res.json({ token, user });
  });

  // POST /api/auth/logout
  router.post('/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) revokeToken(db, token);
    res.json({ ok: true });
  });

  // GET /api/profile
  router.get('/profile', auth, (req: AuthedRequest, res) => {
    res.json({ user: req.user, supported_cities: SUPPORTED_CITIES });
  });

  // PATCH /api/profile
  router.patch('/profile', auth, (req: AuthedRequest, res) => {
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
      return;
    }
    const current = req.user!;
    const city = parsed.data.city ? resolveCity(parsed.data.city) : current.city;
    const center = CITY_CENTERS[city] ?? CITY_CENTERS.Bengaluru;
    const cityChanged = city !== current.city;
    const diet = parsed.data.diet ? normalizeDiet(parsed.data.diet) : current.diet;
    const allergens = parsed.data.allergens ? normalizeAllergens(parsed.data.allergens) : current.allergens;
    const address = parsed.data.address?.trim() ?? (cityChanged ? center.defaultAddress : current.address);
    const lat = cityChanged ? center.lat : current.lat;
    const lng = cityChanged ? center.lng : current.lng;
    const defaultBudget = parsed.data.default_budget ? Math.round(parsed.data.default_budget) : current.default_budget;
    const name = parsed.data.name?.trim() ?? current.name;
    const phone =
      parsed.data.phone !== undefined ? (parsed.data.phone?.trim() || null) : (current.phone ?? null);

    db.prepare(`
      UPDATE users
      SET name = ?, phone = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, default_budget = ?
      WHERE id = ?
    `).run(name, phone, city, address, lat, lng, diet, JSON.stringify(allergens), defaultBudget, current.id);

    res.json({ user: getUserById(db, current.id) });
  });

  return router;
}
