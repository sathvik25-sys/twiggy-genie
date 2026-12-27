import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { type AuthedRequest, requireAuth } from '../security/auth.js';
import { searchRestaurants, getMenu } from '../services/catalog.js';
import { addToCart, clearCart, updateCartItemQuantity, viewCart } from '../services/cart.js';
import {
  advanceOrderStatus,
  cancelOrder,
  getOrderById,
  listUserOrders,
  orderEvents,
  placeOrder,
  previewOrder,
  requestOrderRefund,
  saveRefundProof,
} from '../services/orders.js';
import { sendOrderOtp, verifyOrderOtp } from '../services/otp.js';
import { buildSuggestions } from '../services/preferences.js';
import type { Order } from '../../shared/types.js';

export function createCommerceRouter(db: DatabaseSync): Router {
  const router = Router();
  const auth = requireAuth(db);

  // GET /api/restaurants
  router.get('/restaurants', auth, (req: AuthedRequest, res) => {
    const q = req.query;
    const result = searchRestaurants(db, req.user!, {
      query: typeof q.query === 'string' ? q.query : undefined,
      city: typeof q.city === 'string' ? q.city : undefined,
      cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
      veg_only: q.veg_only === 'true',
      jain_only: q.jain_only === 'true',
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_rating: q.min_rating ? Number(q.min_rating) : undefined,
      max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
      min_spice: q.min_spice !== undefined && q.min_spice !== '' ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice !== undefined && q.max_spice !== '' ? Number(q.max_spice) : undefined,
      open_only: q.open_only === 'true',
      limit: q.limit ? Number(q.limit) : 40,
    });
    res.json(result);
  });

  // GET /api/restaurants/:id/menu
  router.get('/restaurants/:id/menu', auth, (req: AuthedRequest, res) => {
    const q = req.query;
    const result = getMenu(db, req.user!, {
      restaurant_id: String(req.params.id),
      query: typeof q.query === 'string' ? q.query : undefined,
      veg_only: q.veg_only === 'true',
      jain_only: q.jain_only === 'true',
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_spice: q.min_spice !== undefined && q.min_spice !== '' ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice !== undefined && q.max_spice !== '' ? Number(q.max_spice) : undefined,
      safe_only: q.safe_only === 'true',
      max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
    });
    if (!result) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Restaurant not found.' });
      return;
    }
    res.json(result);
  });

  // GET /api/suggestions (G2 usual order + time-of-day picks)
  router.get('/suggestions', auth, (req: AuthedRequest, res) => {
    res.json(buildSuggestions(db, req.user!));
  });

  // GET /api/cart
  router.get('/cart', auth, (req: AuthedRequest, res) => {
    res.json({ cart: viewCart(db, req.user!) });
  });

  // POST /api/cart/items
  router.post('/cart/items', auth, (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        dish_id: z.string().min(1),
        quantity: z.number().int().min(1).max(50).optional(),
        notes: z.string().max(200).optional(),
        replace_cart_if_different_restaurant: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
      return;
    }
    const result = addToCart(db, req.user!, parsed.data);
    if (!result.ok) {
      res.status(422).json(result);
      return;
    }
    res.json(result);
  });

  // PATCH /api/cart/items/:dishId
  router.patch('/cart/items/:dishId', auth, (req: AuthedRequest, res) => {
    const parsed = z.object({ quantity: z.number().int().min(0).max(50) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
      return;
    }
    res.json({ ok: true, cart: updateCartItemQuantity(db, req.user!, String(req.params.dishId), parsed.data.quantity) });
  });

  // DELETE /api/cart
  router.delete('/cart', auth, (req: AuthedRequest, res) => {
    res.json({ ok: true, cart: clearCart(db, req.user!) });
  });

  // POST /api/orders/preview
  router.post('/orders/preview', auth, (req: AuthedRequest, res) => {
    const result = previewOrder(db, req.user!);
    if (!result.ok) {
      res.status(422).json(result);
      return;
    }
    res.json(result);
  });

  // POST /api/orders
  router.post('/orders', auth, (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        confirmation_id: z.string().optional(),
        confirm_high_value: z.boolean().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
      return;
    }
    const result = placeOrder(db, req.user!, parsed.data);
    if (!result.ok) {
      res.status(422).json(result);
      return;
    }
    res.status(201).json(result);
  });

  // GET /api/orders
  router.get('/orders', auth, (req: AuthedRequest, res) => {
    res.json({ orders: listUserOrders(db, req.user!.id, 25) });
  });

  // GET /api/orders/:id
  router.get('/orders/:id', auth, (req: AuthedRequest, res) => {
    const order = getOrderById(db, req.user!.id, String(req.params.id));
    if (!order) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Order not found.' });
      return;
    }
    res.json({ order });
  });

  // POST /api/orders/:id/cancel
  router.post('/orders/:id/cancel', auth, (req: AuthedRequest, res) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    const result = cancelOrder(db, req.user!, String(req.params.id), reason);
    if (!result.ok) {
      res.status(422).json(result);
      return;
    }
    res.json(result);
  });

  // POST /api/refund-proof: photo evidence for a refund claim
  router.post('/refund-proof', auth, (req: AuthedRequest, res) => {
    const photo = req.body?.photo;
    if (typeof photo !== 'string' || photo.length > 900_000 || !/^data:image\/(jpeg|png|webp);base64,/.test(photo)) {
      res.status(400).json({ error: 'Please attach a JPG, PNG or WEBP image.' });
      return;
    }
    const orderId = saveRefundProof(db, req.user!.id, photo, typeof req.body.order_id === 'string' ? req.body.order_id : undefined);
    if (!orderId) {
      res.status(422).json({ error: 'You have no delivered order to attach a photo to.' });
      return;
    }
    res.json({ ok: true, order_id: orderId });
  });

  // POST /api/orders/:id/refund
  router.post('/orders/:id/refund', auth, (req: AuthedRequest, res) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    const result = requestOrderRefund(db, req.user!, String(req.params.id), reason);
    if (!result.ok) {
      res.status(422).json(result);
      return;
    }
    res.json(result);
  });

  // POST /api/orders/otp/send — sends 6-digit OTP with "Twiggy · Genie" in title/subject
  router.post('/orders/otp/send', auth, async (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        confirmation_id: z.string().min(1),
        channel: z.enum(['email', 'sms']),
        destination: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
      return;
    }
    const out = await sendOrderOtp(db, req.user!, parsed.data);
    if (!out.ok) {
      res.status(422).json(out);
      return;
    }
    res.json(out.data);
  });

  // POST /api/orders/otp/verify
  router.post('/orders/otp/verify', auth, (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        confirmation_id: z.string().min(1),
        otp: z.string().min(4).max(10),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
      return;
    }
    const out = verifyOrderOtp(db, req.user!, parsed.data);
    if (!out.ok) {
      res.status(422).json(out);
      return;
    }
    res.json(out);
  });

  // POST /api/orders/:id/advance (manual fast-forward for demos & testing)
  router.post('/orders/:id/advance', auth, (req: AuthedRequest, res) => {
    const existing = getOrderById(db, req.user!.id, String(req.params.id));
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Order not found.' });
      return;
    }
    const updated = advanceOrderStatus(db, existing.id);
    res.json({ ok: true, order: updated ?? existing });
  });

  // GET /api/orders/:id/stream (SSE live order status tracking — G3)
  router.get('/orders/:id/stream', auth, (req: AuthedRequest, res) => {
    const orderId = String(req.params.id);
    const initial = getOrderById(db, req.user!.id, orderId);
    if (!initial) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Order not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    send('status', initial);

    const onUpdate = (updated: Order) => {
      send('status', updated);
      if (updated.status === 'DELIVERED' || updated.status === 'CANCELLED') {
        cleanup();
        res.end();
      }
    };

    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15000);

    const cleanup = () => {
      clearInterval(heartbeat);
      orderEvents.off(`order:${orderId}`, onUpdate);
    };

    orderEvents.on(`order:${orderId}`, onUpdate);
    req.on('close', cleanup);
  });

  return router;
}
