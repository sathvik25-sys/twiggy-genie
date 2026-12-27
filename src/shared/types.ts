export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export type RefundStatus = 'NONE' | 'INITIATED' | 'PROCESSED' | 'NOT_ELIGIBLE';

export type AgentStopReason =
  | 'AWAITING_CLARIFICATION'
  | 'AWAITING_CONFIRMATION'
  | 'AWAITING_HIGH_VALUE_CONFIRMATION'
  | 'ORDER_PLACED'
  | 'ORDER_CANCELLED'
  | 'REFUSED_SAFETY'
  | 'SHOWING_OPTIONS'
  | 'INFO_ANSWERED'
  | 'MAX_STEPS_REACHED'
  | 'ERROR';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  phone?: string | null;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  default_budget: number;
  is_eval_user: boolean;
  created_at: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  description_untrusted_warning?: boolean;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km?: number;
  travel_minutes?: number;
  eta_minutes?: number;
  avg_prep_minutes?: number;
  min_price?: number;
  max_price?: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  // Enriched fields returned relative to current user
  safe_for_user?: boolean;
  blocked_reasons?: string[];
  eta_minutes?: number;
  restaurant_name?: string;
}

export interface CartItem {
  id: string;
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  dish_name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  notes?: string | null;
}

export interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open: boolean;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number | null;
  delivery_address: string;
  high_value_threshold: number;
  exceeds_high_value: boolean;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  ttl_seconds: number;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  requires_high_value_confirmation: boolean;
  high_value_threshold: number;
  within_default_budget: boolean;
  default_budget: number;
  safety_verified: true;
  otp_verified?: boolean;
  message: string;
}

export interface OtpDispatchResult {
  ok: boolean;
  otp_id: string;
  channel: 'email' | 'sms';
  destination: string;
  subject: string;
  message_body: string;
  expires_at: string;
  delivery_mode: 'resend_email' | 'webhook_sms' | 'in_app_preview';
  dev_preview_code?: string;
}

export interface OrderEvent {
  status: OrderStatus;
  note: string;
  created_at: string;
}

export interface OrderItem {
  dish_id: string;
  dish_name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface Order {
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
  cancel_reason?: string | null;
  refund_status?: RefundStatus;
  refund_id?: string | null;
  refund_amount?: number;
  refund_reason?: string | null;
  refunded_at?: string | null;
  created_at: string;
  updated_at: string;
  items: OrderItem[];
  events: OrderEvent[];
}

export interface ToolTraceEntry {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result_summary: string;
  ok: boolean;
  guardrail_blocked?: boolean;
  guardrail_code?: string;
  duration_ms: number;
  timestamp: string;
  raw_result?: unknown;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  stop_reason?: AgentStopReason;
  tool_traces?: ToolTraceEntry[];
  preview?: OrderPreview | null;
  suggested_dishes?: Dish[];
  suggested_restaurants?: Restaurant[];
  order?: Order | null;
  quick_replies?: string[];
  provider?: string;
}

export interface SuggestionBundle {
  slot: string;
  label: string;
  greeting: string;
  usual_order: {
    restaurant_id: string;
    restaurant_name: string;
    order_count: number;
    items: Array<{ dish_id: string; dish_name: string; quantity: number; price: number }>;
    total: number;
  } | null;
  picks: Array<{
    dish: Dish;
    restaurant: Restaurant;
    reason: string;
  }>;
}
