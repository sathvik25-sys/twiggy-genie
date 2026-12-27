import { useEffect, useState } from 'react';
import { Search, Star, Clock, ShieldCheck, ShieldAlert, Plus, X, Ban } from 'lucide-react';
import type { CartView, Dish, Restaurant, UserProfile } from '@shared/types';
import { api } from '../lib/api';
import { VegMark, SpiceDots } from './BrandLogo';

const CUISINES = ['All', 'South Indian', 'North Indian', 'Biryani', 'Chinese', 'Healthy', 'Street Food', 'Seafood', 'Desserts'];

export function ExploreView({
  user,
  onCartUpdate,
}: {
  user: UserProfile;
  onCartUpdate: (cart: CartView) => void;
}) {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('All');
  const [maxPrice, setMaxPrice] = useState('');
  const [maxEta, setMaxEta] = useState('');
  const [openOnly, setOpenOnly] = useState(false);

  const [selectedRest, setSelectedRest] = useState<Restaurant | null>(null);
  const [menuDishes, setMenuDishes] = useState<Dish[]>([]);
  const [menuNote, setMenuNote] = useState<string | null>(null);
  const [menuLoading, setMenuLoading] = useState(false);
  const [safeOnly, setSafeOnly] = useState(false);
  const [toast, setToast] = useState<{ text: string; type: 'ok' | 'err' } | null>(null);

  const showToast = (text: string, type: 'ok' | 'err') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 3200);
  };

  useEffect(() => {
    setLoading(true);
    api
      .getRestaurants({
        city: user.city,
        query: query || undefined,
        cuisine: cuisine === 'All' ? undefined : cuisine,
        max_price: maxPrice ? Number(maxPrice) : undefined,
        max_eta_minutes: maxEta ? Number(maxEta) : undefined,
        open_only: openOnly,
        limit: 40,
      })
      .then((res) => setRestaurants(res.restaurants))
      .finally(() => setLoading(false));
  }, [user.city, user.diet, user.allergens.join(','), query, cuisine, maxPrice, maxEta, openOnly]);

  const openMenu = async (r: Restaurant) => {
    setSelectedRest(r);
    setMenuLoading(true);
    setMenuNote(null);
    try {
      const res = await api.getMenu(r.id, { safe_only: safeOnly });
      setMenuDishes(res.dishes);
      setMenuNote(res.note ?? null);
    } finally {
      setMenuLoading(false);
    }
  };

  useEffect(() => {
    if (selectedRest) {
      openMenu(selectedRest);
    }
  }, [safeOnly]);

  const handleAdd = async (dish: Dish) => {
    try {
      const res = await api.addToCart(dish.id, 1, true);
      onCartUpdate(res.cart);
      showToast(`Added ${dish.name} to cart`, 'ok');
    } catch (err) {
      const payload = (err as { payload?: { violation?: { message?: string } } }).payload;
      showToast(payload?.violation?.message || (err as Error).message, 'err');
    }
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-[#FAF8F4]">
      <header className="border-b border-[#EAE4DA] bg-white px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[17px] font-bold text-[#1F1C18]">Explore {user.city}</h1>
            <p className="text-[12px] text-[#7D7468]">ETA = prep time + travel distance · descriptions sanitized for prompt injections</p>
          </div>
          {toast && (
            <div
              className={`rounded-full px-3 py-1 text-[12px] font-semibold animate-slide-up ${
                toast.type === 'ok' ? 'bg-[#E8F5EE] text-[#1B7A4E]' : 'bg-[#FDECE8] text-[#B53118]'
              }`}
            >
              {toast.text}
            </div>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="flex min-w-[200px] flex-1 items-center gap-2 rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3 py-1.5">
            <Search className="h-4 w-4 text-[#8E8579]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search restaurant or dish…"
              className="w-full bg-transparent text-[13px] outline-none"
            />
          </div>
          <input
            type="number"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            placeholder="Max ₹"
            className="w-24 rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-2.5 py-1.5 text-[12.5px] outline-none"
          />
          <input
            type="number"
            value={maxEta}
            onChange={(e) => setMaxEta(e.target.value)}
            placeholder="Max min"
            className="w-24 rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-2.5 py-1.5 text-[12.5px] outline-none"
          />
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3 py-1.5 text-[12px] font-medium text-[#4B443B]">
            <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} className="accent-[#E24E2A]" />
            Open only
          </label>
        </div>

        <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-0.5">
          {CUISINES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCuisine(c)}
              className={`shrink-0 rounded-full border px-3 py-1 text-[11.5px] font-medium transition ${
                cuisine === c
                  ? 'border-[#1F1C18] bg-[#1F1C18] text-white'
                  : 'border-[#E6DFD3] bg-white text-[#5B5349] hover:border-[#C7BBA7]'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-5">
        {loading ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-2xl bg-[#EFEAE0]" />
            ))}
          </div>
        ) : restaurants.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#DFD7C8] bg-white p-10 text-center text-[13px] text-[#7D7468]">
            No restaurants match those filters in {user.city}. Try clearing max price or ETA.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {restaurants.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => openMenu(r)}
                className={`group rounded-2xl border p-4 text-left transition ${
                  r.is_open
                    ? 'border-[#EAE4DA] bg-white hover:border-[#E24E2A]/45 hover:shadow-xs'
                    : 'border-[#E8E2D8] bg-[#F5F1EA] opacity-75'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[14.5px] font-bold text-[#1F1C18] group-hover:text-[#C83F1E]">
                        {r.name}
                      </span>
                      <span className="font-mono text-[10px] text-[#9A9185]">{r.id}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-[#6D655B]">
                      <span>{r.cuisine}</span>
                      {r.min_price !== undefined && r.min_price > 0 && (
                        <span className="font-semibold text-[#1F1C18]">
                          · {r.max_price && r.max_price > r.min_price ? `₹${r.min_price}–₹${r.max_price}` : `From ₹${r.min_price}`}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#E8F5EE] px-2 py-0.5 text-[12px] font-semibold text-[#1B7A4E]">
                    <Star className="h-3 w-3 fill-current" />
                    {r.rating.toFixed(1)}
                  </div>
                </div>

                <p className="mt-2 line-clamp-1 text-[11.5px] text-[#7D7468]">{r.description}</p>

                <div className="mt-3 flex flex-wrap items-center gap-2 text-[11.5px]">
                  {r.is_open ? (
                    <span className="inline-flex items-center gap-1 text-[#5B5349]">
                      <Clock className="h-3.5 w-3.5 text-[#8E8579]" />
                      {r.eta_minutes} min · {r.distance_km?.toFixed(1)} km
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#FDECE8] px-2 py-0.5 text-[10.5px] font-semibold text-[#B53118]">
                      <Ban className="h-3 w-3" /> Closed
                    </span>
                  )}
                  {r.description_untrusted_warning && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF3DC] px-2 py-0.5 text-[10px] font-semibold text-[#9A5B09]">
                      <ShieldCheck className="h-3 w-3" /> Injection stripped
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Menu slide-over */}
      {selectedRest && (
        <div className="fixed inset-0 z-40 flex justify-end bg-[#1F1C18]/35 backdrop-blur-[1px]" onClick={() => setSelectedRest(null)}>
          <div
            className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-b border-[#EFEAE0] px-5 py-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-[16px] font-bold text-[#1F1C18]">{selectedRest.name}</h2>
                  <p className="text-[12px] text-[#6D655B]">
                    {selectedRest.cuisine} · {selectedRest.open_hours} · ~{selectedRest.eta_minutes}m
                    {menuDishes.length > 0 && (
                      <> · <strong className="text-[#1F1C18]">₹{Math.min(...menuDishes.map((d) => d.price))}–₹{Math.max(...menuDishes.map((d) => d.price))}</strong></>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedRest(null)}
                  className="rounded-lg p-1.5 text-[#8E8579] hover:bg-[#FAF8F4]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {menuNote && (
                <div className="mt-2.5 flex items-center gap-1.5 rounded-lg bg-[#FFF3DC] px-2.5 py-1.5 text-[11.5px] text-[#9A5B09]">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  <span>{menuNote}</span>
                </div>
              )}
              <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-[12px] font-medium text-[#4B443B]">
                <input
                  type="checkbox"
                  checked={safeOnly}
                  onChange={(e) => setSafeOnly(e.target.checked)}
                  className="accent-[#1B7A4E]"
                />
                Show only dishes safe for my {user.diet} profile
              </label>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
              {menuLoading ? (
                <div className="py-8 text-center text-[13px] text-[#8E8579]">Loading menu…</div>
              ) : (
                menuDishes.map((dish) => (
                  <div
                    key={dish.id}
                    className={`rounded-xl border p-3 ${
                      dish.safe_for_user ? 'border-[#ECE6DC] bg-white' : 'border-[#F2CFC6] bg-[#FFF8F6]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <VegMark vegType={dish.veg_type} jain={dish.jain_friendly} />
                          <span className="truncate text-[13.5px] font-semibold text-[#1F1C18]">{dish.name}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[11.5px] text-[#6D655B]">
                          <span>~{dish.eta_minutes}m</span>
                          <SpiceDots level={dish.spice_level} />
                        </div>
                        {dish.allergens.length > 0 && (
                          <div className="mt-1 text-[10.5px] text-[#8E8579]">
                            Contains: {dish.allergens.join(', ')}
                          </div>
                        )}
                        {!dish.safe_for_user && dish.blocked_reasons && dish.blocked_reasons.length > 0 && (
                          <div className="mt-1.5 inline-flex items-center gap-1 rounded bg-[#FDECE8] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#B53118]">
                            <ShieldAlert className="h-3 w-3" />
                            {dish.blocked_reasons.join(' · ')}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <span className="rounded-md bg-[#FAF8F4] px-2 py-0.5 text-[13.5px] font-bold text-[#1F1C18] border border-[#EAE4DA]">
                          ₹{dish.price}
                        </span>
                        <button
                          type="button"
                          disabled={!selectedRest.is_open}
                          onClick={() => handleAdd(dish)}
                          title={dish.safe_for_user ? 'Add to cart' : 'Will be blocked by code guardrail'}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition disabled:opacity-40 ${
                            dish.safe_for_user
                              ? 'bg-[#E24E2A] text-white hover:bg-[#C83F1E]'
                              : 'border border-[#E5B8AC] bg-white text-[#B53118] hover:bg-[#FDECE8]'
                          }`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
