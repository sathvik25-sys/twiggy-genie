import { useEffect, useState } from 'react';
import {
  MessageSquare,
  Compass,
  ReceiptText,
  ShieldCheck,
  Terminal,
  ShoppingBag,
  X,
} from 'lucide-react';
import type { CartView, Order, SuggestionBundle, UserProfile } from '@shared/types';
import { api, getStoredToken, setStoredToken } from './lib/api';
import { BrandLogo } from './components/BrandLogo';
import { ChatPanel } from './components/ChatPanel';
import { ExploreView } from './components/ExploreView';
import { OrdersView } from './components/OrdersView';
import { CartPanel } from './components/CartPanel';
import { ProfileModal } from './components/ProfileModal';

type Tab = 'genie' | 'explore' | 'orders';

function AuthScreen({ onAuthed }: { onAuthed: (token: string, user: UserProfile) => void }) {
  const rememberedEmail = (() => {
    try {
      return localStorage.getItem('twiggy_last_email') || '';
    } catch {
      return '';
    }
  })();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState(rememberedEmail || 'demo@twiggy.app');
  const [password, setPassword] = useState(rememberedEmail && rememberedEmail !== 'demo@twiggy.app' ? '' : 'twiggy123');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState('450');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (a: string) =>
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res =
        mode === 'login'
          ? await api.login(email, password)
          : await api.signup({
              email,
              password,
              name: name || email.split('@')[0],
              phone: phone.trim() || undefined,
              city,
              address: address.trim() || `14 Central Ave, ${city}`,
              diet,
              allergens,
              default_budget: Number(budget) || 500,
            });
      try {
        localStorage.setItem('twiggy_last_email', res.user.email);
      } catch {
        // ignore storage errors
      }
      setStoredToken(res.token);
      onAuthed(res.token, res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const quickDemo = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.login('demo@twiggy.app', 'twiggy123');
      setStoredToken(res.token);
      onAuthed(res.token, res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#FAF8F4] px-4 py-10">
      <div className="grid w-full max-w-4xl grid-cols-1 overflow-hidden rounded-3xl border border-[#E7E0D4] bg-white shadow-xl shadow-[#1F1C18]/5 md:grid-cols-2">
        {/* Left warm editorial panel */}
        <div className="flex flex-col justify-between bg-[#1F1C18] p-8 text-[#FAF8F4]">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E24E2A] text-white">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 13a7 7 0 0 1 14 0" />
                  <path d="M3 13h18" />
                  <path d="M6 17h12" />
                  <path d="M12 6V4" />
                </svg>
              </div>
              <span className="font-display text-[22px] font-bold">Twiggy</span>
            </div>
            <h1 className="font-display mt-8 text-[32px] leading-[1.12] font-semibold">
              Say what you’re craving. Genie handles it safely.
            </h1>
            <p className="mt-3 text-[13.5px] leading-relaxed text-[#CFC6B8]">
              120 restaurants, 3,000 dishes across 6 cities — exposed through a live authenticated MCP server with hard code-level allergen, diet, budget, and confirmation guardrails.
            </p>
          </div>

          <div className="mt-8 space-y-2 border-t border-white/10 pt-5 text-[12px] text-[#CFC6B8]">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#5AD195]" />
              Blocks allergens & diet traps in backend code
            </div>
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-[#F39C6B]" />
              Remote Streamable HTTP MCP at <code className="font-mono text-white">/mcp</code>
            </div>
          </div>
        </div>

        {/* Right form */}
        <div className="p-8">
          <div className="mb-5 flex gap-1 rounded-xl bg-[#F4EFE6] p-1">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 rounded-lg py-1.5 text-[13px] font-semibold transition ${
                mode === 'login' ? 'bg-white text-[#1F1C18] shadow-xs' : 'text-[#6D655B]'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => setMode('signup')}
              className={`flex-1 rounded-lg py-1.5 text-[13px] font-semibold transition ${
                mode === 'signup' ? 'bg-white text-[#1F1C18] shadow-xs' : 'text-[#6D655B]'
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={submit} className="space-y-3">
            {mode === 'signup' && (
              <input
                required
                placeholder="Your name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3.5 py-2.5 text-[13px] outline-none focus:border-[#E24E2A] focus:bg-white"
              />
            )}
            <input
              required
              type="email"
              placeholder="Email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3.5 py-2.5 text-[13px] outline-none focus:border-[#E24E2A] focus:bg-white"
            />
            <input
              required
              type="password"
              placeholder="Password (min 6 chars)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3.5 py-2.5 text-[13px] outline-none focus:border-[#E24E2A] focus:bg-white"
            />

            {mode === 'signup' && (
              <>
                <input
                  placeholder="Mobile number for OTP (optional, e.g. +91 9876543210)"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3.5 py-2 text-[13px] outline-none focus:border-[#E24E2A] focus:bg-white"
                />
                <input
                  placeholder="Delivery address (saved to your account)"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3.5 py-2 text-[13px] outline-none focus:border-[#E24E2A] focus:bg-white"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3 py-2 text-[13px]"
                  >
                    {['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  <select
                    value={diet}
                    onChange={(e) => setDiet(e.target.value)}
                    className="rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3 py-2 text-[13px]"
                  >
                    <option value="veg">Veg</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-veg</option>
                  </select>
                </div>
                <input
                  type="number"
                  min={100}
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  placeholder="Default budget (₹)"
                  className="w-full rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3.5 py-2 text-[13px]"
                />
                <div className="flex flex-wrap gap-1.5">
                  {['peanut', 'dairy', 'gluten', 'soy', 'tree_nut', 'egg', 'shellfish'].map((a) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => toggleAllergen(a)}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-medium capitalize ${
                        allergens.includes(a)
                          ? 'border-[#C83F1E] bg-[#FCECE7] text-[#A82C15]'
                          : 'border-[#E2DAD0] bg-[#FAF8F4] text-[#5B5349]'
                      }`}
                    >
                      {a.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </>
            )}

            {error && <p className="rounded-lg bg-[#FDECE8] px-3 py-2 text-[12px] text-[#B53118]">{error}</p>}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-[#E24E2A] py-2.5 text-[13.5px] font-semibold text-white transition hover:bg-[#C83F1E] disabled:opacity-50"
            >
              {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
          </form>

          <div className="mt-4 border-t border-[#F0EBE2] pt-4">
            <button
              type="button"
              disabled={busy}
              onClick={quickDemo}
              className="w-full rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] py-2.5 text-[13px] font-semibold text-[#1F1C18] transition hover:bg-[#F2ECE2]"
            >
              Try demo account (Aarav · Veg · No peanut)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [provider, setProvider] = useState('twiggy-local-mcp');
  const [tab, setTab] = useState<Tab>('genie');
  const [cart, setCart] = useState<CartView | null>(null);
  const [suggestions, setSuggestions] = useState<SuggestionBundle | null>(null);
  const [ordersRefresh, setOrdersRefresh] = useState(0);
  const [profileModal, setProfileModal] = useState<'profile' | 'mcp' | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);

  const loadWorkspace = async () => {
    const [profileRes, cartRes, sugRes, healthRes] = await Promise.all([
      api.getProfile(),
      api.getCart(),
      api.getSuggestions(),
      api.health(),
    ]);
    setUser(profileRes.user);
    setCart(cartRes.cart);
    setSuggestions(sugRes);
    setProvider(healthRes.genie_provider);
  };

  useEffect(() => {
    const existing = getStoredToken();
    if (!existing) {
      setBooting(false);
      return;
    }
    loadWorkspace()
      .catch(() => setStoredToken(null))
      .finally(() => setBooting(false));
  }, []);

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setStoredToken(null);
    setUser(null);
    setCart(null);
    setProfileModal(null);
  };

  const handleOrderPlaced = (_order: Order) => {
    setOrdersRefresh((k) => k + 1);
    api.getSuggestions().then(setSuggestions).catch(() => {});
  };

  if (booting) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#FAF8F4] text-[13px] text-[#7D7468]">
        Loading Twiggy…
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthed={() => {
          setBooting(true);
          loadWorkspace().finally(() => setBooting(false));
        }}
      />
    );
  }

  const navItems: Array<{ id: Tab; label: string; icon: typeof MessageSquare }> = [
    { id: 'genie', label: 'Genie', icon: MessageSquare },
    { id: 'explore', label: 'Explore', icon: Compass },
    { id: 'orders', label: 'Orders', icon: ReceiptText },
  ];

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#FAF8F4] lg:flex-row">
      {/* Desktop slim nav rail */}
      <nav className="hidden w-[210px] shrink-0 flex-col justify-between border-r border-[#EAE4DA] bg-white p-4 lg:flex">
        <div>
          <div className="px-1">
            <BrandLogo />
          </div>

          <div className="mt-7 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13.5px] font-semibold transition ${
                    active
                      ? 'bg-[#FCECE7] text-[#C83F1E]'
                      : 'text-[#5B5349] hover:bg-[#FAF8F4] hover:text-[#1F1C18]'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 border-t border-[#EFEAE0] pt-3">
          <button
            type="button"
            onClick={() => setProfileModal('mcp')}
            className="flex w-full items-center gap-2 rounded-xl border border-[#EAE4DA] bg-[#FAF8F4] px-3 py-2 text-[12px] font-semibold text-[#4B443B] transition hover:border-[#C7BBA7]"
          >
            <Terminal className="h-3.5 w-3.5 text-[#E24E2A]" />
            Connect MCP
          </button>

          <button
            type="button"
            onClick={() => setProfileModal('profile')}
            className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left transition hover:bg-[#FAF8F4]"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#1F1C18] text-[12px] font-bold text-white">
              {user.name.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12.5px] font-semibold text-[#1F1C18]">{user.name}</div>
              <div className="truncate text-[10.5px] capitalize text-[#7D7468]">
                {user.diet} · {user.city}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="w-full rounded-xl px-3 py-1.5 text-left text-[11.5px] font-medium text-[#7D7468] transition hover:bg-[#FDECE8] hover:text-[#B53118]"
          >
            Sign out / Switch account
          </button>
        </div>
      </nav>

      {/* Mobile top bar */}
      <div className="flex items-center justify-between border-b border-[#EAE4DA] bg-white px-4 py-2.5 lg:hidden">
        <BrandLogo compact />
        <div className="flex items-center gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`rounded-lg p-2 ${tab === item.id ? 'bg-[#FCECE7] text-[#C83F1E]' : 'text-[#5B5349]'}`}
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileCartOpen(true)}
            className="relative rounded-lg p-2 text-[#1F1C18]"
          >
            <ShoppingBag className="h-4 w-4" />
            {cart && cart.item_count > 0 && (
              <span className="absolute top-0.5 right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E24E2A] px-1 text-[9px] font-bold text-white">
                {cart.item_count}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setProfileModal('profile')}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1F1C18] text-[11px] font-bold text-white"
          >
            {user.name.slice(0, 1).toUpperCase()}
          </button>
        </div>
      </div>

      {/* Main view */}
      <main className="min-w-0 flex-1 overflow-hidden">
        {tab === 'genie' && (
          <ChatPanel
            user={user}
            provider={provider}
            suggestions={suggestions}
            onCartUpdate={setCart}
            onOrderPlaced={handleOrderPlaced}
          />
        )}
        {tab === 'explore' && <ExploreView user={user} onCartUpdate={setCart} />}
        {tab === 'orders' && <OrdersView refreshKey={ordersRefresh} />}
      </main>

      {/* Desktop persistent Live Cart panel */}
      <div className="hidden w-[320px] shrink-0 lg:block xl:w-[340px]">
        <CartPanel
          cart={cart}
          user={user}
          onCartChange={setCart}
          onOrderPlaced={(o) => {
            handleOrderPlaced(o);
            setTab('orders');
          }}
        />
      </div>

      {/* Mobile Cart Drawer */}
      {mobileCartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#1F1C18]/40 lg:hidden" onClick={() => setMobileCartOpen(false)}>
          <div className="relative h-full w-full max-w-xs bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setMobileCartOpen(false)}
              className="absolute top-3 right-3 z-10 rounded-lg p-1 text-[#8E8579]"
            >
              <X className="h-4 w-4" />
            </button>
            <CartPanel
              cart={cart}
              user={user}
              onCartChange={setCart}
              onOrderPlaced={(o) => {
                handleOrderPlaced(o);
                setMobileCartOpen(false);
                setTab('orders');
              }}
            />
          </div>
        </div>
      )}

      {/* Profile / MCP modal */}
      {profileModal && (
        <ProfileModal
          user={user}
          initialTab={profileModal}
          onClose={() => setProfileModal(null)}
          onUpdated={(updated) => {
            setUser(updated);
            api.getSuggestions().then(setSuggestions).catch(() => {});
          }}
          onLogout={handleLogout}
        />
      )}
    </div>
  );
}
