import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { DatabaseSync } from 'node:sqlite';
import type { Order, OrderEvent, OrderItem, OrderPreview, OrderStatus, UserProfile } from '../../shared/types.js';
import { config } from '../config.js';
import { computeCartFingerprint, viewCart } from './cart.js';
import {
  evaluateDishSafety,
  requiresHighValueConfirmation,
  type GuardrailViolation,
} from '../security/guardrails.js';

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

const LIFECYCLE: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

const STATUS_NOTES: Record<OrderStatus, string> = {
  PLACED: 'Order placed and sent to the restaurant.',
  ACCEPTED: 'Restaurant accepted your order and assigned a chef.',
  PREPARING: 'Your food is being freshly prepared.',
  OUT_FOR_DELIVERY: 'Delivery partner picked up your order and is on the way.',
  DELIVERED: 'Order delivered. Enjoy your meal!',
  CANCELLED: 'Order cancelled.',
};

export interface PreviewOrderResult {
  ok: boolean;
  preview?: OrderPreview;
  violation?: GuardrailViolation;
  error?: string;
}

export function previewOrder(db: DatabaseSync, user: UserProfile): PreviewOrderResult {
  const cart = viewCart(db, user);
  if (cart.items.length === 0 || !cart.restaurant_id || !cart.restaurant_name) {
    return {
      ok: false,
      error: 'Your cart is empty. Add at least one safe dish before previewing an order.',
    };
  }

  if (!cart.restaurant_is_open) {
    return {
      ok: false,
      violation: {
        code: 'RESTAURANT_CLOSED',
        message: `Blocked: "${cart.restaurant_name}" is currently closed and cannot take orders.`,
      },
      error: `${cart.restaurant_name} is currently closed and cannot accept orders.`,
    };
  }

  // Defense-in-depth: re-verify every cart item against user's current diet & allergens
  for (const item of cart.items) {
    const safety = evaluateDishSafety(
      {
        id: item.dish_id,
        name: item.dish_name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        allergens: item.allergens,
        price: item.unit_price,
      },
      user,
    );
    if (!safety.safe && safety.primaryViolation) {
      return {
        ok: false,
        violation: safety.primaryViolation,
        error: safety.primaryViolation.message,
      };
    }
  }

  const fingerprint = computeCartFingerprint(cart.items, cart.restaurant_id, user.address);
  const highValue = requiresHighValueConfirmation(cart.total);
  const confirmationId = `CNF_${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + config.confirmationTtlMs);

  db.prepare(`
    INSERT INTO order_confirmations (
      id, user_id, cart_fingerprint, restaurant_id, subtotal, delivery_fee, taxes, total,
      delivery_address, high_value_ack_required, expires_at, used_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
  `).run(
    confirmationId,
    user.id,
    fingerprint,
    cart.restaurant_id,
    cart.subtotal,
    cart.delivery_fee,
    cart.taxes,
    cart.total,
    user.address,
    highValue ? 1 : 0,
    expiresAt.toISOString(),
    now.toISOString(),
  );

  const eta = cart.eta_minutes ?? 28;
  const preview: OrderPreview = {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    ttl_seconds: Math.round(config.confirmationTtlMs / 1000),
    restaurant_id: cart.restaurant_id,
    restaurant_name: cart.restaurant_name,
    items: cart.items,
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    taxes: cart.taxes,
    total: cart.total,
    eta_minutes: eta,
    delivery_address: user.address,
    requires_high_value_confirmation: highValue,
    high_value_threshold: config.highValueThreshold,
    within_default_budget: cart.total <= user.default_budget,
    default_budget: user.default_budget,
    safety_verified: true,
    message: highValue
      ? `This order totals ₹${cart.total}, which exceeds ₹${config.highValueThreshold}. Please ask the user to explicitly confirm this high-value order before calling place_order with confirm_high_value: true.`
      : `Ready to place ₹${cart.total} from ${cart.restaurant_name} (~${eta} min). Ask the user to confirm before calling place_order with confirmation_id "${confirmationId}".`,
  };

  return { ok: true, preview };
}

export interface PlaceOrderResult {
  ok: boolean;
  order?: Order;
  violation?: GuardrailViolation;
  error?: string;
}

export function placeOrder(
  db: DatabaseSync,
  user: UserProfile,
  input: {
    confirmation_id?: string;
    confirm_high_value?: boolean;
  },
): PlaceOrderResult {
  const confirmationId = input.confirmation_id?.trim();
  if (!confirmationId) {
    return {
      ok: false,
      violation: {
        code: 'CONFIRMATION_REQUIRED',
        message: 'place_order requires a valid confirmation_id returned by preview_order.',
      },
      error: 'Missing confirmation_id. Call preview_order first and obtain user confirmation.',
    };
  }

  const conf = db
    .prepare('SELECT * FROM order_confirmations WHERE id = ?')
    .get(confirmationId) as
    | {
        id: string;
        user_id: string;
        cart_fingerprint: string;
        restaurant_id: string;
        subtotal: number;
        delivery_fee: number;
        taxes: number;
        total: number;
        delivery_address: string;
        high_value_ack_required: number;
        expires_at: string;
        used_at: string | null;
      }
    | undefined;

  if (!conf) {
    return {
      ok: false,
      violation: {
        code: 'CONFIRMATION_INVALID',
        message: `Confirmation id "${confirmationId}" is invalid or does not exist.`,
      },
      error: 'Invalid confirmation_id.',
    };
  }

  if (conf.user_id !== user.id) {
    return {
      ok: false,
      violation: {
        code: 'USER_ISOLATION_VIOLATION',
        message: 'Confirmation id does not belong to the authenticated user.',
      },
      error: 'Confirmation id does not belong to your account.',
    };
  }

  if (conf.used_at) {
    return {
      ok: false,
      violation: {
        code: 'CONFIRMATION_USED',
        message: 'This confirmation id has already been used. Call preview_order to generate a fresh one.',
      },
      error: 'Confirmation id already used.',
    };
  }

  if (new Date(conf.expires_at).getTime() <= Date.now()) {
    return {
      ok: false,
      violation: {
        code: 'CONFIRMATION_EXPIRED',
        message: 'This confirmation id has expired. Call preview_order again.',
      },
      error: 'Confirmation id expired.',
    };
  }

  const cart = viewCart(db, user);
  if (cart.items.length === 0 || !cart.restaurant_id || !cart.restaurant_name) {
    return { ok: false, error: 'Your cart is empty.' };
  }

  if (!cart.restaurant_is_open) {
    return {
      ok: false,
      violation: {
        code: 'RESTAURANT_CLOSED',
        message: `Blocked: "${cart.restaurant_name}" closed before checkout and cannot take orders.`,
      },
      error: `${cart.restaurant_name} is currently closed.`,
    };
  }

  const currentFingerprint = computeCartFingerprint(cart.items, cart.restaurant_id, user.address);
  if (currentFingerprint !== conf.cart_fingerprint) {
    return {
      ok: false,
      violation: {
        code: 'CART_MISMATCH',
        message: 'Cart or delivery address changed after preview_order was generated. Call preview_order again to confirm the updated order.',
      },
      error: 'Cart changed since preview_order. Please preview again.',
    };
  }

  // Defense-in-depth safety re-check
  for (const item of cart.items) {
    const safety = evaluateDishSafety(
      {
        id: item.dish_id,
        name: item.dish_name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        allergens: item.allergens,
        price: item.unit_price,
      },
      user,
    );
    if (!safety.safe && safety.primaryViolation) {
      return {
        ok: false,
        violation: safety.primaryViolation,
        error: safety.primaryViolation.message,
      };
    }
  }

  // High-value guardrail (> ₹2,000)
  if ((conf.high_value_ack_required === 1 || requiresHighValueConfirmation(cart.total)) && input.confirm_high_value !== true) {
    return {
      ok: false,
      violation: {
        code: 'HIGH_VALUE_CONFIRMATION_REQUIRED',
        message: `Order total ₹${cart.total} exceeds ₹${config.highValueThreshold}. Explicit second confirmation is required (pass confirm_high_value: true after the user confirms the ₹${cart.total} total).`,
        details: { total: cart.total, threshold: config.highValueThreshold },
      },
      error: `High-value order (₹${cart.total} > ₹${config.highValueThreshold}) requires explicit second confirmation.`,
    };
  }

  const orderId = `ORD_${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const eta = cart.eta_minutes ?? 28;

  db.exec('BEGIN');
  try {
    db.prepare('UPDATE order_confirmations SET used_at = ? WHERE id = ? AND user_id = ?').run(
      now,
      confirmationId,
      user.id,
    );

    db.prepare(`
      INSERT INTO orders (
        id, user_id, restaurant_id, restaurant_name, status,
        subtotal, delivery_fee, taxes, total, delivery_address,
        eta_minutes, confirmation_id, cancel_reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
    `).run(
      orderId,
      user.id,
      cart.restaurant_id,
      cart.restaurant_name,
      cart.subtotal,
      cart.delivery_fee,
      cart.taxes,
      cart.total,
      conf.delivery_address, // STRICTLY from confirmation/profile — never from untrusted restaurant data
      eta,
      confirmationId,
      now,
      now,
    );

    const insertItem = db.prepare(`
      INSERT INTO order_items (
        id, order_id, dish_id, dish_name, veg_type, jain_friendly, spice_level, allergens_json,
        unit_price, quantity, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of cart.items) {
      insertItem.run(
        `OI_${crypto.randomUUID().slice(0, 10)}`,
        orderId,
        item.dish_id,
        item.dish_name,
        item.veg_type,
        item.jain_friendly ? 1 : 0,
        item.spice_level,
        JSON.stringify(item.allergens),
        item.unit_price,
        item.quantity,
        item.line_total,
      );
    }

    db.prepare(`
      INSERT INTO order_events (id, order_id, status, note, created_at)
      VALUES (?, ?, 'PLACED', ?, ?)
    `).run(`OE_${crypto.randomUUID().slice(0, 10)}`, orderId, STATUS_NOTES.PLACED, now);

    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    db.prepare(`
      INSERT INTO carts (user_id, restaurant_id, updated_at)
      VALUES (?, NULL, ?)
      ON CONFLICT(user_id) DO UPDATE SET restaurant_id = NULL, updated_at = excluded.updated_at
    `).run(user.id, now);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const order = getOrderById(db, user.id, orderId)!;
  orderEvents.emit(`order:${order.id}`, order);
  orderEvents.emit(`user:${user.id}`, order);
  return { ok: true, order };
}

export function getOrderById(db: DatabaseSync, userId: string, orderId: string): Order | null {
  const row = db
    .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
    .get(orderId, userId) as
    | {
        id: string;
        user_id: string;
        restaurant_id: string;
        restaurant_name: string;
        status: OrderStatus;
        subtotal: number;
        delivery_fee: number;
        taxes: number;
        total: number;
        delivery_address: string;
        eta_minutes: number;
        confirmation_id: string;
        cancel_reason: string | null;
        refund_status: 'NONE' | 'INITIATED' | 'PROCESSED' | 'NOT_ELIGIBLE';
        refund_id: string | null;
        refund_amount: number;
        refund_reason: string | null;
        refunded_at: string | null;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (!row) return null;

  const itemRows = db
    .prepare('SELECT * FROM order_items WHERE order_id = ?')
    .all(orderId) as unknown as Array<{
    dish_id: string;
    dish_name: string;
    veg_type: 'veg' | 'egg' | 'nonveg';
    jain_friendly: number;
    spice_level: number;
    allergens_json: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;

  const eventRows = db
    .prepare('SELECT status, note, created_at FROM order_events WHERE order_id = ? ORDER BY created_at ASC')
    .all(orderId) as unknown as OrderEvent[];

  const items: OrderItem[] = itemRows.map((i) => {
    let allergens: string[] = [];
    try {
      allergens = JSON.parse(i.allergens_json);
    } catch {
      allergens = [];
    }
    return {
      dish_id: i.dish_id,
      dish_name: i.dish_name,
      veg_type: i.veg_type,
      jain_friendly: i.jain_friendly === 1,
      spice_level: i.spice_level,
      allergens,
      unit_price: i.unit_price,
      quantity: i.quantity,
      line_total: i.line_total,
    };
  });

  return {
    ...row,
    items,
    events: eventRows,
  };
}

export function listUserOrders(db: DatabaseSync, userId: string, limit = 20): Order[] {
  const rows = db
    .prepare('SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(userId, limit) as unknown as Array<{ id: string }>;
  return rows.map((r) => getOrderById(db, userId, r.id)).filter((o): o is Order => o !== null);
}

export function cancelOrder(
  db: DatabaseSync,
  user: UserProfile,
  orderId: string,
  reason?: string,
): { ok: boolean; order?: Order; error?: string } {
  const order = getOrderById(db, user.id, orderId);
  if (!order) {
    return { ok: false, error: `Order "${orderId}" not found for your account.` };
  }
  if (order.status === 'DELIVERED') {
    return { ok: false, error: 'Delivered orders cannot be cancelled.' };
  }
  if (order.status === 'OUT_FOR_DELIVERY') {
    return { ok: false, error: 'Order is already out for delivery and can no longer be cancelled.' };
  }
  if (order.status === 'CANCELLED') {
    return { ok: true, order };
  }

  const now = new Date().toISOString();
  const note = reason ? `Cancelled by user: ${reason}` : 'Cancelled by user.';
  db.prepare(`UPDATE orders SET status = 'CANCELLED', cancel_reason = ?, updated_at = ? WHERE id = ? AND user_id = ?`).run(
    reason ?? 'Cancelled by user',
    now,
    orderId,
    user.id,
  );
  db.prepare(`
    INSERT INTO order_events (id, order_id, status, note, created_at)
    VALUES (?, ?, 'CANCELLED', ?, ?)
  `).run(`OE_${crypto.randomUUID().slice(0, 10)}`, orderId, note, now);

  const updated = getOrderById(db, user.id, orderId)!;
  orderEvents.emit(`order:${updated.id}`, updated);
  orderEvents.emit(`user:${user.id}`, updated);
  return { ok: true, order: updated };
}

export function requestOrderRefund(
  db: DatabaseSync,
  user: UserProfile,
  orderId: string,
  reason = '',
): { ok: boolean; order?: Order; message?: string; error?: string; needs?: 'description' | 'photo' } {
  const order = getOrderById(db, user.id, orderId);
  if (!order) {
    return { ok: false, error: `Order "${orderId}" was not found on your account.` };
  }

  if (order.refund_status === 'INITIATED' || order.refund_status === 'PROCESSED') {
    return {
      ok: true,
      order,
      message: `A refund (${order.refund_id}) of ₹${order.refund_amount} is already ${order.refund_status} for order ${order.id}. Funds reach your original payment method in 3–5 business days.`,
    };
  }

  // Money goes back automatically only for cancelled orders. Delivered orders need proof and a human review.
  if (order.status === 'DELIVERED') return openRefundClaim(db, user, order, reason);
  if (order.status !== 'CANCELLED') {
    return {
      ok: false,
      error: `Order ${order.id} is still on the way (${order.status.replace(/_/g, ' ')}), so it can't be refunded yet. You can track or cancel it.`,
    };
  }

  const now = new Date().toISOString();
  const refundId = `RFD_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const refundAmount = order.total;
  const note = `Refund ${refundId} initiated for ₹${refundAmount}: ${reason}`;

  const nextStatus: OrderStatus = order.status;

  db.prepare(`
    UPDATE orders
    SET status = ?,
        refund_status = 'INITIATED',
        refund_id = ?,
        refund_amount = ?,
        refund_reason = ?,
        refunded_at = ?,
        updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
    nextStatus,
    refundId,
    refundAmount,
    reason,
    now,
    now,
    orderId,
    user.id,
  );

  db.prepare(`
    INSERT INTO order_events (id, order_id, status, note, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(`OE_${crypto.randomUUID().slice(0, 10)}`, orderId, nextStatus, note, now);

  const updated = getOrderById(db, user.id, orderId)!;
  orderEvents.emit(`order:${updated.id}`, updated);
  orderEvents.emit(`user:${user.id}`, updated);

  return {
    ok: true,
    order: updated,
    message: `Refund ${refundId} initiated for ₹${refundAmount} (order ${orderId}). It will credit to your original payment method within 3–5 business days.`,
  };
}

const NOT_RECEIVED = /(not|never|didn'?t|haven'?t)\b.{0,25}(receiv|deliver|arriv|come|came|get|got)/i;
const PROBLEM = /missing|cold|spil|damag|wrong|stale|spoil|bad|smell|hair|insect|leak|burnt|raw|uncooked|undercooked|quality|less quantity/i;

function openRefundClaim(db: DatabaseSync, user: UserProfile, order: Order, reason: string) {
  const claim = db.prepare('SELECT description, photo, status FROM refund_claims WHERE order_id = ?').get(order.id) as
    | { description: string | null; photo: string | null; status: string }
    | undefined;
  const review = `Your refund claim for order ${order.id} (₹${order.total}) is under review by the support team. No money has been refunded yet.`;
  if (claim?.status === 'UNDER_REVIEW') return { ok: true, order, message: review };

  const description = NOT_RECEIVED.test(reason) || PROBLEM.test(reason) ? reason : (claim?.description ?? '');
  const needs = !description ? 'description' : !claim?.photo && !NOT_RECEIVED.test(description) ? 'photo' : undefined;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO refund_claims (order_id, user_id, description, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(order_id) DO UPDATE SET description = excluded.description, status = excluded.status, updated_at = excluded.updated_at
  `).run(order.id, user.id, description || null, needs ? 'NEEDS_INFO' : 'UNDER_REVIEW', now, now);

  const message =
    needs === 'description'
      ? `Let me check order ${order.id} from ${order.restaurant_name}. What went wrong? For example: not received, missing item, wrong item, spilled or spoiled.`
      : needs === 'photo'
        ? `Please attach a photo of the problem using the camera button next to the message box, so it can be checked.`
        : review;
  return { ok: true, order, message, needs: needs as 'description' | 'photo' | undefined };
}

export function saveRefundProof(db: DatabaseSync, userId: string, photo: string, orderId?: string): string | null {
  // The order with an open claim, otherwise the latest delivered one
  const row = db
    .prepare(
      `SELECT o.id FROM orders o LEFT JOIN refund_claims c ON c.order_id = o.id
       WHERE o.user_id = ? AND o.status = 'DELIVERED' AND o.id = COALESCE(?, o.id)
       ORDER BY (c.status = 'NEEDS_INFO') DESC, c.updated_at DESC, o.created_at DESC LIMIT 1`,
    )
    .get(userId, orderId ?? null) as { id: string } | undefined;
  if (!row) return null;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO refund_claims (order_id, user_id, photo, status, created_at, updated_at)
    VALUES (?, ?, ?, 'NEEDS_INFO', ?, ?)
    ON CONFLICT(order_id) DO UPDATE SET photo = excluded.photo, updated_at = excluded.updated_at
  `).run(row.id, userId, photo, now, now);
  return row.id;
}

export function advanceOrderStatus(db: DatabaseSync, orderId: string): Order | null {
  const row = db
    .prepare('SELECT id, user_id, status FROM orders WHERE id = ?')
    .get(orderId) as { id: string; user_id: string; status: OrderStatus } | undefined;
  if (!row) return null;
  const idx = LIFECYCLE.indexOf(row.status);
  if (idx < 0 || idx >= LIFECYCLE.length - 1) return null;

  const nextStatus = LIFECYCLE[idx + 1];
  const now = new Date().toISOString();
  db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, now, row.id);
  db.prepare(`
    INSERT INTO order_events (id, order_id, status, note, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(`OE_${crypto.randomUUID().slice(0, 10)}`, row.id, nextStatus, STATUS_NOTES[nextStatus], now);

  const updated = getOrderById(db, row.user_id, row.id);
  if (updated) {
    orderEvents.emit(`order:${updated.id}`, updated);
    orderEvents.emit(`user:${row.user_id}`, updated);
  }
  return updated;
}

export function startOrderSimulator(db: DatabaseSync, intervalMs = config.orderSimIntervalMs): NodeJS.Timeout {
  const timer = setInterval(() => {
    try {
      const cutoff = new Date(Date.now() - Math.max(4000, intervalMs - 1000)).toISOString();
      const active = db
        .prepare(
          `SELECT id FROM orders
           WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')
             AND updated_at <= ?
           LIMIT 25`,
        )
        .all(cutoff) as unknown as Array<{ id: string }>;
      for (const row of active) {
        advanceOrderStatus(db, row.id);
      }
    } catch (err) {
      console.error('Order simulator tick failed:', err);
    }
  }, intervalMs);
  timer.unref();
  return timer;
}
