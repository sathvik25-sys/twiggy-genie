import { useState } from 'react';
import { Minus, Plus, ShoppingBag, Trash2, ShieldCheck, AlertTriangle, Clock, MapPin, Mail, Smartphone, CheckCircle2 } from 'lucide-react';
import type { CartView, Order, OrderPreview, OtpDispatchResult, UserProfile } from '@shared/types';
import { api } from '../lib/api';
import { VegMark } from './BrandLogo';

export function CartPanel({
  cart,
  user,
  onCartChange,
  onOrderPlaced,
}: {
  cart: CartView | null;
  user: UserProfile;
  onCartChange: (cart: CartView) => void;
  onOrderPlaced: (order: Order) => void;
}) {
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [hvChecked, setHvChecked] = useState(false);
  const [otpChannel, setOtpChannel] = useState<'email' | 'sms'>(user.phone ? 'sms' : 'email');
  const [otpDest, setOtpDest] = useState(user.phone || user.email);
  const [otpSent, setOtpSent] = useState<OtpDispatchResult | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [otpVerified, setOtpVerified] = useState(false);
  const [otpBusy, setOtpBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetOtp = () => {
    setOtpSent(null);
    setOtpInput('');
    setOtpVerified(false);
  };

  const handleQty = async (dishId: string, qty: number) => {
    setBusy(true);
    setError(null);
    setPreview(null);
    setHvChecked(false);
    resetOtp();
    try {
      const res = await api.updateCartQty(dishId, qty);
      onCartChange(res.cart);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    setBusy(true);
    setError(null);
    setPreview(null);
    setHvChecked(false);
    resetOtp();
    try {
      const res = await api.clearCart();
      onCartChange(res.cart);
    } finally {
      setBusy(false);
    }
  };

  const handlePreview = async () => {
    setBusy(true);
    setError(null);
    setHvChecked(false);
    resetOtp();
    try {
      const res = await api.previewOrder();
      setPreview(res.preview);
      setOtpDest(otpChannel === 'sms' ? (user.phone || '') : user.email);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSendOtp = async () => {
    if (!preview) return;
    setOtpBusy(true);
    setError(null);
    try {
      const res = await api.sendOrderOtp(preview.confirmation_id, otpChannel, otpDest);
      setOtpSent(res);
      setOtpVerified(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!preview) return;
    setOtpBusy(true);
    setError(null);
    try {
      await api.verifyOrderOtp(preview.confirmation_id, otpInput);
      setOtpVerified(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setOtpBusy(false);
    }
  };

  const handleConfirm = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.placeOrder(
        preview.confirmation_id,
        preview.requires_high_value_confirmation ? hvChecked : false,
      );
      setPreview(null);
      setHvChecked(false);
      onOrderPlaced(res.order);
      const updated = await api.getCart();
      onCartChange(updated.cart);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const isEmpty = !cart || cart.items.length === 0;

  return (
    <aside className="flex h-full flex-col border-l border-[#EAE4DA] bg-white">
      <div className="flex items-center justify-between border-b border-[#EFEAE0] px-4 py-3.5">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-[#E24E2A]" />
          <h2 className="text-[14px] font-semibold text-[#1F1C18]">Live cart</h2>
          {!isEmpty && (
            <span className="rounded-full bg-[#FCECE7] px-2 py-0.5 text-[11px] font-semibold text-[#C83F1E]">
              {cart.item_count}
            </span>
          )}
        </div>
        {!isEmpty && (
          <button
            type="button"
            disabled={busy}
            onClick={handleClear}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium text-[#8E8579] transition hover:bg-[#FAF8F4] hover:text-[#B53118]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </button>
        )}
      </div>

      {/* Active safety profile strip */}
      <div className="flex items-center gap-1.5 border-b border-[#F2ECE2] bg-[#FAF8F4] px-4 py-2 text-[11px] text-[#5B5349]">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#1B7A4E]" />
        <span className="truncate">
          Guardrails: <strong className="font-semibold capitalize">{user.diet}</strong>
          {user.allergens.length > 0 ? ` · no ${user.allergens.join(', ')}` : ' · no allergen blocks'}
        </span>
      </div>

      {isEmpty ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FAF8F4] text-[#B8AFA1]">
            <ShoppingBag className="h-6 w-6" />
          </div>
          <p className="mt-3 text-[13.5px] font-medium text-[#3C352E]">Your cart is empty</p>
          <p className="mt-1 text-[12px] leading-relaxed text-[#8E8579]">
            Ask Genie for something spicy, light, or sweet — every item is checked against your diet and allergens.
          </p>
        </div>
      ) : (
        <>
          <div className="flex-1 overflow-y-auto px-4 py-3">
            <div className="mb-3 rounded-xl bg-[#FAF8F4] p-2.5">
              <div className="text-[13px] font-semibold text-[#1F1C18]">{cart.restaurant_name}</div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#6D655B]">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" /> ~{cart.eta_minutes ?? 28} min
                </span>
                <span className="inline-flex items-center gap-1 truncate">
                  <MapPin className="h-3 w-3 shrink-0" />
                  <span className="truncate">{user.city}</span>
                </span>
              </div>
            </div>

            <div className="space-y-2.5">
              {cart.items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-start justify-between gap-2.5 rounded-xl border border-[#EFEAE0] p-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <VegMark vegType={item.veg_type} jain={item.jain_friendly} />
                      <span className="truncate text-[13px] font-medium text-[#1F1C18]">{item.dish_name}</span>
                    </div>
                    <div className="mt-1 text-[11.5px] text-[#6D655B]">
                      ₹{item.unit_price} each · ₹{item.line_total}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 rounded-lg border border-[#E5DDD0] bg-[#FAF8F4] px-1 py-0.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleQty(item.dish_id, item.quantity - 1)}
                      className="flex h-6 w-6 items-center justify-center rounded text-[#4B443B] hover:bg-white"
                      aria-label="Decrease quantity"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="min-w-[18px] text-center text-[12px] font-semibold">{item.quantity}</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleQty(item.dish_id, item.quantity + 1)}
                      className="flex h-6 w-6 items-center justify-center rounded text-[#4B443B] hover:bg-white"
                      aria-label="Increase quantity"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {cart.exceeds_high_value && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#F0D39A] bg-[#FFF8E8] p-2.5 text-[11.5px] text-[#8A5106]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B4690E]" />
                <span>
                  Total exceeds <strong>₹{cart.high_value_threshold}</strong>. Extra confirmation is required before checkout.
                </span>
              </div>
            )}

            {error && (
              <div className="mt-3 rounded-xl bg-[#FDECE8] p-2.5 text-[11.5px] text-[#A82C15]">{error}</div>
            )}

            {preview && (
              <div className="mt-3 animate-slide-up rounded-xl border border-[#E24E2A]/30 bg-[#FFF8F5] p-3">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-[#C83F1E]">
                  <span>Preview ready</span>
                  <span className="font-mono">{preview.confirmation_id}</span>
                </div>
                <p className="mt-1 text-[11.5px] text-[#5B5349]">
                  Delivering to <strong className="text-[#1F1C18]">{preview.delivery_address}</strong>
                </p>
                {preview.requires_high_value_confirmation && (
                  <label className="mt-2.5 flex cursor-pointer items-start gap-2 rounded-lg border border-[#F0D39A] bg-[#FFF8E8] p-2 text-[11.5px] text-[#8A5106]">
                    <input
                      type="checkbox"
                      checked={hvChecked}
                      onChange={(e) => setHvChecked(e.target.checked)}
                      className="mt-0.5 accent-[#E24E2A]"
                    />
                    <span>I explicitly confirm placing this high-value order of <strong>₹{preview.total}</strong>.</span>
                  </label>
                )}

                {/* Twiggy · Genie OTP Confirmation */}
                <div className="mt-2.5 rounded-lg border border-[#EAE4DA] bg-white p-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#1F1C18]">
                    <span>Verify with OTP (Twiggy · Genie)</span>
                    {otpVerified && (
                      <span className="inline-flex items-center gap-1 text-[#1B7A4E]">
                        <CheckCircle2 className="h-3 w-3" /> Verified
                      </span>
                    )}
                  </div>

                  {!otpVerified && (
                    <>
                      <div className="mt-1.5 flex gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setOtpChannel('email');
                            setOtpDest(user.email);
                            setOtpSent(null);
                          }}
                          className={`inline-flex flex-1 items-center justify-center gap-1 rounded-md border py-1 text-[11px] font-medium ${
                            otpChannel === 'email'
                              ? 'border-[#1F1C18] bg-[#1F1C18] text-white'
                              : 'border-[#E2DAD0] bg-[#FAF8F4] text-[#5B5349]'
                          }`}
                        >
                          <Mail className="h-3 w-3" /> Email
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOtpChannel('sms');
                            setOtpDest(user.phone || '');
                            setOtpSent(null);
                          }}
                          className={`inline-flex flex-1 items-center justify-center gap-1 rounded-md border py-1 text-[11px] font-medium ${
                            otpChannel === 'sms'
                              ? 'border-[#1F1C18] bg-[#1F1C18] text-white'
                              : 'border-[#E2DAD0] bg-[#FAF8F4] text-[#5B5349]'
                          }`}
                        >
                          <Smartphone className="h-3 w-3" /> Mobile
                        </button>
                      </div>

                      <div className="mt-1.5 flex gap-1.5">
                        <input
                          value={otpDest}
                          onChange={(e) => setOtpDest(e.target.value)}
                          placeholder={otpChannel === 'sms' ? '+91 9876543210' : 'you@example.com'}
                          className="min-w-0 flex-1 rounded-md border border-[#E2DAD0] bg-[#FAF8F4] px-2 py-1 text-[11.5px] outline-none focus:border-[#E24E2A]"
                        />
                        <button
                          type="button"
                          disabled={otpBusy}
                          onClick={handleSendOtp}
                          className="shrink-0 rounded-md bg-[#1F1C18] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#3A342C] disabled:opacity-50"
                        >
                          {otpSent ? 'Resend' : 'Send OTP'}
                        </button>
                      </div>

                      {otpSent && (
                        <div className="mt-2 space-y-1.5">
                          <div className="rounded-md border border-[#EAE4DA] bg-[#FAF8F4] p-2 text-[10.5px] leading-relaxed text-[#4B443B]">
                            <div className="font-semibold text-[#1F1C18]">{otpSent.subject}</div>
                            <div className="mt-0.5">{otpSent.message_body}</div>
                            <div className="mt-1 text-[10px] text-[#8E8579]">
                              {otpSent.delivery_mode === 'in_app_preview'
                                ? 'In-app preview mode (add RESEND_API_KEY or SMS_WEBHOOK_URL for live delivery).'
                                : `Sent via ${otpSent.delivery_mode} to ${otpSent.destination}.`}
                            </div>
                          </div>
                          <div className="flex gap-1.5">
                            <input
                              value={otpInput}
                              onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                              placeholder="6-digit OTP"
                              className="min-w-0 flex-1 rounded-md border border-[#E2DAD0] px-2 py-1 font-mono text-[12px] tracking-widest outline-none focus:border-[#E24E2A]"
                            />
                            <button
                              type="button"
                              disabled={otpBusy || otpInput.length !== 6}
                              onClick={handleVerifyOtp}
                              className="shrink-0 rounded-md bg-[#1B7A4E] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                            >
                              Verify
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="mt-2.5 flex gap-2">
                  <button
                    type="button"
                    disabled={busy || (preview.requires_high_value_confirmation && !hvChecked)}
                    onClick={handleConfirm}
                    className="flex-1 rounded-lg bg-[#E24E2A] px-3 py-2 text-[12px] font-semibold text-white transition hover:bg-[#C83F1E] disabled:opacity-50"
                  >
                    Confirm ₹{preview.total}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setPreview(null);
                      resetOtp();
                    }}
                    className="rounded-lg border border-[#DFD7C8] bg-white px-2.5 py-2 text-[12px] font-medium text-[#5B5349] hover:bg-[#FAF8F4]"
                  >
                    Edit
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-[#EFEAE0] bg-[#FAF8F4] px-4 py-3.5">
            <div className="space-y-1 text-[12px] text-[#6D655B]">
              <div className="flex justify-between">
                <span>Item total</span>
                <span>₹{cart.subtotal}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery fee</span>
                <span>{cart.delivery_fee === 0 ? 'FREE' : `₹${cart.delivery_fee}`}</span>
              </div>
              <div className="flex justify-between">
                <span>Taxes (5%)</span>
                <span>₹{cart.taxes}</span>
              </div>
              <div className="flex justify-between border-t border-[#E6DFD3] pt-1.5 text-[13.5px] font-bold text-[#1F1C18]">
                <span>To pay</span>
                <span>₹{cart.total}</span>
              </div>
            </div>
            {!preview && (
              <button
                type="button"
                disabled={busy || !cart.restaurant_is_open}
                onClick={handlePreview}
                className="mt-3 w-full rounded-xl bg-[#1F1C18] px-4 py-2.5 text-[13px] font-semibold text-white transition hover:bg-[#3A342C] disabled:opacity-50"
              >
                {cart.restaurant_is_open ? 'Preview order' : 'Restaurant closed'}
              </button>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
