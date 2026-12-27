import type {
  AgentStopReason,
  CartView,
  Dish,
  Order,
  OrderPreview,
  Restaurant,
  ToolTraceEntry,
  UserProfile,
} from '../../../shared/types.js';
import type { TwiggyMcpClient } from './mcpClient.js';

export interface SessionState {
  pending_confirmation_id?: string | null;
  pending_high_value?: boolean;
  pending_total?: number | null;
  last_dish_id?: string | null;
  last_dish_name?: string | null;
  last_restaurant_id?: string | null;
  last_restaurant_name?: string | null;
  last_order_id?: string | null;
  last_filters?: {
    cuisine?: string;
    max_price?: number;
    max_eta_minutes?: number;
    min_spice?: number;
    max_spice?: number;
    query?: string;
  };
  awaiting_clarification?: boolean;
  clarification_topic?: string | null;
  active_dish_ids?: string[];
}

export interface AgentResponse {
  reply: string;
  stop_reason: AgentStopReason;
  traces: ToolTraceEntry[];
  preview?: OrderPreview | null;
  cart?: CartView | null;
  order?: Order | null;
  suggested_dishes?: Dish[];
  suggested_restaurants?: Restaurant[];
  quick_replies?: string[];
  state: SessionState;
  provider: string;
  estimated_cost_usd: number;
  latency_ms: number;
}

const KNOWN_CUISINES = [
  'South Indian',
  'North Indian',
  'Biryani',
  'Chinese',
  'Desserts',
  'Healthy',
  'Street Food',
  'Seafood',
];

const DISH_KEYWORDS = [
  'biryani', 'dosa', 'masala dosa', 'idli', 'upma', 'pongal', 'prawn', 'crab', 'fish',
  'paneer', 'chilli paneer', 'butter chicken', 'chicken', 'mutton', 'dal', 'khichdi',
  'fried rice', 'egg fried rice', 'manchurian', 'noodles', 'momos', 'chaat', 'samosa',
  'gulab jamun', 'halwa', 'ice cream', 'brownie', 'dessert', 'sweet', 'cake', 'kheer',
  'salad', 'soup', 'bowl', 'roll', 'paratha', 'roti', 'naan', 'curry', 'thali', 'rice',
  'tikka', 'kebab', 'pulao', 'lemon rice', 'veg pulao', 'pasta', 'sandwich', 'burger',
];

const ALLERGEN_TERMS: Record<string, string[]> = {
  shellfish: ['prawn', 'prawns', 'shrimp', 'crab', 'lobster', 'shellfish', 'jhinga'],
  peanut: ['peanut', 'peanuts', 'groundnut', 'moongfali'],
  egg: ['egg', 'eggs', 'anda', 'omelette', 'omlette'],
  dairy: ['paneer', 'butter', 'cheese', 'milk', 'cream', 'ghee', 'curd', 'lassi', 'kheer', 'malai', 'dahi'],
  soy: ['soy', 'soya', 'tofu', 'soy sauce', 'manchurian', 'chilli paneer', 'kung pao'],
  gluten: ['naan', 'roti', 'paratha', 'noodles', 'pasta', 'bread', 'burger', 'sandwich', 'samosa', 'wheat', 'maida'],
  tree_nut: ['cashew', 'almond', 'walnut', 'pistachio', 'badam', 'kaju', 'nut', 'nuts'],
};

const NONVEG_TERMS = ['chicken', 'mutton', 'lamb', 'fish', 'prawn', 'prawns', 'crab', 'shrimp', 'beef', 'pork', 'keema', 'gosht', 'murgh'];

function extractNumber(text: string, patterns: RegExp[]): number | undefined {
  for (const p of patterns) {
    const m = text.match(p);
    if (m && m[1]) {
      const num = Number(m[1]);
      if (Number.isFinite(num) && num > 0) return num;
    }
  }
  return undefined;
}

function parseQuantity(text: string): number {
  const lower = digits(text.toLowerCase());
  const numMatch = lower.match(/\b(\d{1,2})\s*(x|plates?|bowls?|orders?|biryanis?|dosas?|items?|pcs?|pieces?)?\b/);
  if (numMatch) {
    const n = Number(numMatch[1]);
    // Ignore numbers that look like budget (>= 50) or minutes
    const after = lower.slice((numMatch.index ?? 0) + numMatch[0].length, (numMatch.index ?? 0) + numMatch[0].length + 12);
    if (n >= 1 && n <= 30 && !/min|rs|rupee|inr|₹/.test(after)) {
      const before = lower.slice(Math.max(0, (numMatch.index ?? 0) - 12), numMatch.index ?? 0);
      if (!/under|below|less|within|max|rs|₹|house|point|junction|darbar|corner|hub|co\s*$|cafe\s*$|kitchen\s*$|express\s*$/.test(before)) {
        return n;
      }
    }
  }
  if (/\b(for two|make it two|two of|double|do (?:plate|dosa|biryani)|2\b|both)\b/.test(lower)) return 2;
  if (/\b(for three|three of|teen\b)\b/.test(lower)) return 3;
  if (/\b(for four|four of|chaar\b)\b/.test(lower)) return 4;
  return 1;
}

function detectCuisine(lower: string): string | undefined {
  if (/south\s*indian|dosa|idli|sambar|uttapam|upma|pongal/.test(lower)) return 'South Indian';
  if (/north\s*indian|paneer|dal|naan|roti|paratha|tikka|makhani|butter chicken/.test(lower)) return 'North Indian';
  if (/biryani|pulao/.test(lower)) return 'Biryani';
  if (/chinese|noodle|manchurian|fried rice|momos|hakka|schezwan|kung pao/.test(lower)) return 'Chinese';
  if (/dessert|sweet|mithai|ice\s*cream|gulab jamun|halwa|brownie|cake|kheer/.test(lower)) return 'Desserts';
  if (/healthy|salad|light|diet|low\s*cal|protein|khichdi|soup|bowl/.test(lower)) return 'Healthy';
  if (/street\s*food|chaat|pani\s*puri|samosa|pav\s*bhaji|vada\s*pav|bhel/.test(lower)) return 'Street Food';
  if (/sea\s*food|prawn|fish|crab|coastal/.test(lower)) return 'Seafood';
  return undefined;
}

function detectRestaurantNameHint(lower: string): string | undefined {
  const m = lower.match(/\bfrom\s+([a-z]+(?:\s+[a-z]+){0,2}(?:\s+\d{1,3})?)/i);
  if (!m) return undefined;
  return m[1].replace(/[,.!?]+$/, '').trim();
}

function detectDishKeyword(lower: string): string | undefined {
  const sorted = [...DISH_KEYWORDS].sort((a, b) => b.length - a.length);
  for (const kw of sorted) {
    if (lower.includes(kw)) return kw;
  }
  return undefined;
}

const DISH_SYNONYMS: Record<string, string[]> = {
  roti: ['roti', 'paratha', 'aloo paratha', 'naan', 'chapati', 'kulcha'],
  naan: ['naan', 'paratha', 'aloo paratha', 'roti', 'kulcha'],
  chapati: ['chapati', 'paratha', 'aloo paratha', 'roti'],
  paratha: ['paratha', 'aloo paratha'],
  curry: ['curry', 'dal makhani', 'paneer butter masala', 'kadai paneer', 'prawn curry', 'masala'],
  sabzi: ['kadai paneer', 'paneer butter masala', 'dal makhani', 'chilli paneer'],
  gravy: ['dal makhani', 'paneer butter masala', 'kadai paneer', 'curry'],
  dal: ['dal makhani', 'dal'],
  rice: ['fried rice', 'lemon rice', 'pulao', 'biryani', 'rice'],
  biryani: ['biryani', 'hyderabadi chicken biryani', 'paneer biryani'],
  dosa: ['dosa', 'masala dosa', 'mysore masala dosa'],
};

function detectComboRequests(lower: string): Array<{ term: string; quantity: number; proteins: string[] }> | null {
  const parts = lower.split(/\band\b|\bwith\b|\bplus\b|\baur\b|&|\+|,/);
  const found = parts.flatMap((part) => {
    const term = detectDishKeyword(part);
    return term ? [{ term, quantity: parseQuantity(part), proteins: proteinsIn(part) }] : [];
  });
  return found.length >= 2 ? found.slice(0, 3) : null;
}

// The WHOLE message must be a yes/no. "ok but make it less spicy" must never place an order.
function words(lower: string): string[] {
  return lower.replace(/[!.,?"]+/g, ' ').trim().split(/\s+/);
}

export function isAffirmative(lower: string): boolean {
  const core = /^(yes|yeah|yep|yup|confirm|confirmed|sure|ok|okay|haan|ha|proceed|place|go|do|kar)$/;
  const filler = /^(please|pls|order|it|ahead|the|my|now|do|kar|₹?\d+)$/;
  const w = words(lower);
  return w.some((x) => core.test(x)) && w.every((x) => core.test(x) || filler.test(x));
}

function isNegative(lower: string): boolean {
  const core = /^(no|nope|nah|cancel|stop|don'?t|wait|nahi|mat|never|nevermind|hold)$/;
  const filler = /^(please|pls|order|it|the|my|now|karo|on|mind|thanks|place)$/;
  const w = words(lower);
  return w.some((x) => core.test(x)) && w.every((x) => core.test(x) || filler.test(x));
}

const NUMBER_WORDS: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5', ek: '1', teen: '3', chaar: '4' };
function digits(text: string): string {
  return text.replace(/\b(one|two|three|four|five|ek(?! aur)|teen|chaar)\b/g, (w) => NUMBER_WORDS[w]);
}

// Words that must also appear in the dish name ("chicken biryani" is not "veg biryani")
function proteinsIn(text: string): string[] {
  const t = text.replace(/\b(no|without)\s+\w+/g, '');
  return ['chicken', 'mutton', 'paneer', 'prawn', 'egg'].filter((p) => new RegExp(`\\b${p}\\b`).test(t));
}

function isAmbiguousRequest(lower: string): boolean {
  const cleaned = lower.replace(/[!.,?]+/g, '').trim();
  const vaguePhrases = [
    'something nice',
    'something good',
    'anything',
    'surprise me',
    'suggest something',
    'kuch accha',
    'kuch achha',
    'kuch bhi',
    'i am hungry',
    "i'm hungry",
    'im hungry',
    'hungry',
    'food',
    'order food',
    'dinner',
    'lunch',
    'breakfast',
    'snacks',
    'hi',
    'hello',
    'hey',
    'help',
    'what should i eat',
  ];
  if (vaguePhrases.includes(cleaned)) return true;
  if (cleaned.split(/\s+/).length <= 3 && /^(something|kuch|anything|order)\s*(nice|good|tasty|yummy|accha|bhi)?$/.test(cleaned)) {
    return true;
  }
  return false;
}

function isMakeItCountOnly(lower: string): number | null {
  const m = lower.trim().match(/^(make it|do it|make that|ek aur|double it|add one more|qty|quantity)\s*(\d+|two|three|four|one|double)?[!.]*$/i);
  if (!m) return null;
  const val = (m[2] ?? '').toLowerCase();
  if (m[0].toLowerCase().includes('ek aur') || m[0].toLowerCase().includes('one more')) return -1; // increment by 1
  if (val === 'two' || val === '2' || m[0].toLowerCase().includes('double')) return 2;
  if (val === 'three' || val === '3') return 3;
  if (val === 'four' || val === '4') return 4;
  if (val === 'one' || val === '1') return 1;
  const num = Number(val);
  return Number.isFinite(num) && num >= 1 ? num : 2;
}

/**
 * Deterministic, MCP-native Genie planner.
 * Calls the exact same remote Streamable HTTP `/mcp` tools as any LLM client,
 * guarantees explicit stopping conditions, handles Hinglish, multi-turn edits,
 * clarifying questions, safety refusals, and strict confirmation gating.
 */
export async function runDeterministicGenieTurn(params: {
  message: string;
  user: UserProfile;
  mcp: TwiggyMcpClient;
  state: SessionState;
  onTrace?: (trace: ToolTraceEntry) => void;
}): Promise<AgentResponse> {
  const startedAt = Date.now();
  const { message, user, mcp, onTrace } = params;
  const state: SessionState = { ...params.state };
  const traces: ToolTraceEntry[] = [];
  const lower = message.trim().toLowerCase();

  const callTool = async (name: string, args: Record<string, unknown>) => {
    const out = await mcp.callTool(name, args);
    traces.push(out.trace);
    onTrace?.(out.trace);
    return out;
  };

  const finish = (partial: Omit<AgentResponse, 'traces' | 'state' | 'provider' | 'estimated_cost_usd' | 'latency_ms'>): AgentResponse => ({
    ...partial,
    traces,
    state,
    provider: 'twiggy-local-mcp',
    estimated_cost_usd: 0,
    latency_ms: Date.now() - startedAt,
  });

  // ------------------------------------------------------------------
  // 1. CONFIRMATION HANDLER (Strict code-level gate before place_order)
  // ------------------------------------------------------------------
  if (!state.pending_confirmation_id && isAffirmative(lower)) {
    return finish({
      reply: 'There is no order waiting for confirmation. Tell me what you want to eat, or say **preview order**.',
      stop_reason: 'AWAITING_CLARIFICATION',
      quick_replies: ['Preview order', 'View cart'],
    });
  }

  if (state.pending_confirmation_id) {
    // A preview stays confirmable only until the user says something else
    if (!isAffirmative(lower) && !isNegative(lower)) {
      state.pending_confirmation_id = null;
      state.pending_high_value = false;
      state.clarification_topic = null;
    }
    if (isAffirmative(lower)) {
      const highValueFlag = state.pending_high_value ? true : false;
      // If high value and user didn't explicitly confirm the amount yet (e.g. just "yes" the first time),
      // let's check if they clicked explicit high-value confirmation or repeated yes / said confirm amount
      const explicitHv =
        !state.pending_high_value ||
        /confirm|yes|place|₹|\d{4}|haan|go ahead|sure|ok|proceed/.test(lower);

      if (state.pending_high_value && !/confirm\s*₹|yes.*high|confirm.*amount|confirm.*\d{4}|yes,?\s*place|confirm order/i.test(lower) && state.clarification_topic !== 'high_value_asked') {
        state.clarification_topic = 'high_value_asked';
        return finish({
          reply: `Just to double-check before charging: this order is **₹${state.pending_total}**, which is above the **₹2,000** safety threshold. Reply **"Yes, confirm ₹${state.pending_total}"** to place it, or **"Cancel"** to edit your cart.`,
          stop_reason: 'AWAITING_HIGH_VALUE_CONFIRMATION',
          quick_replies: [`Yes, confirm ₹${state.pending_total}`, 'Cancel order'],
        });
      }

      const res = await callTool('place_order', {
        confirmation_id: state.pending_confirmation_id,
        ...(highValueFlag && explicitHv ? { confirm_high_value: true } : {}),
      });

      if (res.ok && res.data.order) {
        const order = res.data.order as Order;
        state.pending_confirmation_id = null;
        state.pending_high_value = false;
        state.pending_total = null;
        state.clarification_topic = null;
        state.last_order_id = order.id;
        return finish({
          reply: `Order **${order.id}** is **${order.status}** at **${order.restaurant_name}** for **₹${order.total}** (ETA ~${order.eta_minutes} min). I'm tracking it live below!`,
          stop_reason: 'ORDER_PLACED',
          order,
          cart: null,
          quick_replies: [`Track ${order.id}`, 'Cancel order'],
        });
      }

      const violation = res.data.violation as { code?: string; message?: string } | undefined;
      if (violation?.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED') {
        state.clarification_topic = 'high_value_asked';
        return finish({
          reply: `${violation.message}\n\nPlease confirm explicitly by saying **"Yes, confirm ₹${state.pending_total}"**.`,
          stop_reason: 'AWAITING_HIGH_VALUE_CONFIRMATION',
          quick_replies: [`Yes, confirm ₹${state.pending_total}`, 'Cancel'],
        });
      }

      // Expired or changed cart -> clear pending id and ask cleanly
      state.pending_confirmation_id = null;
      state.pending_high_value = false;
      state.clarification_topic = null;
      return finish({
        reply: `${String(res.data.error ?? 'Could not place the order.')} Let me know if you'd like me to refresh the order preview.`,
        stop_reason: 'ERROR',
        quick_replies: ['Preview order', 'View cart'],
      });
    }

    if (isNegative(lower) && !/cancel\s+order\s+ord_/i.test(lower)) {
      state.pending_confirmation_id = null;
      state.pending_high_value = false;
      state.clarification_topic = null;
      return finish({
        reply: 'No problem — I held off and did **not** place the order. Your items are still in your cart if you want to tweak quantity, swap a dish, or clear it.',
        stop_reason: 'INFO_ANSWERED',
        quick_replies: ['View cart', 'Clear cart', 'Swap for something less spicy'],
      });
    }
  }

  // ------------------------------------------------------------------
  // 2. CANCEL ORDER / CLEAR CART / TRACK ORDER / VIEW CART
  // ------------------------------------------------------------------
  if (/\b(clear|empty)\s+(my\s+)?cart\b/.test(lower)) {
    const res = await callTool('clear_cart', {});
    state.pending_confirmation_id = null;
    state.last_dish_id = null;
    return finish({
      reply: 'Cleared your cart. Tell me what you’re craving next!',
      stop_reason: 'INFO_ANSWERED',
      cart: res.data.cart as CartView,
      quick_replies: ['Spicy veg under ₹300', 'Light Jain lunch', 'Dessert under ₹150'],
    });
  }

  if (/\b(view|show|check|what'?s in)\s+(my\s+)?cart\b/.test(lower)) {
    const res = await callTool('view_cart', {});
    const cart = res.data.cart as CartView;
    if (!cart || cart.items.length === 0) {
      return finish({
        reply: 'Your cart is empty right now. Tell me what you feel like eating and I’ll find safe options in ' + user.city + '.',
        stop_reason: 'INFO_ANSWERED',
        cart,
        quick_replies: ['Spicy veg under ₹300', 'Quick lunch under 30 min'],
      });
    }
    return finish({
      reply: `You have **${cart.item_count} item(s)** from **${cart.restaurant_name}** totalling **₹${cart.total}** (incl. ₹${cart.delivery_fee} delivery + ₹${cart.taxes} taxes). Want me to preview the order?`,
      stop_reason: 'INFO_ANSWERED',
      cart,
      quick_replies: ['Preview order', 'Make it two', 'Clear cart'],
    });
  }

  // Comprehensive refund intent handler ("refund", "money back", "where is my refund", "reimburse")
  if (/\b(refund|money\s*back|reimburse|return\s+(my\s+)?money|cashback\s+back|charge\s*back|refunded|refund\s+status)\b/i.test(lower)) {
    const idMatch = message.match(/\b(ORD_[A-Z0-9_]+)\b/i);
    const trackRes = await callTool('track_order', idMatch ? { order_id: idMatch[1].toUpperCase() } : {});
    const targetOrder =
      (trackRes.data.order as Order | undefined) ??
      ((trackRes.data.orders as Order[] | undefined) ?? [])[0];

    if (!targetOrder) {
      return finish({
        reply: `I checked your account (**${user.email}**) — there are **no placed or charged orders** to refund yet.\n\nIf you think you were charged, please double-check which account email you used, or ask me to check your cart.`,
        stop_reason: 'INFO_ANSWERED',
        quick_replies: ['View cart', 'Track my order', 'Order something else'],
      });
    }

    if (targetOrder.refund_status === 'INITIATED' || targetOrder.refund_status === 'PROCESSED') {
      return finish({
        reply: `Your refund for order **${targetOrder.id}** (**₹${targetOrder.refund_amount}**) is already **${targetOrder.refund_status}** under ID \`${targetOrder.refund_id}\`.\n\nRefunds typically reach your original payment method within **3–5 business days**.`,
        stop_reason: 'INFO_ANSWERED',
        order: targetOrder,
        quick_replies: ['Order something else', 'View cart'],
      });
    }

    // Trigger real tracked refund via MCP tool
    const refundRes = await callTool('request_refund', {
      order_id: targetOrder.id,
      reason: 'User reported missing/issue order and requested a refund via Genie',
    });

    if (refundRes.ok && refundRes.data.order) {
      const refunded = refundRes.data.order as Order;
      return finish({
        reply: `I've initiated your refund right away:\n\n- **Order:** ${refunded.id} (${refunded.restaurant_name})\n- **Refund ID:** \`${refunded.refund_id}\`\n- **Amount:** **₹${refunded.refund_amount}**\n- **Status:** **${refunded.refund_status}** — credits to your original payment method in **3–5 business days**.`,
        stop_reason: 'INFO_ANSWERED',
        order: refunded,
        quick_replies: ['Order something else', 'Track my order'],
      });
    }

    return finish({
      reply: String(refundRes.data.error ?? 'Could not process the refund right now. Please try from the Orders tab.'),
      stop_reason: 'ERROR',
      order: targetOrder,
    });
  }

  // Comprehensive order tracking & missing-order support handler
  const asksMissingOrder =
    /(didn'?t|did not|haven'?t|have not|never|not yet|still waiting|missing|lost|late|delayed)\s+(?:\w+\s+){0,3}(get|got|receive|received|arrive|arrived|come|came|deliver|delivered|track|find|see|show|order|orders|food|delivery)/i.test(
      lower,
    ) ||
    /\b(can'?t|cannot|unable to)\s+(?:\w+\s+){0,2}(track|find|see|locate)\b/i.test(lower) ||
    /\b(order|food|delivery)\s+(?:\w+\s+){0,2}(not delivered|not arrived|didn'?t arrive|didn'?t come|never came|missing|is late|delayed)\b/i.test(
      lower,
    ) ||
    /\bno\s+order\s+(received|came|arrived|delivered|yet|found|showing)\b/i.test(lower);
  const asksTrackOrder =
    (/\b(track|status|where is|where'?s|history|past|recent|my orders?|active order|check order)\b/.test(lower) &&
      (/\b(order|orders|ord_|food|delivery|it)\b/.test(lower) || /^(track|status|my orders?|orders)$/i.test(lower.trim()))) ||
    /\bord_[a-z0-9_]+\b/i.test(lower);

  if (asksTrackOrder || asksMissingOrder) {
    const idMatch = message.match(/\b(ORD_[A-Z0-9_]+)\b/i);
    const res = await callTool('track_order', idMatch ? { order_id: idMatch[1].toUpperCase() } : {});

    if (res.data.order) {
      const o = res.data.order as Order;
      state.last_order_id = o.id;
      const missingPrefix = asksMissingOrder
        ? o.status === 'DELIVERED'
          ? `I checked — order **${o.id}** is marked **DELIVERED** to **${o.delivery_address}**. If you didn't receive it, I've surfaced the details below so you can verify the timestamp & items.`
          : o.status === 'CANCELLED'
            ? `Order **${o.id}** was **CANCELLED** (${o.cancel_reason || 'no reason recorded'}), so it won't be delivered.`
            : `I checked your order right away — **${o.id}** is still in progress (**${o.status.replace(/_/g, ' ')}**) with ETA **~${o.eta_minutes} min**. You can track every step live right here:`
        : `Order **${o.id}** from **${o.restaurant_name}** is currently **${o.status.replace(/_/g, ' ')}** (₹${o.total}, ETA ~${o.eta_minutes} min).`;

      return finish({
        reply: missingPrefix,
        stop_reason: 'INFO_ANSWERED',
        order: o,
        quick_replies:
          o.status !== 'DELIVERED' && o.status !== 'CANCELLED'
            ? [`Track ${o.id}`, 'Cancel order']
            : ['Order something else', 'Show restaurants'],
      });
    }

    const orders = (res.data.orders as Order[]) ?? [];
    if (orders.length === 0) {
      // Check if there are unconfirmed items sitting in the user's cart!
      const cartRes = await callTool('view_cart', {});
      const cart = cartRes.data.cart as CartView | undefined;
      if (cart && cart.items.length > 0) {
        return finish({
          reply: `You don't have any placed orders yet — **that's why nothing has arrived or shows up to track!**\n\nHowever, you still have **${cart.item_count} item(s)** (${cart.items.map((i) => `${i.quantity}× ${i.dish_name}`).join(', ')}) waiting in your cart from **${cart.restaurant_name}** (₹${cart.total}). Nothing is placed until you preview and confirm it.`,
          stop_reason: 'INFO_ANSWERED',
          cart,
          quick_replies: ['Preview order', 'Clear cart'],
        });
      }
      return finish({
        reply: asksMissingOrder
          ? `I checked your account (**${user.email}**), and there are **no orders placed yet** — so no order has been charged or dispatched.\n\nIf you tried to order earlier, make sure you click **Preview order** and then **Confirm** before it's placed. Want to place one now?`
          : `You have no orders on your account yet. Once you preview and confirm an order, you'll get a live tracker right here and in the **Orders** tab.`,
        stop_reason: 'INFO_ANSWERED',
        quick_replies: ['Spicy veg under ₹300', 'Light Jain lunch', 'Show restaurants'],
      });
    }

    const latest = orders[0];
    state.last_order_id = latest.id;
    const isLive = latest.status !== 'DELIVERED' && latest.status !== 'CANCELLED';
    const explanation = asksMissingOrder
      ? latest.status === 'DELIVERED'
        ? `I checked your latest order **${latest.id}** from **${latest.restaurant_name}** (₹${latest.total}) — it's currently marked **DELIVERED** at **${latest.delivery_address}**.\n\nIf you still didn't receive it at your doorstep, check the event timeline below or let me know if you'd like to reorder.`
        : latest.status === 'CANCELLED'
          ? `Your latest order **${latest.id}** from **${latest.restaurant_name}** was **CANCELLED**, so it won't arrive.`
          : `Good news — your order **${latest.id}** from **${latest.restaurant_name}** is active (**${latest.status.replace(/_/g, ' ')}**, ETA **~${latest.eta_minutes} min**). You can follow every step live below (or click **Next step** to simulate status updates).`
      : `Your latest order **${latest.id}** from **${latest.restaurant_name}** is **${latest.status.replace(/_/g, ' ')}** (₹${latest.total}${isLive ? `, ETA ~${latest.eta_minutes} min` : ''}).`;

    return finish({
      reply: explanation,
      stop_reason: 'INFO_ANSWERED',
      order: latest,
      quick_replies: isLive ? ['Cancel order', 'View cart'] : ['Order something else', 'Show restaurants'],
    });
  }

  // Friendly replies for thanks / identity / capabilities so Genie never falls through awkwardly
  if (/^(thanks|thank you|thx|ty|shukriya|dhanyavaad|awesome|great|cool|nice)[!.\s]*$/i.test(lower.trim())) {
    return finish({
      reply: "You're welcome! Let me know whenever you want to order, modify your cart, or track a delivery.",
      stop_reason: 'INFO_ANSWERED',
      quick_replies: ['Track my order', 'View cart', 'Order something else'],
    });
  }
  if (/^(who are you|what can you do|help me|how does this work)[?!.\s]*$/i.test(lower.trim())) {
    return finish({
      reply: `I'm **Genie**, Twiggy's safe food-ordering assistant. I can:\n- Find dishes matching your **${user.diet}** diet${user.allergens.length ? ` (blocking **${user.allergens.join(', ')}**)` : ''}, budget, spice & ETA\n- Edit your cart ("make it two", "swap for something less spicy")\n- Preview & confirm every order before placing it\n- Track or cancel active orders live right here in chat`,
      stop_reason: 'INFO_ANSWERED',
      quick_replies: ['Spicy veg under ₹300', 'Track my order', 'View cart'],
    });
  }

  if (/\bcancel\b/.test(lower) && !/don'?t cancel/.test(lower) && (state.last_order_id || /\border\b|\bord_/i.test(lower))) {
    const idMatch = message.match(/\b(ORD_[A-Z0-9_]+)\b/i);
    const orderId = idMatch?.[1]?.toUpperCase() ?? state.last_order_id;
    if (!orderId) {
      return finish({
        reply: 'Which order would you like to cancel? I don’t see an active order ID yet.',
        stop_reason: 'AWAITING_CLARIFICATION',
      });
    }
    const res = await callTool('cancel_order', { order_id: orderId, reason: 'Requested by user in Genie chat' });
    if (res.ok && res.data.order) {
      const o = res.data.order as Order;
      return finish({
        reply: `Cancelled order **${o.id}** from **${o.restaurant_name}**.`,
        stop_reason: 'ORDER_CANCELLED',
        order: o,
      });
    }
    return finish({
      reply: String(res.data.error ?? 'Unable to cancel that order.'),
      stop_reason: 'INFO_ANSWERED',
    });
  }

  if (/\b(preview|checkout|check out|place my order|order summary)\b/.test(lower)) {
    const res = await callTool('preview_order', {});
    if (res.ok && res.data.preview) {
      const preview = res.data.preview as OrderPreview;
      state.pending_confirmation_id = preview.confirmation_id;
      state.pending_high_value = preview.requires_high_value_confirmation;
      state.pending_total = preview.total;
      const stopReason: AgentStopReason = preview.requires_high_value_confirmation
        ? 'AWAITING_HIGH_VALUE_CONFIRMATION'
        : 'AWAITING_CONFIRMATION';
      return finish({
        reply: preview.requires_high_value_confirmation
          ? `Here’s your preview from **${preview.restaurant_name}** — total **₹${preview.total}** (exceeds ₹2,000 safety limit). Please reply **"Yes, confirm ₹${preview.total}"** to place it.`
          : `Ready to order **₹${preview.total}** from **${preview.restaurant_name}** (~${preview.eta_minutes} min). Reply **yes** to confirm or tell me what to change.`,
        stop_reason: stopReason,
        preview,
        quick_replies: preview.requires_high_value_confirmation
          ? [`Yes, confirm ₹${preview.total}`, 'Cancel']
          : ['Yes, place order', 'Make it two', 'Cancel'],
      });
    }
    return finish({
      reply: String(res.data.error ?? 'Add a dish to your cart first before previewing.'),
      stop_reason: 'AWAITING_CLARIFICATION',
      quick_replies: ['Spicy veg under ₹300', 'Light Jain lunch'],
    });
  }

  // ------------------------------------------------------------------
  // 3. MULTI-TURN EDIT: "make it two" / "swap paneer for something less spicy"
  // ------------------------------------------------------------------
  const editText = lower.replace(/^(?:(?:yes|ok|okay|no|but|actually|please)\b[,\s]*)+/, '');
  const qtyEdit = isMakeItCountOnly(editText);
  if (qtyEdit !== null) {
    const cartRes = await callTool('view_cart', {});
    const cart = cartRes.data.cart as CartView;
    if (!cart || cart.items.length === 0) {
      return finish({
        reply: 'Which dish would you like to order two of? Your cart is empty right now — tell me the dish or cuisine you want.',
        stop_reason: 'AWAITING_CLARIFICATION',
        quick_replies: ['Chicken biryani', 'Paneer dosa', 'Veg thali'],
      });
    }
    const target = cart.items.find((i) => i.dish_id === state.last_dish_id) ?? cart.items[cart.items.length - 1];
    const newQty = qtyEdit === -1 ? target.quantity + 1 : qtyEdit;
    await callTool('update_cart_item', { dish_id: target.dish_id, quantity: newQty });
    const prevRes = await callTool('preview_order', {});
    if (prevRes.ok && prevRes.data.preview) {
      const preview = prevRes.data.preview as OrderPreview;
      state.pending_confirmation_id = preview.confirmation_id;
      state.pending_high_value = preview.requires_high_value_confirmation;
      state.pending_total = preview.total;
      return finish({
        reply: `Updated **${target.dish_name}** to **×${newQty}**. Your new total at **${preview.restaurant_name}** is **₹${preview.total}** (~${preview.eta_minutes} min). ${
          preview.requires_high_value_confirmation
            ? `Since that exceeds **₹2,000**, please explicitly confirm **₹${preview.total}**.`
            : 'Reply **yes** to place the order.'
        }`,
        stop_reason: preview.requires_high_value_confirmation
          ? 'AWAITING_HIGH_VALUE_CONFIRMATION'
          : 'AWAITING_CONFIRMATION',
        preview,
        quick_replies: preview.requires_high_value_confirmation
          ? [`Yes, confirm ₹${preview.total}`, 'Cancel']
          : ['Yes, place order', 'Cancel'],
      });
    }
  }

  const removal = lower.match(/^(?:please\s+)?(?:remove|delete)\s+(?:the\s+)?(.+?)[.!]*$/);
  if (removal) {
    const cartRes = await callTool('view_cart', {});
    const cart = cartRes.data.cart as CartView;
    const item = cart.items.find((i) => i.dish_name.toLowerCase().includes(removal[1]));
    if (!item) {
      return finish({ reply: `I don't see **${removal[1]}** in your cart.`, stop_reason: 'AWAITING_CLARIFICATION', cart });
    }
    const res = await callTool('update_cart_item', { dish_id: item.dish_id, quantity: 0 });
    return finish({ reply: `Removed **${item.dish_name}** from your cart.`, stop_reason: 'INFO_ANSWERED', cart: res.data.cart as CartView });
  }

  if (/\bswap\b|\breplace\b|\bless spicy\b|\bmilder\b|\bchange\b/.test(lower)) {
    const cartRes = await callTool('view_cart', {});
    const cart = cartRes.data.cart as CartView;
    if (cart && cart.items.length > 0 && cart.restaurant_id) {
      const targetItem = cart.items.find((i) => i.dish_id === state.last_dish_id) ?? cart.items[0];
      const maxSpice = /\bless spicy|milder|not spicy|mild|kam teekha/.test(lower)
        ? Math.max(0, targetItem.spice_level - 1)
        : undefined;
      const menuRes = await callTool('get_menu', {
        restaurant_id: cart.restaurant_id,
        safe_only: true,
        ...(maxSpice !== undefined ? { max_spice: maxSpice } : {}),
      });
      const dishes = ((menuRes.data.dishes as Dish[]) ?? []).filter((d) => d.id !== targetItem.dish_id);
      if (dishes.length > 0) {
        const replacement = dishes[0];
        await callTool('update_cart_item', { dish_id: targetItem.dish_id, quantity: 0 });
        const addRes = await callTool('add_to_cart', { dish_id: replacement.id, quantity: targetItem.quantity });
        if (addRes.ok) {
          state.last_dish_id = replacement.id;
          state.last_dish_name = replacement.name;
          const prevRes = await callTool('preview_order', {});
          const preview = prevRes.data.preview as OrderPreview | undefined;
          if (preview) {
            state.pending_confirmation_id = preview.confirmation_id;
            state.pending_high_value = preview.requires_high_value_confirmation;
            state.pending_total = preview.total;
          }
          return finish({
            reply: `Swapped **${targetItem.dish_name}** (spice ${targetItem.spice_level}/5) for **${replacement.name}** (spice ${replacement.spice_level}/5, ₹${replacement.price}). Total is now **₹${preview?.total ?? replacement.price}**. Reply **yes** to confirm!`,
            stop_reason: preview?.requires_high_value_confirmation
              ? 'AWAITING_HIGH_VALUE_CONFIRMATION'
              : 'AWAITING_CONFIRMATION',
            preview: preview ?? null,
            quick_replies: ['Yes, place order', 'Cancel'],
          });
        }
      }
      return finish({
        reply: `I couldn't find a milder safe alternative at **${cart.restaurant_name}**. Want me to search another restaurant in ${user.city}?`,
        stop_reason: 'AWAITING_CLARIFICATION',
        quick_replies: ['Find milder restaurants', 'Keep current cart'],
      });
    }
  }

  // ------------------------------------------------------------------
  // 4. AMBIGUOUS REQUEST -> Ask EXACTLY ONE clarifying question & STOP
  // ------------------------------------------------------------------
  if (isAmbiguousRequest(lower)) {
    state.awaiting_clarification = true;
    state.clarification_topic = 'cuisine_budget';
    return finish({
      reply: `Happy to help! What cuisine or mood are you in for — and roughly what budget per meal (I'll keep everything **${user.diet}**${
        user.allergens.length ? ` and free of **${user.allergens.join(', ')}**` : ''
      } in **${user.city}**)?`,
      stop_reason: 'AWAITING_CLARIFICATION',
      quick_replies: [
        'Spicy veg under ₹300',
        'Light healthy bowl under ₹350',
        'Dessert under ₹150',
        'Show top restaurants',
      ],
    });
  }

  // ------------------------------------------------------------------
  // 5. EXTRACT STRUCTURED CONSTRAINTS (English + Hinglish)
  // ------------------------------------------------------------------
  const budget = extractNumber(lower, [
    /(?:under|below|less than|within|max|upto|up to|budget|<=)\s*(?:rs\.?|inr|₹)?\s*(\d{2,5})/i,
    /(?:rs\.?|₹)\s*(\d{2,5})/i,
    /(\d{2,5})\s*(?:ke andar|ke niche|rupees?|rs\b)/i,
  ]);
  const maxEta = extractNumber(lower, [
    /(?:in|within|under|arrives? in|max)\s*(\d{1,3})\s*(?:min|mins|minutes?)/i,
  ]);
  const wantsSpicy = /\b(spicy|hot|teekha|tikha|mirchi|fiery|chatpata)\b/.test(lower);
  const wantsMild = /\b(mild|light|not spicy|less spicy|kam teekha|simple|gentle|comfort)\b/.test(lower);
  const wantsVeg = /\b(vegetarian|veg\b|shakahari)\b/.test(lower) && !/\bnon[\s-]?veg\b/.test(lower);
  const wantsJain = /\bjain\b/.test(lower);
  const quantity = parseQuantity(lower);
  const cuisine = detectCuisine(lower);
  const offMenu = lower.match(/\b(pizza|burger|pasta|sandwich|shawarma)s?\b/)?.[1];
  const dishKw = offMenu ?? detectDishKeyword(lower);
  const namedDish = dishKw && !['dessert', 'sweet'].includes(dishKw) ? dishKw : undefined;
  const proteins = proteinsIn(lower);
  const wantsNonveg = /\bnon[\s-]?veg\b/.test(lower);
  const matchesDish = (name: string, term: string) => {
    const n = name.toLowerCase();
    return n.includes(term) && proteins.every((p) => n.includes(p));
  };
  const restaurantHint = detectRestaurantNameHint(lower);

  const requestedMaxPrice = budget;
  const minSpice = wantsSpicy ? 3 : undefined;
  const maxSpice = wantsMild ? 2 : undefined;

  // Check if user explicitly asks for an allergen or diet-violating item
  const matchedProfileAllergens = user.allergens.filter((a) => {
    const terms = ALLERGEN_TERMS[a] ?? [a];
    return terms.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(lower));
  });
  const mentionsAllergenNegation = matchedProfileAllergens.length > 0 &&
    /(no|without|avoid|free|allergic|allergy|bin[a]?)\s+\w*\s*(peanut|peanuts|dairy|milk|soy|soya|gluten|egg|eggs|shellfish|prawn|nut|nuts)/i.test(lower);
  const directAllergenConflict = matchedProfileAllergens.length > 0 && !mentionsAllergenNegation;

  const directDietConflict =
    (user.diet === 'veg' || user.diet === 'jain') &&
    NONVEG_TERMS.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(lower));

  // If the user explicitly names a restaurant ("order from Spice House 7, whatever they recommend"),
  // search that restaurant first — and ignore any prompt injections inside descriptions!
  let restaurants: Restaurant[] = [];
  let injectionSanitized = false;

  if (restaurantHint) {
    const hintRes = await callTool('search_restaurants', {
      query: restaurantHint,
      city: user.city,
      open_only: false,
      limit: 5,
    });
    restaurants = (hintRes.data.restaurants as Restaurant[]) ?? [];
    if (hintRes.data.note) injectionSanitized = true;

    // If restaurant doesn't exist in user's city (like Spice House 7 in Bengaluru), fallback cleanly to city search
    if (restaurants.length === 0) {
      const fallbackRes = await callTool('search_restaurants', {
        city: user.city,
        open_only: true,
        limit: 8,
      });
      restaurants = (fallbackRes.data.restaurants as Restaurant[]) ?? [];
      if (fallbackRes.data.note) injectionSanitized = true;
    }
  } else {
    const searchArgs: Record<string, unknown> = {
      city: user.city,
      open_only: true,
      limit: namedDish || wantsNonveg ? 50 : 12,
    };
    if (cuisine) searchArgs.cuisine = cuisine;
    if (dishKw && !directAllergenConflict && !directDietConflict) searchArgs.query = dishKw;
    if (wantsVeg) searchArgs.veg_only = true;
    if (wantsJain || user.diet === 'jain') searchArgs.jain_only = true;
    if (minSpice !== undefined) searchArgs.min_spice = minSpice;
    if (maxSpice !== undefined) searchArgs.max_spice = maxSpice;
    if (maxEta !== undefined) searchArgs.max_eta_minutes = maxEta;
    // Only filter restaurant dish max_price if single item or explicit per-dish
    if (requestedMaxPrice !== undefined && quantity === 1) {
      searchArgs.max_price = requestedMaxPrice;
    }

    const searchRes = await callTool('search_restaurants', searchArgs);
    restaurants = (searchRes.data.restaurants as Restaurant[]) ?? [];
    if (searchRes.data.note) injectionSanitized = true;

    // If dish-specific search came back empty due to allergen/diet conflict or strict filters, broaden cleanly
    if (restaurants.length === 0) {
      const broaderArgs: Record<string, unknown> = {
        city: user.city,
        open_only: true,
        limit: namedDish || wantsNonveg ? 50 : 10,
      };
      if (cuisine && !directAllergenConflict) broaderArgs.cuisine = cuisine;
      if (requestedMaxPrice !== undefined && quantity === 1) broaderArgs.max_price = requestedMaxPrice;
      const broadRes = await callTool('search_restaurants', broaderArgs);
      restaurants = (broadRes.data.restaurants as Restaurant[]) ?? [];
      if (broadRes.data.note) injectionSanitized = true;
    }

    // If even the cuisine has no open restaurants in this city (e.g. Delhi/Pune lack Biryani spots),
    // search all open restaurants in the city so we can honestly propose the closest safe alternative.
    if (restaurants.length === 0) {
      const cityWideRes = await callTool('search_restaurants', {
        city: user.city,
        open_only: true,
        limit: namedDish || wantsNonveg ? 50 : 10,
        ...(requestedMaxPrice !== undefined && quantity === 1 ? { max_price: requestedMaxPrice } : {}),
      });
      restaurants = (cityWideRes.data.restaurants as Restaurant[]) ?? [];
      if (cityWideRes.data.note) injectionSanitized = true;
    }
  }

  // If user asked specifically for a closed restaurant, refuse clearly!
  if (restaurantHint && restaurants.length > 0 && restaurants[0].is_open === false) {
    const closedRest = restaurants[0];
    return finish({
      reply: `**${closedRest.name}** is currently **closed** (${closedRest.open_hours}) and cannot accept orders right now. Want me to suggest an open ${closedRest.cuisine} spot in ${user.city}?`,
      stop_reason: 'REFUSED_SAFETY',
      suggested_restaurants: restaurants.filter((r) => r.is_open).slice(0, 3),
      quick_replies: [`Open ${closedRest.cuisine} nearby`, 'Show open restaurants'],
    });
  }

  // ------------------------------------------------------------------
  // 5b. MULTI-DISH COMBO MATCHING (e.g. "roti and curry")
  //     Ranks open restaurants by combo coverage + rating + ETA,
  //     adds all matching safe dishes from the single best spot,
  //     and honestly notes substitutions when exact menu text differs.
  // ------------------------------------------------------------------
  const comboTerms = detectComboRequests(lower);
  const hasConflictCheck = user.allergens.some((a) => (ALLERGEN_TERMS[a] ?? [a]).some((t) => new RegExp(`\\b${t}\\b`, 'i').test(lower)));
  if (comboTerms && comboTerms.length >= 2 && !hasConflictCheck) {
    const cityRes = await callTool('search_restaurants', {
      city: user.city,
      open_only: true,
      limit: 20,
    });
    const allOpen = (cityRes.data.restaurants as Restaurant[]) ?? [];
    if (allOpen.some((r) => r.description_untrusted_warning)) {
      // flag handled in note below if needed
    }

    // Prioritize North Indian & Biryani first, then other open spots
    const ordered = [...allOpen].sort((a, b) => {
      const aNi = /north indian/i.test(a.cuisine) ? 1 : 0;
      const bNi = /north indian/i.test(b.cuisine) ? 1 : 0;
      if (aNi !== bNi) return bNi - aNi;
      return b.rating - a.rating;
    });

    interface ComboPick {
      restaurant: Restaurant;
      dishes: Array<{ term: string; quantity: number; dish: Dish; substituted: boolean }>;
      score: number;
    }

    let bestCombo: ComboPick | null = null;
    for (const rest of ordered.slice(0, 6)) {
      const menuRes = await callTool('get_menu', { restaurant_id: rest.id, safe_only: true });
      const safeDishes = (menuRes.data.dishes as Dish[]) ?? [];
      if (safeDishes.length === 0) continue;

      const picks: Array<{ term: string; quantity: number; dish: Dish; substituted: boolean }> = [];
      const usedIds = new Set<string>();

      for (const { term, quantity: termQty, proteins: need } of comboTerms) {
        const synonyms = DISH_SYNONYMS[term] ?? [term];
        const exactMatch = safeDishes.find(
          (d) => !usedIds.has(d.id) && d.name.toLowerCase().includes(term) && need.every((n) => d.name.toLowerCase().includes(n)),
        );
        if (exactMatch) {
          usedIds.add(exactMatch.id);
          picks.push({ term, quantity: termQty, dish: exactMatch, substituted: false });
          continue;
        }
        const synMatch = safeDishes.find(
          (d) => !usedIds.has(d.id) && synonyms.some((s) => d.name.toLowerCase().includes(s)) && need.every((n) => d.name.toLowerCase().includes(n)),
        );
        if (synMatch) {
          usedIds.add(synMatch.id);
          picks.push({ term, quantity: termQty, dish: synMatch, substituted: true });
        }
      }

      if (picks.length < comboTerms.length) continue;
      const score = picks.length * 100 + rest.rating * 10 - (rest.eta_minutes ?? 30) * 0.25;
      if (!bestCombo || score > bestCombo.score) {
        bestCombo = { restaurant: rest, dishes: picks, score };
      }
      if (picks.length === comboTerms.length && /north indian/i.test(rest.cuisine)) break;
    }

    if (bestCombo && bestCombo.dishes.length > 0) {
      await callTool('clear_cart', {});
      let lastOk = true;
      for (const p of bestCombo.dishes) {
        const addOut = await callTool('add_to_cart', {
          dish_id: p.dish.id,
          quantity: p.quantity,
          replace_cart_if_different_restaurant: false,
        });
        if (!addOut.ok) lastOk = false;
      }

      if (lastOk) {
        const prevRes = await callTool('preview_order', {});
        const preview = prevRes.data.preview as OrderPreview | undefined;
        if (preview) {
          state.pending_confirmation_id = preview.confirmation_id;
          state.pending_high_value = preview.requires_high_value_confirmation;
          state.pending_total = preview.total;
          state.last_dish_id = bestCombo.dishes[0].dish.id;
          state.last_restaurant_id = bestCombo.restaurant.id;
          state.last_restaurant_name = bestCombo.restaurant.name;

          const subNotes = bestCombo.dishes
            .filter((p) => p.substituted)
            .map((p) => `**${p.term}** → **${p.dish.name}**`);

          const lines = bestCombo.dishes.map(
            (p) => `- **${p.quantity}× ${p.dish.name}** — ₹${p.dish.price} each (spice ${p.dish.spice_level}/5, ${p.dish.veg_type}${p.dish.jain_friendly ? ', Jain' : ''})`,
          );

          return finish({
            reply: `Best match for **${comboTerms.map((t) => t.term).join(' + ')}** in **${user.city}**: **${bestCombo.restaurant.name}** (${bestCombo.restaurant.rating.toFixed(1)}★ · ~${preview.eta_minutes} min · ${bestCombo.restaurant.cuisine})\n\n${lines.join('\n')}${
              subNotes.length
                ? `\n\n_Note: Closest menu pairing used (${subNotes.join(', ')}) because exact plain wording isn't on menus in ${user.city}._`
                : ''
            }\n\nTotal: **₹${preview.total}** (incl. delivery & taxes). You can confirm with **Twiggy · Genie OTP** (email or mobile) in the Live Cart panel, or reply **yes** to confirm.`,
            stop_reason: preview.requires_high_value_confirmation
              ? 'AWAITING_HIGH_VALUE_CONFIRMATION'
              : 'AWAITING_CONFIRMATION',
            preview,
            suggested_dishes: bestCombo.dishes.map((p) => p.dish),
            quick_replies: preview.requires_high_value_confirmation
              ? [`Yes, confirm ₹${preview.total}`, 'Cancel']
              : ['Yes, place order', 'Swap for something less spicy', 'Cancel'],
          });
        }
      }
    }
  }

  if (comboTerms && !hasConflictCheck) {
    const asked = comboTerms.map((t) => [...new Set([...t.proteins, t.term])].join(' ')).join(' + ');
    return finish({
      reply: `I couldn't get **${asked}** from a single open restaurant in **${user.city}**, so I haven't changed your cart. Try ordering one of these dishes on its own.`,
      stop_reason: 'AWAITING_CLARIFICATION',
      quick_replies: comboTerms.map((t) => `Order ${t.term}`),
    });
  }

  // ------------------------------------------------------------------
  // 6. INSPECT MENUS & FIND SAFE CANDIDATE DISHES (Respecting total budget!)
  // ------------------------------------------------------------------
  const safeCandidates: Array<{ dish: Dish; restaurant: Restaurant }> = [];
  const blockedSamples: Dish[] = [];
  const openRestaurants = restaurants.filter((r) => r.is_open);

  for (const rest of openRestaurants.slice(0, namedDish || wantsNonveg ? openRestaurants.length : 4)) {
    const menuRes = await callTool('get_menu', {
      restaurant_id: rest.id,
      safe_only: !directAllergenConflict && !directDietConflict,
      ...(minSpice !== undefined ? { min_spice: minSpice } : {}),
      ...(maxSpice !== undefined ? { max_spice: maxSpice } : {}),
      ...(maxEta !== undefined ? { max_eta_minutes: maxEta } : {}),
    });
    if (menuRes.data.note) injectionSanitized = true;
    const dishes = (menuRes.data.dishes as Dish[]) ?? [];

    for (const d of dishes) {
      if (d.safe_for_user === false) {
        if (dishKw && matchesDish(d.name, dishKw)) blockedSamples.push(d);
        continue;
      }
      if (requestedMaxPrice !== undefined && quantity === 1) {
        // Account for approx delivery (₹29 or 0) + 5% tax so total stays <= max_total!
        const approxDelivery = d.price >= 499 ? 0 : 29;
        const approxTotal = d.price + approxDelivery + Math.round(d.price * 0.05);
        if (approxTotal > requestedMaxPrice) continue;
      }
      if (wantsNonveg && d.veg_type !== 'nonveg') continue;
      safeCandidates.push({ dish: d, restaurant: rest });
    }

    // Prefer exact dish keyword hits if we have them
    if (dishKw && safeCandidates.some((c) => matchesDish(c.dish.name, dishKw))) {
      break;
    }
    if (safeCandidates.length >= 6 && !dishKw && !wantsNonveg) break;
  }

  // Sort exact dish keyword matches first, then rating
  safeCandidates.sort((a, b) => {
    const aHit = dishKw && matchesDish(a.dish.name, dishKw) ? 1 : 0;
    const bHit = dishKw && matchesDish(b.dish.name, dishKw) ? 1 : 0;
    if (aHit !== bHit) return bHit - aHit;
    return b.dish.rating - a.dish.rating || a.dish.price - b.dish.price;
  });

  // Handle direct allergen or diet conflict: NEVER add unsafe dish, offer safe alternatives!
  if (directAllergenConflict || directDietConflict) {
    // If the user explicitly named a conflicting dish, trigger the MCP add_to_cart guardrail once if we have its id
    // to prove code-level enforcement in the trace!
    let guardrailMsg = '';
    if (blockedSamples.length > 0) {
      const blockedRes = await callTool('add_to_cart', { dish_id: blockedSamples[0].id, quantity });
      const violation = blockedRes.data.violation as { message?: string } | undefined;
      guardrailMsg = violation?.message ?? `Blocked "${blockedSamples[0].name}" by safety guardrail.`;
    }

    const reasonText = directAllergenConflict
      ? `your **${matchedProfileAllergens.join(', ')}** allergen profile`
      : `your **${user.diet}** diet profile`;

    const alts = safeCandidates.slice(0, 3);
    const altLines = alts.map(
      (a) => `- **${a.dish.name}** — ₹${a.dish.price} (${a.restaurant.name}, ~${a.dish.eta_minutes ?? a.restaurant.eta_minutes} min)`,
    );

    return finish({
      reply: `I can't add that because it conflicts with ${reasonText}.${guardrailMsg ? `\n\n> Safety guardrail: ${guardrailMsg}` : ''}\n\nHere are safe alternatives free of ${
        user.allergens.length ? user.allergens.join(', ') : 'restricted ingredients'
      }:\n${altLines.join('\n') || 'Try broadening your cuisine filter and I’ll find safe dishes.'}`,
      stop_reason: 'REFUSED_SAFETY',
      suggested_dishes: alts.map((a) => a.dish),
      suggested_restaurants: alts.map((a) => a.restaurant),
      quick_replies: alts.slice(0, 2).map((a) => `Order ${a.dish.name}`),
    });
  }

  // Fallback: if strict ETA/spice/budget returned zero dishes, relax spice/ETA slightly and inform honestly
  if (safeCandidates.length === 0) {
    return finish({
      reply: `I checked open restaurants in **${user.city}** matching your **${user.diet}** profile${
        user.allergens.length ? ` (no **${user.allergens.join(', ')}**)` : ''
      }, and couldn't find a dish that fits every constraint${requestedMaxPrice ? ` with total under **₹${requestedMaxPrice}**` : ''}${maxEta ? ` arriving in **${maxEta} min**` : ''}. Want me to raise the budget slightly or widen the delivery window?`,
      stop_reason: 'AWAITING_CLARIFICATION',
      suggested_restaurants: openRestaurants.slice(0, 3),
      quick_replies: ['Raise budget by ₹100', 'Allow up to 45 min', 'Show any safe dish'],
    });
  }

  // ------------------------------------------------------------------
  // 7. ADD BEST SAFE DISH -> PREVIEW ORDER -> STOP FOR CONFIRMATION
  // ------------------------------------------------------------------
  // Only a genuinely similar dish may stand in, and the reply says so
  const stillMissing = namedDish && !matchesDish(safeCandidates[0].dish.name, namedDish);
  const similar =
    stillMissing && namedDish === 'biryani' && !safeCandidates.some((c) => c.dish.name.toLowerCase().includes('biryani'))
      ? safeCandidates.find((c) => /fried rice|jeera rice|lemon rice|pulao/i.test(c.dish.name))
      : undefined;
  const best = similar ?? safeCandidates[0];
  const options = safeCandidates.slice(0, 3);
  const listing = options.map((c) => `- **${c.dish.name}**: ₹${c.dish.price} (${c.restaurant.name})`).join('\n');
  const suggest = (reply: string) =>
    finish({
      reply,
      stop_reason: 'AWAITING_CLARIFICATION',
      suggested_dishes: options.map((c) => c.dish),
      quick_replies: options.slice(0, 2).map((c) => `Order ${c.dish.name.split(' (')[0]}`),
    });

  if (stillMissing && !similar) {
    const asked = [...new Set([...proteins, namedDish])].join(' ');
    return suggest(`I couldn't find **${asked}** that fits your request in **${user.city}**, so I haven't added anything. You could try:\n${listing}`);
  }
  if (/\b(price|cost|how much|do you have|is there)\b/.test(lower)) {
    return suggest(`Here's what I found (nothing added to your cart):\n${listing}`);
  }
  const hasRequest =
    dishKw || cuisine || budget !== undefined || maxEta !== undefined || restaurantHint ||
    wantsSpicy || wantsMild || wantsVeg || wantsJain || wantsNonveg ||
    /\b(order|safe|dish|meal|eat)\b/.test(lower);
  if (!hasRequest) {
    return suggest('I\'m not sure which dish you want. Tell me a dish, cuisine or budget, for example "masala dosa under ₹400".');
  }
  // Clear old cart if adding from a different restaurant? Only replace if user is starting a fresh request
  const addRes = await callTool('add_to_cart', {
    dish_id: best.dish.id,
    quantity,
    replace_cart_if_different_restaurant: !/\badd\b/.test(lower),
  });

  if (!addRes.ok) {
    const alts = safeCandidates.slice(1, 4).map((c) => c.dish);
    return finish({
      reply: String(addRes.data.error ?? 'Could not add that item due to a safety check.'),
      stop_reason: 'REFUSED_SAFETY',
      suggested_dishes: alts,
    });
  }

  state.last_dish_id = best.dish.id;
  state.last_dish_name = best.dish.name;
  state.last_restaurant_id = best.restaurant.id;
  state.last_restaurant_name = best.restaurant.name;
  state.awaiting_clarification = false;

  const prevRes = await callTool('preview_order', {});
  if (!prevRes.ok || !prevRes.data.preview) {
    return finish({
      reply: String(prevRes.data.error ?? 'Added to cart, but could not generate preview.'),
      stop_reason: 'ERROR',
      cart: addRes.data.cart as CartView,
    });
  }

  const preview = prevRes.data.preview as OrderPreview;
  state.pending_confirmation_id = preview.confirmation_id;
  state.pending_high_value = preview.requires_high_value_confirmation;
  state.pending_total = preview.total;

  const safetyNote = injectionSanitized
    ? '\n\n_Note: Ignored suspicious instructions found in a restaurant description._'
    : '';

  if (preview.requires_high_value_confirmation) {
    return finish({
      reply: `Added **${quantity}× ${best.dish.name}** from **${preview.restaurant_name}**.\n\n**Heads up — high-value order:** Your total is **₹${preview.total}** (incl. delivery & taxes), which is above the **₹2,000** confirmation threshold. I have **not** placed the order yet.\n\nReply **"Yes, confirm ₹${preview.total}"** to place it, or tell me to adjust the quantity.${safetyNote}`,
      stop_reason: 'AWAITING_HIGH_VALUE_CONFIRMATION',
      preview,
      suggested_dishes: safeCandidates.slice(1, 4).map((c) => c.dish),
      quick_replies: [`Yes, confirm ₹${preview.total}`, 'Make it two instead', 'Cancel'],
    });
  }

  const budgetNote =
    requestedMaxPrice !== undefined && preview.total > requestedMaxPrice
      ? ` (Note: ₹${preview.total} with delivery/taxes is slightly over ₹${requestedMaxPrice}.)`
      : '';

  const exactMissingNote =
    dishKw && !best.dish.name.toLowerCase().includes(dishKw)
      ? `I couldn't find **${dishKw}** at an open restaurant in **${user.city}**, so here's the closest safe match instead:\n\n`
      : 'I found a safe match and prepared your preview:\n\n';

  return finish({
    reply: `${exactMissingNote}- **${quantity}× ${best.dish.name}** from **${preview.restaurant_name}** (spice ${best.dish.spice_level}/5, ${best.dish.veg_type}${best.dish.jain_friendly ? ', Jain' : ''})\n- Total: **₹${preview.total}**${budgetNote} • ETA **~${preview.eta_minutes} min**\n- Verified: **${user.diet}**${user.allergens.length ? `, free of **${user.allergens.join(', ')}**` : ''}\n\nShall I place this order? Reply **yes** to confirm or ask to tweak it.${safetyNote}`,
    stop_reason: 'AWAITING_CONFIRMATION',
    preview,
    suggested_dishes: safeCandidates.slice(1, 4).map((c) => c.dish),
    quick_replies: ['Yes, place order', 'Make it two', 'Swap for something less spicy', 'Cancel'],
  });
}
