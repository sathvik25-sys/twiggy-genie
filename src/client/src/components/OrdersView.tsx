import { useEffect, useState } from 'react';
import { Package, RefreshCw } from 'lucide-react';
import type { Order } from '@shared/types';
import { api } from '../lib/api';
import { OrderTracker } from './OrderTracker';

export function OrdersView({
  refreshKey,
}: {
  refreshKey: number;
}) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    api
      .getOrders()
      .then((res) => setOrders(res.orders))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [refreshKey]);

  const handleUpdated = (updated: Order) => {
    setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#FAF8F4]">
      <header className="flex items-center justify-between border-b border-[#EAE4DA] bg-white px-5 py-4">
        <div>
          <h1 className="text-[17px] font-bold text-[#1F1C18]">Orders</h1>
          <p className="text-[12px] text-[#7D7468]">Live status updates via SSE · PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED</p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3 py-1.5 text-[12px] font-medium text-[#4B443B] hover:bg-white"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-2xl space-y-3.5">
          {loading ? (
            <div className="h-32 animate-pulse rounded-2xl bg-[#EFEAE0]" />
          ) : orders.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#DFD7C8] bg-white p-12 text-center">
              <Package className="h-8 w-8 text-[#C4BBAE]" />
              <p className="mt-3 text-[14px] font-semibold text-[#3C352E]">No orders yet</p>
              <p className="mt-1 text-[12.5px] text-[#8E8579]">Ask Genie to find something safe and place your first order.</p>
            </div>
          ) : (
            orders.map((order) => (
              <OrderTracker key={order.id} order={order} onOrderUpdated={handleUpdated} />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
