import type {
  CartView,
  ChatMessage,
  Dish,
  Order,
  OrderPreview,
  OtpDispatchResult,
  Restaurant,
  SuggestionBundle,
  ToolTraceEntry,
  UserProfile,
} from '@shared/types';

const TOKEN_KEY = 'twiggy_token';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) ?? {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || data?.message || `Request failed (${res.status})`) as Error & {
      status?: number;
      payload?: unknown;
    };
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data as T;
}

export const api = {
  health: () =>
    apiFetch<{
      ok: boolean;
      restaurants: number;
      dishes: number;
      genie_provider: string;
      high_value_threshold_inr: number;
    }>('/api/health'),

  signup: (payload: {
    email: string;
    password: string;
    name: string;
    phone?: string;
    city: string;
    address: string;
    diet: string;
    allergens: string[];
    default_budget: number;
  }) => apiFetch<{ token: string; user: UserProfile }>('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) }),

  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getProfile: () => apiFetch<{ user: UserProfile; supported_cities: string[] }>('/api/profile'),

  updateProfile: (payload: Partial<Pick<UserProfile, 'name' | 'phone' | 'city' | 'address' | 'diet' | 'allergens' | 'default_budget'>>) =>
    apiFetch<{ user: UserProfile }>('/api/profile', { method: 'PATCH', body: JSON.stringify(payload) }),

  getRestaurants: (params: Record<string, string | number | boolean | undefined> = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && v !== false) qs.set(k, String(v));
    }
    return apiFetch<{ restaurants: Restaurant[]; total_matched: number; city: string; note?: string }>(
      `/api/restaurants?${qs.toString()}`,
    );
  },

  getMenu: (restaurantId: string, params: Record<string, string | number | boolean | undefined> = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && v !== false) qs.set(k, String(v));
    }
    return apiFetch<{ restaurant: Restaurant; dishes: Dish[]; filtered_out_unsafe_count: number; note?: string }>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu?${qs.toString()}`,
    );
  },

  getSuggestions: () => apiFetch<SuggestionBundle>('/api/suggestions'),

  getCart: () => apiFetch<{ cart: CartView }>('/api/cart'),

  addToCart: (dish_id: string, quantity = 1, replace_cart_if_different_restaurant = false) =>
    apiFetch<{ ok: boolean; cart: CartView; violation?: { code: string; message: string }; alternatives?: Dish[] }>(
      '/api/cart/items',
      {
        method: 'POST',
        body: JSON.stringify({ dish_id, quantity, replace_cart_if_different_restaurant }),
      },
    ),

  updateCartQty: (dishId: string, quantity: number) =>
    apiFetch<{ ok: boolean; cart: CartView }>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),

  clearCart: () => apiFetch<{ ok: boolean; cart: CartView }>('/api/cart', { method: 'DELETE' }),

  previewOrder: () => apiFetch<{ ok: boolean; preview: OrderPreview }>('/api/orders/preview', { method: 'POST' }),

  placeOrder: (confirmation_id: string, confirm_high_value = false) =>
    apiFetch<{ ok: boolean; order: Order }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, confirm_high_value }),
    }),

  getOrders: () => apiFetch<{ orders: Order[] }>('/api/orders'),

  getOrder: (orderId: string) => apiFetch<{ order: Order }>(`/api/orders/${encodeURIComponent(orderId)}`),

  cancelOrder: (orderId: string, reason?: string) =>
    apiFetch<{ ok: boolean; order: Order }>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  uploadRefundProof: (photo: string, order_id?: string) =>
    apiFetch<{ ok: boolean; order_id: string }>('/api/refund-proof', { method: 'POST', body: JSON.stringify({ photo, order_id }) }),

  requestRefund: (orderId: string, reason?: string) =>
    apiFetch<{ ok: boolean; order: Order; message: string; needs?: 'description' | 'photo' }>(`/api/orders/${encodeURIComponent(orderId)}/refund`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  sendOrderOtp: (confirmation_id: string, channel: 'email' | 'sms', destination?: string) =>
    apiFetch<OtpDispatchResult>('/api/orders/otp/send', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, channel, destination }),
    }),

  verifyOrderOtp: (confirmation_id: string, otp: string) =>
    apiFetch<{ ok: boolean; verified_at: string }>('/api/orders/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, otp }),
    }),

  advanceOrder: (orderId: string) =>
    apiFetch<{ ok: boolean; order: Order }>(`/api/orders/${encodeURIComponent(orderId)}/advance`, {
      method: 'POST',
    }),

  getChatSession: () =>
    apiFetch<{ session_id: string; messages: ChatMessage[]; provider: string }>('/api/chat/session'),

  resetChat: () => apiFetch<{ session_id: string; messages: ChatMessage[] }>('/api/chat/reset', { method: 'POST' }),

  streamChat: async (
    payload: { message: string; session_id?: string },
    callbacks: {
      onTrace?: (trace: ToolTraceEntry) => void;
      onToken?: (delta: string) => void;
      onDone?: (data: {
        session_id: string;
        message: ChatMessage;
        cart: CartView;
        latency_ms: number;
      }) => void;
      onError?: (msg: string) => void;
    },
  ) => {
    const token = getStoredToken();
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => 'Chat request failed');
      callbacks.onError?.(errText);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';

      for (const block of blocks) {
        let eventName = 'message';
        let dataStr = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
        }
        if (!dataStr) continue;
        try {
          const parsed = JSON.parse(dataStr);
          if (eventName === 'trace') callbacks.onTrace?.(parsed);
          else if (eventName === 'token') callbacks.onToken?.(parsed.delta ?? '');
          else if (eventName === 'done') callbacks.onDone?.(parsed);
          else if (eventName === 'error') callbacks.onError?.(parsed.error ?? 'Stream error');
        } catch {
          // ignore malformed SSE line
        }
      }
    }
  },

  subscribeOrderStream: (orderId: string, onOrder: (order: Order) => void): (() => void) => {
    const token = getStoredToken();
    const es = new EventSource(
      `/api/orders/${encodeURIComponent(orderId)}/stream?token=${encodeURIComponent(token ?? '')}`,
    );
    es.addEventListener('status', (ev) => {
      try {
        const order = JSON.parse((ev as MessageEvent).data) as Order;
        onOrder(order);
      } catch {
        // ignore
      }
    });
    es.onerror = () => {
      // let browser reconnect or close naturally on completion
    };
    return () => es.close();
  },
};

// Shrink a photo before uploading it
export async function shrinkPhoto(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 1000 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = image.width * scale;
  canvas.height = image.height * scale;
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.7);
}
