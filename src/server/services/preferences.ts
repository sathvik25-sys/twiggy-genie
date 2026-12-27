import type { DatabaseSync } from 'node:sqlite';
import type { SuggestionBundle, UserProfile } from '../../shared/types.js';
import { findSafeDishesInCity } from './catalog.js';
import { listUserOrders } from './orders.js';

function getTimeSlot(hour: number): { slot: string; label: string; greeting: string; maxSpice: number; cuisines: string[] } {
  if (hour >= 6 && hour < 11) {
    return {
      slot: 'breakfast',
      label: 'Morning tiffin',
      greeting: 'Good morning — light, quick starts nearby',
      maxSpice: 3,
      cuisines: ['South Indian', 'Healthy', 'Street Food'],
    };
  }
  if (hour >= 11 && hour < 16) {
    return {
      slot: 'lunch',
      label: 'Lunch picks',
      greeting: 'Lunchtime cravings — fast bowls & thalis',
      maxSpice: 5,
      cuisines: ['Biryani', 'South Indian', 'North Indian', 'Healthy'],
    };
  }
  if (hour >= 16 && hour < 19) {
    return {
      slot: 'snacks',
      label: 'Chai-time bites',
      greeting: 'Evening snack window — crisp chaat & sweets',
      maxSpice: 4,
      cuisines: ['Street Food', 'Desserts', 'South Indian'],
    };
  }
  if (hour >= 19 && hour < 23) {
    return {
      slot: 'dinner',
      label: 'Dinner favourites',
      greeting: 'Tonight’s safest high-rated picks',
      maxSpice: 5,
      cuisines: ['North Indian', 'Biryani', 'Chinese', 'Seafood'],
    };
  }
  return {
    slot: 'late_night',
    label: 'Late-night bites',
    greeting: 'Still hungry? Comfort food open nearby',
    maxSpice: 4,
    cuisines: ['Biryani', 'Chinese', 'Desserts', 'Street Food'],
  };
}

export function buildSuggestions(db: DatabaseSync, user: UserProfile): SuggestionBundle {
  const hour = new Date().getHours();
  const timeInfo = getTimeSlot(hour);

  // G2: Derive "your usual" from past delivered/placed orders
  const orders = listUserOrders(db, user.id, 15).filter((o) => o.status !== 'CANCELLED');
  let usualOrder: SuggestionBundle['usual_order'] = null;
  if (orders.length > 0) {
    const counts = new Map<string, { count: number; order: (typeof orders)[number] }>();
    for (const o of orders) {
      const prev = counts.get(o.restaurant_id);
      if (prev) {
        prev.count += 1;
      } else {
        counts.set(o.restaurant_id, { count: 1, order: o });
      }
    }
    const top = [...counts.values()].sort((a, b) => b.count - a.count)[0];
    if (top) {
      usualOrder = {
        restaurant_id: top.order.restaurant_id,
        restaurant_name: top.order.restaurant_name,
        order_count: top.count,
        items: top.order.items.map((i) => ({
          dish_id: i.dish_id,
          dish_name: i.dish_name,
          quantity: i.quantity,
          price: i.unit_price,
        })),
        total: top.order.total,
      };
    }
  }

  // Time-of-day safe picks
  const picks: SuggestionBundle['picks'] = [];
  const seen = new Set<string>();
  for (const cuisine of timeInfo.cuisines) {
    const matches = findSafeDishesInCity(db, user, {
      cuisine,
      max_price: Math.min(user.default_budget, 450),
      max_spice: timeInfo.maxSpice,
      limit: 2,
    });
    for (const m of matches) {
      if (seen.has(m.dish.id)) continue;
      seen.add(m.dish.id);
      picks.push({
        dish: m.dish,
        restaurant: m.restaurant,
        reason: `${timeInfo.label} • ${m.dish.eta_minutes}m`,
      });
      if (picks.length >= 4) break;
    }
    if (picks.length >= 4) break;
  }

  return {
    slot: timeInfo.slot,
    label: timeInfo.label,
    greeting: timeInfo.greeting,
    usual_order: usualOrder,
    picks,
  };
}
