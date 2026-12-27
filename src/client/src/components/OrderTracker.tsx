import { useEffect, useState } from 'react';
import { Check, Bike, ChefHat, ClipboardCheck, PackageCheck, XCircle, FastForward } from 'lucide-react';
import type { Order, OrderStatus } from '@shared/types';
import { api, shrinkPhoto } from '../lib/api';

const STEPS: Array<{ status: OrderStatus; label: string; icon: typeof Check }> = [
  { status: 'PLACED', label: 'Placed', icon: ClipboardCheck },
  { status: 'ACCEPTED', label: 'Accepted', icon: Check },
  { status: 'PREPARING', label: 'Preparing', icon: ChefHat },
  { status: 'OUT_FOR_DELIVERY', label: 'On the way', icon: Bike },
  { status: 'DELIVERED', label: 'Delivered', icon: PackageCheck },
];

export function OrderTracker({
  order: initialOrder,
  compact = false,
  onOrderUpdated,
}: {
  order: Order;
  compact?: boolean;
  onOrderUpdated?: (order: Order) => void;
}) {
  const [order, setOrder] = useState<Order>(initialOrder);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setOrder(initialOrder);
  }, [initialOrder.id, initialOrder.status]);

  useEffect(() => {
    if (order.status === 'DELIVERED' || order.status === 'CANCELLED') return;
    // Primary: live SSE stream
    const unsubscribe = api.subscribeOrderStream(order.id, (updated) => {
      setOrder(updated);
      onOrderUpdated?.(updated);
    });
    // Fallback: lightweight poll every 5s in case SSE drops behind a proxy
    const poll = setInterval(() => {
      api
        .getOrder(order.id)
        .then((res) => {
          setOrder(res.order);
          onOrderUpdated?.(res.order);
        })
        .catch(() => {});
    }, 5000);
    return () => {
      unsubscribe();
      clearInterval(poll);
    };
  }, [order.id, order.status]);

  const activeIdx = STEPS.findIndex((s) => s.status === order.status);
  const isTerminal = order.status === 'DELIVERED' || order.status === 'CANCELLED';
  const canCancel = order.status === 'PLACED' || order.status === 'ACCEPTED' || order.status === 'PREPARING';

  const handleCancel = async () => {
    setBusy(true);
    setActionError(null);
    try {
      const res = await api.cancelOrder(order.id, 'Cancelled from live tracker');
      setOrder(res.order);
      onOrderUpdated?.(res.order);
    } catch (err) {
      setActionError((err as Error).message || 'Could not cancel order.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdvance = async () => {
    setBusy(true);
    setActionError(null);
    try {
      const res = await api.advanceOrder(order.id);
      setOrder(res.order);
      onOrderUpdated?.(res.order);
    } catch (err) {
      setActionError((err as Error).message || 'Could not advance order status.');
    } finally {
      setBusy(false);
    }
  };

  const [refundNote, setRefundNote] = useState<string | null>(null);
  const [needsPhoto, setNeedsPhoto] = useState(false);
  const [askReason, setAskReason] = useState(false);

  const handleRefund = async (reason: string) => {
    setBusy(true);
    setActionError(null);
    try {
      const res = await api.requestRefund(order.id, reason);
      setOrder(res.order);
      onOrderUpdated?.(res.order);
      setRefundNote(res.message);
      setNeedsPhoto(res.needs === 'photo');
      setAskReason(res.needs === 'description');
    } catch (err) {
      setActionError((err as Error).message || 'Could not request a refund.');
    } finally {
      setBusy(false);
    }
  };

  const handlePhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      await api.uploadRefundProof(await shrinkPhoto(file), order.id);
      await handleRefund('');
    } catch (err) {
      setActionError((err as Error).message || 'Could not upload that photo.');
    }
  };

  const hasRefund = order.refund_status === 'INITIATED' || order.refund_status === 'PROCESSED';

  return (
    <div className="rounded-2xl border border-[#E7E0D4] bg-white p-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] font-medium text-[#8E8579]">{order.id}</span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                order.status === 'CANCELLED'
                  ? 'bg-[#FDECE8] text-[#B53118]'
                  : order.status === 'DELIVERED'
                    ? 'bg-[#E8F5EE] text-[#1B7A4E]'
                    : 'bg-[#FFF3DC] text-[#9A5B09]'
              }`}
            >
              {!isTerminal && <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-current" />}
              {order.status.replace(/_/g, ' ')}
            </span>
          </div>
          <h4 className="mt-1 text-[14px] font-semibold text-[#1F1C18]">{order.restaurant_name}</h4>
          <p className="text-[12px] text-[#6D655B]">
            ₹{order.total} · {order.items.map((i) => `${i.quantity}× ${i.dish_name}`).join(', ')}
          </p>
        </div>
        {!isTerminal && (
          <div className="rounded-lg bg-[#FAF8F4] px-2.5 py-1.5 text-right">
            <div className="text-[10px] font-medium uppercase tracking-wide text-[#8E8579]">Est. ETA</div>
            <div className="text-[14px] font-bold text-[#1F1C18]">{order.eta_minutes}m</div>
          </div>
        )}
      </div>

      {order.status === 'CANCELLED' ? (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-[#FDECE8] px-3 py-2 text-[12px] text-[#9A2813]">
          <XCircle className="h-4 w-4 shrink-0" />
          <span>{order.cancel_reason || 'Order was cancelled.'}</span>
        </div>
      ) : (
        <div className="mt-4">
          <div className="flex items-center justify-between">
            {STEPS.map((step, idx) => {
              const Icon = step.icon;
              const done = idx <= activeIdx;
              const current = idx === activeIdx;
              return (
                <div key={step.status} className="relative flex flex-1 flex-col items-center">
                  {idx > 0 && (
                    <div
                      className={`absolute top-3.5 right-1/2 h-[2px] w-full -translate-y-1/2 ${
                        idx <= activeIdx ? 'bg-[#1B7A4E]' : 'bg-[#E9E3D8]'
                      }`}
                    />
                  )}
                  <div
                    className={`relative z-10 flex h-7 w-7 items-center justify-center rounded-full border transition ${
                      done
                        ? current && order.status !== 'DELIVERED'
                          ? 'border-[#E24E2A] bg-[#E24E2A] text-white shadow-sm shadow-[#E24E2A]/30'
                          : 'border-[#1B7A4E] bg-[#1B7A4E] text-white'
                        : 'border-[#DED6C8] bg-[#FAF8F4] text-[#9E9589]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                  <span
                    className={`mt-1.5 text-center text-[10px] font-medium ${
                      done ? 'text-[#1F1C18]' : 'text-[#9E9589]'
                    }`}
                  >
                    {step.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!compact && order.events.length > 0 && (
        <div className="mt-3.5 space-y-1 border-t border-[#F0EBE2] pt-2.5">
          {order.events.slice(-3).map((ev, i) => (
            <div key={i} className="flex items-center justify-between gap-2 text-[11px] text-[#6D655B]">
              <span>{ev.note}</span>
              <span className="shrink-0 font-mono text-[10px] text-[#9A9185]">
                {new Date(ev.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            </div>
          ))}
        </div>
      )}

      {hasRefund && (
        <div className="mt-2.5 rounded-xl border border-[#C9E8D7] bg-[#E8F5EE] px-3 py-2 text-[11.5px] text-[#145B3A]">
          <strong>Refund {order.refund_status}:</strong> ₹{order.refund_amount} · ID{' '}
          <code className="font-mono text-[10.5px]">{order.refund_id}</code> (3–5 business days)
        </div>
      )}

      {refundNote && !hasRefund && (
        <div className="mt-2.5 rounded-lg bg-[#FAF3E4] px-2.5 py-1.5 text-[11.5px] text-[#4B443B]">
          {refundNote.replace('the camera button next to the message box', 'the button below')}
          {askReason && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {['Order not received', 'Missing or wrong item', 'Food was spilled or spoiled'].map((r) => (
                <button key={r} type="button" disabled={busy} onClick={() => handleRefund(r)} className="rounded-lg border border-[#DFD7C8] bg-white px-2 py-1">
                  {r}
                </button>
              ))}
            </div>
          )}
          {needsPhoto && (
            <input type="file" accept="image/jpeg,image/png,image/webp" className="mt-1.5 block" onChange={(e) => handlePhoto(e.target.files?.[0])} />
          )}
        </div>
      )}

      {actionError && (
        <div className="mt-2.5 rounded-lg bg-[#FDECE8] px-2.5 py-1.5 text-[11.5px] font-medium text-[#B53118]">
          {actionError}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#F0EBE2] pt-3">
        {!isTerminal && (
          <button
            type="button"
            disabled={busy}
            onClick={handleAdvance}
            className="inline-flex items-center gap-1 rounded-lg border border-[#DED6C8] bg-[#FAF8F4] px-2.5 py-1.5 text-[11.5px] font-medium text-[#3C352E] transition hover:bg-[#F1ECE2] disabled:opacity-50"
          >
            <FastForward className="h-3 w-3" />
            Next step
          </button>
        )}
        {!isTerminal && canCancel && (
          <button
            type="button"
            disabled={busy}
            onClick={handleCancel}
            className="rounded-lg border border-[#F2C9C0] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#B53118] transition hover:bg-[#FDECE8] disabled:opacity-50"
          >
            Cancel order
          </button>
        )}
        {!hasRefund && (
          <button
            type="button"
            disabled={busy}
            onClick={() => handleRefund('')}
            className="rounded-lg border border-[#DFD7C8] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#4B443B] transition hover:bg-[#FAF8F4] disabled:opacity-50"
          >
            Request refund
          </button>
        )}
        {!isTerminal && <span className="ml-auto text-[10.5px] text-[#8E8579]">Live SSE</span>}
      </div>
    </div>
  );
}
