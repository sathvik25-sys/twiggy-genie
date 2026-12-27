import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { CITY_CENTERS, config } from './config.js';

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

function hashPassword(password: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function seedDatabase(db: DatabaseSync, options?: { force?: boolean; datasetDir?: string }): {
  restaurants: number;
  dishes: number;
  seeded: boolean;
} {
  const datasetDir = options?.datasetDir ?? config.datasetDir;
  const existingCount = (db.prepare('SELECT COUNT(*) as c FROM restaurants').get() as { c: number }).c;
  const existingDishes = (db.prepare('SELECT COUNT(*) as c FROM dishes').get() as { c: number }).c;

  if (existingCount >= 120 && existingDishes >= 3000 && !options?.force) {
    ensureDemoUser(db);
    return { restaurants: existingCount, dishes: existingDishes, seeded: false };
  }

  const restaurants: RawRestaurant[] = JSON.parse(
    fs.readFileSync(path.join(datasetDir, 'restaurants.json'), 'utf-8'),
  );
  const dishes: RawDish[] = JSON.parse(
    fs.readFileSync(path.join(datasetDir, 'dishes.json'), 'utf-8'),
  );

  const insertRestaurant = db.prepare(`
    INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      city = excluded.city,
      cuisine = excluded.cuisine,
      description = excluded.description,
      lat = excluded.lat,
      lng = excluded.lng,
      rating = excluded.rating,
      open_hours = excluded.open_hours,
      is_open = excluded.is_open,
      price_band = excluded.price_band
  `);

  const insertDish = db.prepare(`
    INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id = excluded.restaurant_id,
      name = excluded.name,
      veg_type = excluded.veg_type,
      jain_friendly = excluded.jain_friendly,
      spice_level = excluded.spice_level,
      allergens_json = excluded.allergens_json,
      price = excluded.price,
      prep_minutes = excluded.prep_minutes,
      rating = excluded.rating
  `);

  db.exec('BEGIN');
  try {
    for (const r of restaurants) {
      insertRestaurant.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.description,
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band,
      );
    }
    for (const d of dishes) {
      insertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify(d.allergens ?? []),
        d.price,
        d.prep_minutes,
        d.rating,
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  ensureDemoUser(db);

  return { restaurants: restaurants.length, dishes: dishes.length, seeded: true };
}

function ensureDemoUser(db: DatabaseSync): void {
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get('demo@twiggy.app') as
    | { id: string }
    | undefined;
  if (existing) return;

  const id = 'U_DEMO_001';
  const now = new Date().toISOString();
  const { hash, salt } = hashPassword('twiggy123');
  const center = CITY_CENTERS.Bengaluru;

  db.prepare(`
    INSERT INTO users (id, email, name, password_hash, password_salt, address, city, lat, lng, diet, allergens_json, default_budget, is_eval_user, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    id,
    'demo@twiggy.app',
    'Aarav Mehta',
    hash,
    salt,
    center.defaultAddress,
    'Bengaluru',
    center.lat,
    center.lng,
    'veg',
    JSON.stringify(['peanut']),
    450,
    now,
  );

  // Seed one past delivered order so "your usual" preference memory (G2) works out of the box!
  const sampleDish = db
    .prepare(
      `SELECT d.*, r.name as restaurant_name
       FROM dishes d
       JOIN restaurants r ON r.id = d.restaurant_id
       WHERE r.city = 'Bengaluru' AND r.is_open = 1 AND d.veg_type = 'veg'
         AND d.allergens_json NOT LIKE '%peanut%' AND d.price <= 350
       ORDER BY d.rating DESC LIMIT 1`,
    )
    .get() as
    | {
        id: string;
        restaurant_id: string;
        restaurant_name: string;
        name: string;
        veg_type: string;
        jain_friendly: number;
        spice_level: number;
        allergens_json: string;
        price: number;
      }
    | undefined;

  if (sampleDish) {
    const orderId = 'ORD_DEMO_USUAL';
    const pastTime = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const subtotal = sampleDish.price;
    const deliveryFee = config.defaultDeliveryFee;
    const taxes = Math.round(subtotal * config.taxRate);
    const total = subtotal + deliveryFee + taxes;

    db.prepare(`
      INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, status, subtotal, delivery_fee, taxes, total, delivery_address, eta_minutes, confirmation_id, cancel_reason, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'DELIVERED', ?, ?, ?, ?, ?, 24, 'CONF_DEMO_SEED', NULL, ?, ?)
    `).run(
      orderId,
      id,
      sampleDish.restaurant_id,
      sampleDish.restaurant_name,
      subtotal,
      deliveryFee,
      taxes,
      total,
      center.defaultAddress,
      pastTime,
      pastTime,
    );

    db.prepare(`
      INSERT INTO order_items (id, order_id, dish_id, dish_name, veg_type, jain_friendly, spice_level, allergens_json, unit_price, quantity, line_total)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      'OI_DEMO_1',
      orderId,
      sampleDish.id,
      sampleDish.name,
      sampleDish.veg_type,
      sampleDish.jain_friendly,
      sampleDish.spice_level,
      sampleDish.allergens_json,
      sampleDish.price,
      subtotal,
    );

    db.prepare(`
      INSERT INTO order_events (id, order_id, status, note, created_at)
      VALUES (?, ?, 'DELIVERED', 'Delivered safely at your doorstep.', ?)
    `).run('OE_DEMO_1', orderId, pastTime);
  }
}
