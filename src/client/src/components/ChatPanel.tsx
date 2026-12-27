import { useEffect, useRef, useState } from 'react';
import {
  Send,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  RotateCcw,
  Sparkles,
  ShieldAlert,
  ShieldCheck,
  Clock,
  CheckCircle2,
  HelpCircle,
  AlertTriangle,
  History,
} from 'lucide-react';
import type {
  AgentStopReason,
  CartView,
  ChatMessage,
  Order,
  SuggestionBundle,
  ToolTraceEntry,
  UserProfile,
} from '@shared/types';
import { api, shrinkPhoto } from '../lib/api';
import { ToolTrace } from './ToolTrace';
import { OrderTracker } from './OrderTracker';
import { VegMark, SpiceDots, renderInlineMarkdown } from './BrandLogo';

const STOP_BADGE: Record<AgentStopReason, { label: string; cls: string; icon: typeof CheckCircle2 }> = {
  AWAITING_CLARIFICATION: {
    label: 'Asking 1 question · paused',
    cls: 'bg-[#EEF4FC] text-[#285A9B] border-[#D4E3F6]',
    icon: HelpCircle,
  },
  AWAITING_CONFIRMATION: {
    label: 'Waiting for your confirmation',
    cls: 'bg-[#FFF5EC] text-[#B84A14] border-[#F6DAC4]',
    icon: ShieldCheck,
  },
  AWAITING_HIGH_VALUE_CONFIRMATION: {
    label: 'High-value check (>₹2,000) · paused',
    cls: 'bg-[#FFF8E8] text-[#9A5B09] border-[#F0D39A]',
    icon: AlertTriangle,
  },
  ORDER_PLACED: {
    label: 'Order placed · tracking live',
    cls: 'bg-[#E8F5EE] text-[#1B7A4E] border-[#C9E8D7]',
    icon: CheckCircle2,
  },
  ORDER_CANCELLED: {
    label: 'Order cancelled',
    cls: 'bg-[#FDECE8] text-[#B53118] border-[#F3C9C0]',
    icon: ShieldAlert,
  },
  REFUSED_SAFETY: {
    label: 'Blocked by safety guardrail',
    cls: 'bg-[#FDECE8] text-[#B53118] border-[#F3C9C0]',
    icon: ShieldAlert,
  },
  SHOWING_OPTIONS: {
    label: 'Showing safe options',
    cls: 'bg-[#F4F0E8] text-[#5B5349] border-[#E4DDD1]',
    icon: Sparkles,
  },
  INFO_ANSWERED: {
    label: 'Done',
    cls: 'bg-[#F4F0E8] text-[#5B5349] border-[#E4DDD1]',
    icon: CheckCircle2,
  },
  MAX_STEPS_REACHED: {
    label: 'Step limit reached · paused',
    cls: 'bg-[#FFF8E8] text-[#9A5B09] border-[#F0D39A]',
    icon: AlertTriangle,
  },
  ERROR: {
    label: 'Needs attention',
    cls: 'bg-[#FDECE8] text-[#B53118] border-[#F3C9C0]',
    icon: AlertTriangle,
  },
};

export function ChatPanel({
  user,
  provider,
  suggestions,
  onCartUpdate,
  onOrderPlaced,
}: {
  user: UserProfile;
  provider: string;
  suggestions: SuggestionBundle | null;
  onCartUpdate: (cart: CartView) => void;
  onOrderPlaced: (order: Order) => void;
}) {
  const [sessionId, setSessionId] = useState<string | undefined>();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [liveTraces, setLiveTraces] = useState<ToolTraceEntry[]>([]);
  const [liveText, setLiveText] = useState('');
  const [voiceOut, setVoiceOut] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    api.getChatSession().then((res) => {
      setSessionId(res.session_id);
      setMessages(res.messages);
    }).catch(() => {});
  }, [user.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveText, liveTraces]);

  const speak = (text: string) => {
    if (!voiceOut || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const cleaned = text.replace(/\*\*|_|`/g, '').replace(/\n+/g, '. ');
      const u = new SpeechSynthesisUtterance(cleaned.slice(0, 320));
      u.lang = 'en-IN';
      window.speechSynthesis.speak(u);
    } catch {
      // ignore speech errors
    }
  };

  const attachProof = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { order_id } = await api.uploadRefundProof(await shrinkPhoto(file));
      await sendMessage(`I attached a photo for my refund on ${order_id}`);
    } catch (err) {
      alert((err as Error).message || 'Could not upload that photo.');
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;

    setInput('');
    setSending(true);
    setLiveTraces([]);
    setLiveText('');

    const optimisticUser: ChatMessage = {
      id: `local_${Date.now()}`,
      role: 'user',
      content: text,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      await api.streamChat(
        { message: text, session_id: sessionId },
        {
          onTrace: (t) => setLiveTraces((prev) => [...prev, t]),
          onToken: (delta) => setLiveText((prev) => prev + delta),
          onDone: (data) => {
            setSessionId(data.session_id);
            setMessages((prev) => [...prev, data.message]);
            setLiveTraces([]);
            setLiveText('');
            onCartUpdate(data.cart);
            if (data.message.order && data.message.stop_reason === 'ORDER_PLACED') {
              onOrderPlaced(data.message.order);
            }
            speak(data.message.content);
          },
          onError: (err) => {
            setMessages((prev) => [
              ...prev,
              {
                id: `err_${Date.now()}`,
                role: 'assistant',
                content: `Sorry, something went wrong: ${err}`,
                created_at: new Date().toISOString(),
                stop_reason: 'ERROR',
              },
            ]);
            setLiveTraces([]);
            setLiveText('');
          },
        },
      );
    } finally {
      setSending(false);
    }
  };

  const handleReset = async () => {
    const res = await api.resetChat();
    setSessionId(res.session_id);
    setMessages([]);
    setLiveTraces([]);
    setLiveText('');
  };

  const toggleVoiceInput = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onend: () => void;
        onerror: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onend: () => void;
        onerror: () => void;
        start: () => void;
        stop: () => void;
      };
    };
    const Rec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Rec) {
      setInput('order something spicy under 300 in 30 minutes');
      return;
    }
    const rec = new Rec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript ?? '';
      if (transcript) {
        setInput(transcript);
      }
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleQuickAddDish = async (dishId: string, dishName: string) => {
    try {
      const res = await api.addToCart(dishId, 1, true);
      onCartUpdate(res.cart);
      await sendMessage(`preview order for ${dishName}`);
    } catch {
      await sendMessage(`order ${dishName}`);
    }
  };

  const starterChips = [
    'Order something spicy under ₹300 in 30 min',
    'Kuch mild veg dikhao under ₹350',
    user.allergens.includes('peanut') ? 'Order Lemon Rice with peanuts' : 'Order prawn curry',
    'Something nice',
    'Order 10 paneer biryanis for the office',
  ];

  const isLocal = provider.includes('local');

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#FAF8F4]">
      {/* Header */}
      <header className="flex items-center justify-between border-b border-[#EAE4DA] bg-white/85 px-5 py-3 backdrop-blur">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-[15px] font-bold text-[#1F1C18]">Genie</h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-[#EAE4DA] bg-[#FAF8F4] px-2 py-0.5 font-mono text-[10px] text-[#6D655B]">
              <span className={`h-1.5 w-1.5 rounded-full ${isLocal ? 'bg-[#1B7A4E]' : 'bg-[#E24E2A]'}`} />
              {isLocal ? 'MCP planner' : provider}
            </span>
          </div>
          <p className="truncate text-[11.5px] text-[#7D7468]">
            {user.city} · {user.diet}
            {user.allergens.length > 0 ? ` · blocks ${user.allergens.join(', ')}` : ''} · budget ₹{user.default_budget}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setVoiceOut((v) => !v)}
            title={voiceOut ? 'Mute spoken replies' : 'Read replies aloud'}
            className={`flex h-8 w-8 items-center justify-center rounded-lg border transition ${
              voiceOut
                ? 'border-[#E24E2A]/30 bg-[#FCECE7] text-[#C83F1E]'
                : 'border-[#E6DFD3] bg-white text-[#6D655B] hover:bg-[#FAF8F4]'
            }`}
          >
            {voiceOut ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={handleReset}
            title="Start new conversation"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E6DFD3] bg-white px-2.5 text-[12px] font-medium text-[#5B5349] transition hover:bg-[#FAF8F4]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">New chat</span>
          </button>
        </div>
      </header>

      {/* Messages area */}
      <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto max-w-2xl space-y-5">
          {messages.length === 0 && !sending && (
            <div className="animate-slide-up py-4">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#FCECE7] px-3 py-1 text-[11px] font-semibold text-[#C83F1E]">
                <Sparkles className="h-3 w-3" />
                {suggestions?.label || 'Ready to order'}
              </div>
              <h2 className="font-display mt-3 text-[28px] leading-tight font-semibold tracking-tight text-[#1F1C18] sm:text-[32px]">
                {suggestions?.greeting || 'What sounds good right now?'}
              </h2>
              <p className="mt-1.5 text-[13.5px] text-[#6D655B]">
                Order in English or Hinglish. Genie uses Twiggy’s live MCP tools, blocks allergens & diet conflicts in code, and always pauses for your confirmation.
              </p>

              {/* G2: Usual order memory */}
              {suggestions?.usual_order && (
                <button
                  type="button"
                  onClick={() => {
                    const first = suggestions.usual_order!.items[0];
                    if (first) handleQuickAddDish(first.dish_id, first.dish_name);
                  }}
                  className="mt-5 flex w-full items-center justify-between gap-3 rounded-2xl border border-[#E6DFD3] bg-white p-3.5 text-left transition hover:border-[#E24E2A]/40 hover:shadow-xs"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FFF3DC] text-[#9A5B09]">
                      <History className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-[#9A5B09]">
                        Your usual · {suggestions.usual_order.restaurant_name}
                      </div>
                      <div className="text-[13.5px] font-semibold text-[#1F1C18]">
                        {suggestions.usual_order.items.map((i) => `${i.quantity}× ${i.dish_name}`).join(', ')}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-xl bg-[#FAF8F4] px-3 py-1.5 text-[12px] font-semibold text-[#1F1C18]">
                    Preview ₹{suggestions.usual_order.total}
                  </span>
                </button>
              )}

              {/* Time-of-day safe picks */}
              {suggestions && suggestions.picks.length > 0 && (
                <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {suggestions.picks.map((p) => (
                    <button
                      key={p.dish.id}
                      type="button"
                      onClick={() => handleQuickAddDish(p.dish.id, p.dish.name)}
                      className="group rounded-2xl border border-[#EAE4DA] bg-white p-3.5 text-left transition hover:border-[#E24E2A]/40 hover:shadow-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <VegMark vegType={p.dish.veg_type} jain={p.dish.jain_friendly} />
                        <span className="inline-flex items-center gap-1 text-[11px] text-[#7D7468]">
                          <Clock className="h-3 w-3" /> {p.dish.eta_minutes}m
                        </span>
                      </div>
                      <div className="mt-2 truncate text-[13.5px] font-semibold text-[#1F1C18] group-hover:text-[#C83F1E]">
                        {p.dish.name}
                      </div>
                      <div className="mt-0.5 truncate text-[11.5px] text-[#7D7468]">{p.restaurant.name}</div>
                      <div className="mt-2 flex items-center justify-between">
                        <span className="text-[13px] font-bold text-[#1F1C18]">₹{p.dish.price}</span>
                        <SpiceDots level={p.dish.spice_level} />
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {/* Try-it prompts */}
              <div className="mt-5">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#8E8579]">
                  Try asking Genie
                </div>
                <div className="flex flex-wrap gap-2">
                  {starterChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => sendMessage(chip)}
                      className="rounded-full border border-[#E2DAD0] bg-white px-3.5 py-1.5 text-[12px] font-medium text-[#3C352E] transition hover:border-[#E24E2A] hover:text-[#C83F1E]"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end animate-slide-up">
                  <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-[#1F1C18] px-4 py-2.5 text-[13.5px] leading-relaxed text-white shadow-xs">
                    {msg.content}
                  </div>
                </div>
              );
            }

            const badge = msg.stop_reason ? STOP_BADGE[msg.stop_reason] : null;
            const BadgeIcon = badge?.icon;

            return (
              <div key={msg.id} className="animate-slide-up">
                <div className="max-w-[92%]">
                  {msg.tool_traces && msg.tool_traces.length > 0 && <ToolTrace traces={msg.tool_traces} />}

                  <div className="rounded-2xl rounded-tl-sm border border-[#EAE4DA] bg-white px-4 py-3.5 shadow-xs">
                    {badge && BadgeIcon && (
                      <div className="mb-2">
                        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${badge.cls}`}>
                          <BadgeIcon className="h-3 w-3" />
                          {badge.label}
                        </span>
                      </div>
                    )}

                    <div className="space-y-1.5 text-[13.5px] leading-relaxed text-[#2C2721]">
                      {msg.content.split('\n').map((line, i) => {
                        const trimmed = line.trim();
                        if (!trimmed) return <div key={i} className="h-1" />;
                        if (trimmed.startsWith('- ')) {
                          return (
                            <div key={i} className="flex items-start gap-2 pl-1">
                              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#E24E2A]" />
                              <span>{renderInlineMarkdown(trimmed.slice(2))}</span>
                            </div>
                          );
                        }
                        if (trimmed.startsWith('> ')) {
                          return (
                            <div
                              key={i}
                              className="rounded-lg border-l-2 border-[#C83F1E] bg-[#FFF4F1] px-3 py-1.5 text-[12px] text-[#8E2A14]"
                            >
                              {renderInlineMarkdown(trimmed.slice(2))}
                            </div>
                          );
                        }
                        return <p key={i}>{renderInlineMarkdown(trimmed)}</p>;
                      })}
                    </div>

                    {/* Inline Order Preview card */}
                    {msg.preview && (
                      <div className="mt-3 rounded-xl border border-[#F0D9CE] bg-[#FFF8F5] p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold uppercase tracking-wide text-[#C83F1E]">
                            {msg.preview.requires_high_value_confirmation ? 'High-value preview (>₹2,000)' : 'Order preview'}
                          </span>
                          <span className="font-mono text-[#7D7468]">{msg.preview.confirmation_id}</span>
                        </div>
                        <div className="mt-1.5 text-[13px] font-semibold text-[#1F1C18]">
                          {msg.preview.restaurant_name} · ₹{msg.preview.total} · ~{msg.preview.eta_minutes}m
                        </div>
                        <div className="mt-1 text-[11.5px] text-[#6D655B]">
                          {msg.preview.items.map((i) => `${i.quantity}× ${i.dish_name}`).join(', ')}
                        </div>
                      </div>
                    )}

                    {/* Inline live SSE Order Tracker */}
                    {msg.order && (
                      <div className="mt-3">
                        <OrderTracker order={msg.order} compact onOrderUpdated={onOrderPlaced} />
                      </div>
                    )}

                    {/* Quick reply chips */}
                    {msg.quick_replies && msg.quick_replies.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5 pt-1">
                        {msg.quick_replies.map((q) => (
                          <button
                            key={q}
                            type="button"
                            disabled={sending}
                            onClick={() => sendMessage(q)}
                            className={`rounded-full border px-3 py-1 text-[11.5px] font-semibold transition disabled:opacity-50 ${
                              q.toLowerCase().startsWith('yes')
                                ? 'border-[#E24E2A] bg-[#E24E2A] text-white hover:bg-[#C83F1E]'
                                : 'border-[#E2DAD0] bg-[#FAF8F4] text-[#3C352E] hover:border-[#C7BBA7] hover:bg-white'
                            }`}
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {sending && (
            <div className="animate-slide-up max-w-[92%]">
              {liveTraces.length > 0 && <ToolTrace traces={liveTraces} streaming />}
              <div className="rounded-2xl rounded-tl-sm border border-[#EAE4DA] bg-white px-4 py-3 text-[13.5px] text-[#2C2721] shadow-xs">
                {liveText ? (
                  <span>{renderInlineMarkdown(liveText)}</span>
                ) : (
                  <div className="flex items-center gap-2 text-[12.5px] text-[#8E8579]">
                    <span className="h-2 w-2 animate-pulse-soft rounded-full bg-[#E24E2A]" />
                    Checking safe options via MCP…
                  </div>
                )}
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Composer */}
      <div className="border-t border-[#EAE4DA] bg-white px-4 py-3 sm:px-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="mx-auto flex max-w-2xl items-center gap-2 rounded-2xl border border-[#DFD7C8] bg-[#FAF8F4] p-1.5 pl-3.5 transition focus-within:border-[#E24E2A] focus-within:bg-white"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask Genie — e.g. spicy veg under ₹300 in 30 min, no peanuts…"
            className="min-w-0 flex-1 bg-transparent py-1.5 text-[13.5px] text-[#1F1C18] placeholder-[#958C7F] outline-none"
          />
          <label
            title="Attach a photo for a refund"
            className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-[#6D655B] hover:bg-[#EFEAE0]"
          >
            📷
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                void attachProof(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          <button
            type="button"
            onClick={toggleVoiceInput}
            title={listening ? 'Stop voice input' : 'Voice ordering'}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition ${
              listening
                ? 'bg-[#E24E2A] text-white animate-pulse'
                : 'text-[#6D655B] hover:bg-[#EFEAE0] hover:text-[#1F1C18]'
            }`}
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          <button
            type="submit"
            disabled={!input.trim() || sending}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E24E2A] text-white transition hover:bg-[#C83F1E] disabled:opacity-40"
            aria-label="Send message"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
