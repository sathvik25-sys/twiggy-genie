import { useState } from 'react';
import { X, Copy, Check, ShieldCheck, Terminal, User } from 'lucide-react';
import type { DietType, UserProfile } from '@shared/types';
import { api, getStoredToken } from '../lib/api';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];
const ALLERGENS = ['peanut', 'dairy', 'gluten', 'soy', 'tree_nut', 'egg', 'shellfish'];
const DIETS: Array<{ value: DietType; label: string }> = [
  { value: 'veg', label: 'Vegetarian' },
  { value: 'jain', label: 'Jain' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'nonveg', label: 'Non-veg' },
];

export function ProfileModal({
  user,
  onClose,
  onUpdated,
  onLogout,
  initialTab = 'profile',
}: {
  user: UserProfile;
  onClose: () => void;
  onUpdated: (user: UserProfile) => void;
  onLogout: () => void;
  initialTab?: 'profile' | 'mcp';
}) {
  const [tab, setTab] = useState<'profile' | 'mcp'>(initialTab);
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone ?? '');
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(String(user.default_budget));
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    try {
      const res = await api.updateProfile({
        name,
        phone: phone.trim() || null,
        city,
        address,
        diet,
        allergens,
        default_budget: Math.max(100, Number(budget) || 500),
      });
      onUpdated(res.user);
      setSavedMsg('Profile & guardrails updated.');
    } finally {
      setSaving(false);
    }
  };

  const token = getStoredToken() ?? '<YOUR_BEARER_TOKEN>';
  const mcpUrl = `${window.location.origin}/mcp`;
  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      },
    },
    null,
    2,
  );

  const copySnippet = async () => {
    await navigator.clipboard.writeText(mcpSnippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F1C18]/45 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-lg animate-slide-up overflow-hidden rounded-2xl border border-[#E7E0D4] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#EFEAE0] px-5 py-4">
          <div className="flex gap-1 rounded-xl bg-[#F4EFE6] p-1">
            <button
              type="button"
              onClick={() => setTab('profile')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition ${
                tab === 'profile' ? 'bg-white text-[#1F1C18] shadow-xs' : 'text-[#6D655B]'
              }`}
            >
              <User className="h-3.5 w-3.5" /> Profile & safety
            </button>
            <button
              type="button"
              onClick={() => setTab('mcp')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition ${
                tab === 'mcp' ? 'bg-white text-[#1F1C18] shadow-xs' : 'text-[#6D655B]'
              }`}
            >
              <Terminal className="h-3.5 w-3.5" /> Connect MCP
            </button>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-[#8E8579] hover:bg-[#FAF8F4]">
            <X className="h-4 w-4" />
          </button>
        </div>

        {tab === 'profile' ? (
          <form onSubmit={handleSave} className="space-y-4 p-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="text-[11.5px] font-semibold text-[#5B5349]">Name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3 py-2 text-[13px] outline-none focus:border-[#E24E2A] focus:bg-white"
                />
              </label>
              <label className="block">
                <span className="text-[11.5px] font-semibold text-[#5B5349]">City</span>
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3 py-2 text-[13px] outline-none focus:border-[#E24E2A] focus:bg-white"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="text-[11.5px] font-semibold text-[#5B5349]">Mobile number (for OTP)</span>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 9876543210"
                  className="mt-1 w-full rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3 py-2 text-[13px] outline-none focus:border-[#E24E2A] focus:bg-white"
                />
              </label>
              <label className="block">
                <span className="text-[11.5px] font-semibold text-[#5B5349]">Delivery address</span>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3 py-2 text-[13px] outline-none focus:border-[#E24E2A] focus:bg-white"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="text-[11.5px] font-semibold text-[#5B5349]">Diet guardrail</span>
                <select
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as DietType)}
                  className="mt-1 w-full rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3 py-2 text-[13px] outline-none focus:border-[#E24E2A] focus:bg-white"
                >
                  {DIETS.map((d) => (
                    <option key={d.value} value={d.value}>{d.label}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[11.5px] font-semibold text-[#5B5349]">Default budget (₹)</span>
                <input
                  type="number"
                  min={100}
                  max={20000}
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#E2DAD0] bg-[#FAF8F4] px-3 py-2 text-[13px] outline-none focus:border-[#E24E2A] focus:bg-white"
                />
              </label>
            </div>

            <div>
              <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#5B5349]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#1B7A4E]" /> Blocked allergens (enforced in code)
              </span>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {ALLERGENS.map((a) => {
                  const active = allergens.includes(a);
                  return (
                    <button
                      key={a}
                      type="button"
                      onClick={() => toggleAllergen(a)}
                      className={`rounded-full border px-3 py-1 text-[12px] font-medium capitalize transition ${
                        active
                          ? 'border-[#C83F1E] bg-[#FCECE7] text-[#A82C15]'
                          : 'border-[#E2DAD0] bg-[#FAF8F4] text-[#5B5349] hover:border-[#C7BBA7]'
                      }`}
                    >
                      {active ? `No ${a.replace('_', ' ')}` : a.replace('_', ' ')}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-[#EAE4DA] bg-[#FAF8F4] px-3 py-2.5 text-[11.5px] text-[#5B5349]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#1F1C18]">Saved account (persisted in SQLite)</span>
                <span className="font-mono text-[10px] text-[#8E8579]">{user.id}</span>
              </div>
              <div className="mt-1 truncate text-[#6D655B]">
                Email: <strong className="text-[#1F1C18]">{user.email}</strong>
                {' · '}Joined {new Date(user.created_at).toLocaleDateString()}
              </div>
            </div>

            {savedMsg && <p className="text-[12px] font-medium text-[#1B7A4E]">{savedMsg}</p>}

            <div className="flex items-center justify-between border-t border-[#F0EBE2] pt-3">
              <button
                type="button"
                onClick={onLogout}
                className="text-[12.5px] font-medium text-[#8E8579] hover:text-[#B53118]"
              >
                Sign out
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-[#DFD7C8] px-4 py-2 text-[12.5px] font-medium text-[#5B5349]"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-[#E24E2A] px-4 py-2 text-[12.5px] font-semibold text-white hover:bg-[#C83F1E] disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="space-y-3 p-5">
            <p className="text-[12.5px] leading-relaxed text-[#5B5349]">
              Connect Claude Desktop, Cursor, or MCP Inspector to Twiggy’s remote Streamable HTTP endpoint using your personal bearer token. All 8 tools enforce your diet & allergen guardrails on the server.
            </p>
            <div className="relative">
              <pre className="max-h-56 overflow-auto rounded-xl border border-[#EAE4DA] bg-[#1F1C18] p-3.5 font-mono text-[11px] leading-relaxed text-[#F5EFE6]">
                {mcpSnippet}
              </pre>
              <button
                type="button"
                onClick={copySnippet}
                className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur hover:bg-white/25"
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="rounded-xl bg-[#FAF8F4] p-3 text-[11.5px] text-[#5B5349]">
              <div className="font-semibold text-[#1F1C18]">Eval / test token endpoint</div>
              <code className="mt-1 block font-mono text-[10.5px] text-[#6D655B]">
                POST {window.location.origin}/api/eval/token
              </code>
              <code className="mt-0.5 block font-mono text-[10.5px] text-[#6D655B]">
                {'{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'}
              </code>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
