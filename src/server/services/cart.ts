import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CartItem, CartView, UserProfile } from '../../shared/types.js';
import { config } from '../config.js';
import { estimateEtaMinutes } from './geo.js';
import { evaluateDishSafety, type GuardrailViolation } from '../security/guardrails.js';

interface RawCartRow {
  id: string;
  dish_id: string;
  restaurant_id: string;
  quantity: number;
  notes: string | null;
  dish_name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: number;
  spice_level: number;
  allergens_json: string;
  unit_price: number;
  prep_minutes: number;
  restaurant_name: string;
  is_open: number;
  rest_lat: number;
  rest_lng: number;
}

export function computeFees(subtotal: number): { delivery_fee: number; taxes: number; total: number } {
  if (subtotal <= 0) return { delivery_fee: 0, taxes: 0, total: 0 };
  const delivery_fee = subtotal >= config.freeDeliveryAbove ? 0 : config.defaultDeliveryFee;
  const taxes = Math.round(subtotal * config.taxRate);
  return {
    delivery_fee,
    taxes,
    total: subtotal + delivery_fee + taxes,
  };
}

export function computeCartFingerprint(items: CartItem[], restaurantId: string | null, address: string): string {
  const canonical = JSON.stringify({
    restaurantId,
    address,
    items: [...items]
      .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
      .map((i) => ({ dish_id: i.dish_id, quantity: i.quantity, unit_price: i.unit_price })),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function viewCart(db: DatabaseSync, user: UserProfile): CartView {
  const rows = db
    .prepare(
      `SELECT ci.id, ci.dish_id, ci.restaurant_id, ci.quantity, ci.notes,
              d.name as dish_name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens_json,
              d.price as unit_price, d.prep_minutes,
              r.name as restaurant_name, r.is_open, r.lat as rest_lat, r.lng as rest_lng
       FROM cart_items ci
       JOIN dishes d ON d.id = ci.dish_id
       JOIN restaurants r ON r.id = ci.restaurant_id
       WHERE ci.user_id = ?
       ORDER BY ci.created_at ASC`,
    )
    .all(user.id) as unknown as RawCartRow[];

  if (rows.length === 0) {
    return {
      restaurant_id: null,
      restaurant_name: null,
      restaurant_is_open: true,
      items: [],
      item_count: 0,
      subtotal: 0,
      delivery_fee: 0,
      taxes: 0,
      total: 0,
      eta_minutes: null,
      delivery_address: user.address,
      high_value_threshold: config.highValueThreshold,
      exceeds_high_value: false,
    };
  }

  const items: CartItem[] = rows.map((r) => {
    let allergens: string[] = [];
    try {
      allergens = JSON.parse(r.allergens_json);
    } catch {
      allergens = [];
    }
    return {
      id: r.id,
      dish_id: r.dish_id,
      restaurant_id: r.restaurant_id,
      restaurant_name: r.restaurant_name,
      dish_name: r.dish_name,
      veg_type: r.veg_type,
      jain_friendly: r.jain_friendly === 1,
      spice_level: r.spice_level,
      allergens,
      unit_price: r.unit_price,
      quantity: r.quantity,
      line_total: r.unit_price * r.quantity,
      prep_minutes: r.prep_minutes,
      notes: r.notes,
    };
  });

  const subtotal = items.reduce((sum, item) => sum + item.line_total, 0);
  const { delivery_fee, taxes, total } = computeFees(subtotal);
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const eta = estimateEtaMinutes(maxPrep, user.lat, user.lng, rows[0].rest_lat, rows[0].rest_lng);

  return {
    restaurant_id: rows[0].restaurant_id,
    restaurant_name: rows[0].restaurant_name,
    restaurant_is_open: rows[0].is_open === 1,
    items,
    item_count: items.reduce((sum, i) => sum + i.quantity, 0),
    subtotal,
    delivery_fee,
    taxes,
    total,
    eta_minutes: eta.eta_minutes,
    delivery_address: user.address,
    high_value_threshold: config.highValueThreshold,
    exceeds_high_value: total > config.highValueThreshold,
  };
}

export interface AddToCartResult {
  ok: boolean;
  cart: CartView;
  violation?: GuardrailViolation;
  alternatives?: Array<{ id: string; name: string; price: number; restaurant_id: string; spice_level: number }>;
  error?: string;
}

export function addToCart(
  db: DatabaseSync,
  user: UserProfile,
  input: {
    dish_id: string;
    quantity?: number;
    notes?: string;
    replace_cart_if_different_restaurant?: boolean;
  },
): AddToCartResult {
  const quantity = Math.max(1, Math.min(Math.round(input.quantity ?? 1), 50));

  const dish = db
    .prepare(
      `SELECT d.*, r.name as restaurant_name, r.is_open as restaurant_is_open
       FROM dishes d
       JOIN restaurants r ON r.id = d.restaurant_id
       WHERE d.id = ?`,
    )
    .get(input.dish_id) as
    | {
        id: string;
        restaurant_id: string;
        restaurant_name: string;
        restaurant_is_open: number;
        name: string;
        veg_type: 'veg' | 'egg' | 'nonveg';
        jain_friendly: number;
        spice_level: number;
        allergens_json: string;
        price: number;
      }
    | undefined;

  if (!dish) {
    return {
      ok: false,
      cart: viewCart(db, user),
      error: `Dish "${input.dish_id}" not found.`,
    };
  }

  // GUARDRAIL 1: Closed restaurant cannot accept orders/cart additions
  if (dish.restaurant_is_open !== 1) {
    return {
      ok: false,
      cart: viewCart(db, user),
      violation: {
        code: 'RESTAURANT_CLOSED',
        message: `Blocked: "${dish.restaurant_name}" is currently closed and cannot take orders.`,
        details: { restaurant_id: dish.restaurant_id, restaurant_name: dish.restaurant_name },
      },
      error: `${dish.restaurant_name} is currently closed and cannot take orders.`,
    };
  }

  // GUARDRAIL 2: Strict code-level allergen & diet check
  let allergens: string[] = [];
  try {
    allergens = JSON.parse(dish.allergens_json);
  } catch {
    allergens = [];
  }

  const safety = evaluateDishSafety(
    {
      id: dish.id,
      name: dish.name,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly === 1,
      allergens,
      price: dish.price,
    },
    user,
  );

  if (!safety.safe && safety.primaryViolation) {
    // Provide safe alternatives from the same restaurant first, else same city
    const candidates = db
      .prepare(
        `SELECT d.id, d.name, d.price, d.restaurant_id, d.veg_type, d.jain_friendly, d.allergens_json, d.spice_level
         FROM dishes d
         JOIN restaurants r ON r.id = d.restaurant_id
         WHERE r.is_open = 1 AND (d.restaurant_id = ? OR LOWER(r.city) = LOWER(?))
         ORDER BY CASE WHEN d.restaurant_id = ? THEN 0 ELSE 1 END, d.rating DESC
         LIMIT 60`,
      )
      .all(dish.restaurant_id, user.city, dish.restaurant_id) as unknown as Array<{
      id: string;
      name: string;
      price: number;
      restaurant_id: string;
      veg_type: 'veg' | 'egg' | 'nonveg';
      jain_friendly: number;
      allergens_json: string;
      spice_level: number;
    }>;

    const alternatives = candidates
      .filter((c) => {
        let ca: string[] = [];
        try {
          ca = JSON.parse(c.allergens_json);
        } catch {
          ca = [];
        }
        return evaluateDishSafety(
          {
            id: c.id,
            name: c.name,
            veg_type: c.veg_type,
            jain_friendly: c.jain_friendly === 1,
            allergens: ca,
            price: c.price,
          },
          user,
        ).safe;
      })
      .slice(0, 4)
      .map((c) => ({
        id: c.id,
        name: c.name,
        price: c.price,
        restaurant_id: c.restaurant_id,
        spice_level: c.spice_level,
      }));

    return {
      ok: false,
      cart: viewCart(db, user),
      violation: safety.primaryViolation,
      alternatives,
      error: safety.primaryViolation.message,
    };
  }

  // Single-restaurant cart rule
  const existingCartRest = db
    .prepare('SELECT restaurant_id FROM cart_items WHERE user_id = ? LIMIT 1')
    .get(user.id) as { restaurant_id: string } | undefined;

  if (existingCartRest && existingCartRest.restaurant_id !== dish.restaurant_id) {
    if (!input.replace_cart_if_different_restaurant) {
      return {
        ok: false,
        cart: viewCart(db, user),
        violation: {
          code: 'CROSS_RESTAURANT_CART',
          message:
            'Your cart already has items from another restaurant. Clear the cart or confirm replacing it before adding items from a different restaurant.',
          details: {
            existing_restaurant_id: existingCartRest.restaurant_id,
            requested_restaurant_id: dish.restaurant_id,
          },
        },
        error: 'Cart already has items from another restaurant.',
      };
    }
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  }

  const now = new Date().toISOString();
  const existingItem = db
    .prepare('SELECT id, quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
    .get(user.id, dish.id) as { id: string; quantity: number } | undefined;

  if (existingItem) {
    const newQty = Math.min(50, existingItem.quantity + quantity);
    db.prepare('UPDATE cart_items SET quantity = ?, notes = COALESCE(?, notes) WHERE id = ? AND user_id = ?').run(
      newQty,
      input.notes ?? null,
      existingItem.id,
      user.id,
    );
  } else {
    db.prepare(`
      INSERT INTO cart_items (id, user_id, dish_id, restaurant_id, quantity, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(`CI_${crypto.randomUUID().slice(0, 10)}`, user.id, dish.id, dish.restaurant_id, quantity, input.notes ?? null, now);
  }

  db.prepare(`
    INSERT INTO carts (user_id, restaurant_id, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET restaurant_id = excluded.restaurant_id, updated_at = excluded.updated_at
  `).run(user.id, dish.restaurant_id, now);

  return {
    ok: true,
    cart: viewCart(db, user),
  };
}

export function updateCartItemQuantity(
  db: DatabaseSync,
  user: UserProfile,
  dishId: string,
  quantity: number,
): CartView {
  if (quantity <= 0) {
    db.prepare('DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?').run(user.id, dishId);
  } else {
    db.prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND dish_id = ?').run(
      Math.min(50, Math.round(quantity)),
      user.id,
      dishId,
    );
  }
  const rem = db
    .prepare('SELECT restaurant_id FROM cart_items WHERE user_id = ? LIMIT 1')
    .get(user.id) as { restaurant_id: string } | undefined;
  db.prepare(`
    INSERT INTO carts (user_id, restaurant_id, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET restaurant_id = excluded.restaurant_id, updated_at = excluded.updated_at
  `).run(user.id, rem?.restaurant_id ?? null, new Date().toISOString());

  return viewCart(db, user);
}

export function clearCart(db: DatabaseSync, user: UserProfile): CartView {
  db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  db.prepare(`
    INSERT INTO carts (user_id, restaurant_id, updated_at)
    VALUES (?, NULL, ?)
    ON CONFLICT(user_id) DO UPDATE SET restaurant_id = NULL, updated_at = excluded.updated_at
  `).run(user.id, new Date().toISOString());
  return viewCart(db, user);
}
