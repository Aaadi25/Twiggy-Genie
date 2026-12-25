'use client';
import { ArrowUp, Mic, RotateCcw, Sparkles, Square, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, streamChat } from '@/lib/api';
import { DRAFT_KEY } from '@/lib/prompts';
import type { Card, ChatMessage, Dish, TraceStep, User } from '@/lib/types';
import { speak, stopSpeaking, useVoice } from '@/lib/voice';
import { CartBar, CartPanel, useCart } from './cart-panel';
import { RestaurantCard } from './food';
import { OrderCard, PreviewCard } from './order';
import { Suggestions } from './suggestions';
import { TracePanel } from './trace';
import { Button, cx, ErrorNote, Loading } from './ui';

/** The model answers in light Markdown: bold text, bullets and line breaks. */
const RichText = ({ text }: { text: string }) => (
  <>{text.split('\n').map((line, i) => {
    const bullet = /^\s*[-*•]\s+/.test(line);
    const parts = line.replace(/^\s*[-*•]\s+/, '').split(/\*\*(.+?)\*\*/g);
    return (
      <span key={i} className={cx('block min-h-[0.6em]', bullet && 'pl-4 -indent-3 before:mr-1.5 before:content-["•"]')}>
        {parts.map((p, j) => (j % 2 ? <strong key={j}>{p}</strong> : p))}
      </span>
    );
  })}</>
);

/** Tools after which the cart may look different. */
const CART_TOOLS = new Set(['add_to_cart', 'preview_order', 'place_order']);

export function Chat({ initialId }: { initialId?: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [loading, setLoading] = useState(Boolean(initialId));
  const [error, setError] = useState<{ text: string; retry?: string }>();
  const [user, setUser] = useState<User>();
  const id = useRef(initialId);
  const sending = useRef(false);
  const [aloud, setAloud] = useState(false);
  const aloudNow = useRef(false);
  const readAloud = (on: boolean) => {
    aloudNow.current = on;
    setAloud(on);
    if (!on) stopSpeaking();
  };
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  /** Length of the chat when the user last edited the cart by hand: a bill shown before that is out of date. */
  const [editedAt, setEditedAt] = useState(-1);
  const cart = useCart(() => setEditedAt(messages.length));
  const { refresh: refreshCart } = cart;

  const send = useCallback(async (text: string) => {
    const message = text.trim();
    if (!message || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    setDraft('');
    const slowTimer = setTimeout(() => setSlow(true), 6000);
    let live: ChatMessage = { role: 'assistant', text: '', trace: [], cards: [] };
    const show = (patch: Partial<ChatMessage>) => {
      live = { ...live, ...patch };
      setMessages((all) => [...all.slice(0, -1), live]);
    };
    setMessages((all) => [...all, { role: 'user', text: message }, live]);
    try {
      let finished = false;
      await streamChat({ message, conversation_id: id.current }, (e) => {
        setSlow(false);
        if (e.type === 'start') {
          if (id.current !== e.conversation_id) {
            id.current = e.conversation_id;
            window.history.replaceState(null, '', `/chat?c=${e.conversation_id}`);
          }
        } else if (e.type === 'tool_start') show({ trace: [...live.trace!, { name: e.name, args: e.args }] });
        else if (e.type === 'tool_end') {
          const step: TraceStep = { name: e.name, ok: e.ok, summary: e.summary, ms: e.ms };
          if (CART_TOOLS.has(e.name)) void refreshCart();
          show({
            trace: [...live.trace!.slice(0, -1), step],
            cards: e.card ? [...live.cards!.filter((c) => c.type !== e.card!.type), e.card] : live.cards,
          });
        } else if (e.type === 'text') show({ text: live.text + e.delta });
        else if (e.type === 'text_reset') show({ text: '' });
        else if (e.type === 'done') {
          finished = true;
          show(e.message);
          if (aloudNow.current) speak(e.message.text);
        } else throw new ApiError(e.error, 500);
      });
      if (!finished) throw new Error('The answer was cut off.');
    } catch (err) {
      setMessages((all) => all.slice(0, -2));
      setError({ text: err instanceof ApiError ? `${err.message} ${err.body.hint}` : (err as Error).message, retry: message });
    }
    clearTimeout(slowTimer);
    setSlow(false);
    setBusy(false);
    sending.current = false;
  }, [refreshCart]);

  useEffect(() => {
    api<{ user: User }>('/api/profile').then((r) => setUser(r.user), () => undefined);
    if (initialId) {
      api<{ messages: ChatMessage[] }>(`/api/chats/${initialId}`)
        .then((r) => setMessages(r.messages), (err: Error) => setError({ text: err.message }))
        .finally(() => setLoading(false));
      return;
    }
    const waiting = sessionStorage.getItem(DRAFT_KEY);
    sessionStorage.removeItem(DRAFT_KEY);
    if (waiting) void send(waiting);
  }, [initialId, send]);

  useEffect(() => { void end.current?.scrollIntoView({ block: 'end' }); }, [messages, error]);

  const voice = useVoice((text, final) => {
    if (!final || sending.current) return setDraft(text);
    readAloud(true); // whoever speaks probably wants to listen too
    void send(text);
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(draft);
  };
  const pick = (d: Dish, restaurant: string) => void send(`Add ${d.name} (₹${d.price}) from ${restaurant}`);

  const renderCard = (card: Card, isLast: boolean) => {
    if (card.type === 'preview') {
      return <PreviewCard key="preview" preview={card.data} active={isLast && !busy && !cart.saving && editedAt !== messages.length} onYes={() => void send('yes')} onChange={() => input.current?.focus()} />;
    }
    if (card.type === 'order') return <OrderCard key="order" order={card.data} />;
    if (card.type !== 'restaurants') return null;
    return (
      <div key="restaurants" className="grid gap-3 sm:grid-cols-2">
        {card.data.restaurants.slice(0, 4).map((r) => (
          <RestaurantCard key={r.id} r={r} dishes={r.matching_dishes.slice(0, 2)} onPick={isLast && !busy ? (d) => pick(d, r.name) : undefined} />
        ))}
      </div>
    );
  };

  const cartProps = { state: cart, busy, onReview: () => void send('Show me the bill for my cart') };
  return (
    <div className="flex min-h-full">
      <div className="mx-auto flex min-w-0 max-w-3xl flex-1 flex-col px-4">
        <div className="flex-1 space-y-5 py-6">
          {loading && <Loading text="Opening the chat" />}
          {!loading && !messages.length && (
            <div className="rise pt-[4vh] text-center">
              <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-soft"><Sparkles className="size-7" /></span>
              <h1 className="mt-5 text-3xl font-bold tracking-tight">{user ? `Hi ${user.name.split(' ')[0]}, what are you craving?` : 'What are you craving?'}</h1>
              {user && <p className="mt-2 text-navy-800/75">Delivering to {user.address}, {user.city}</p>}
              <Suggestions onPick={(p) => void send(p)} />
            </div>
          )}
          {messages.map((m, i) => {
            const isLast = i === messages.length - 1;
            if (m.role === 'user') {
              return <div key={i} className="rise ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-[15px] whitespace-pre-wrap text-white shadow-soft">{m.text}</div>;
            }
            const working = isLast && busy;
            return (
              <div key={i} className="rise space-y-3">
                <TracePanel steps={m.trace ?? []} live={working} />
                {!(m.cards ?? []).some((c) => c.type === 'preview' || c.type === 'order')
                  ? m.cards?.map((c) => renderCard(c, isLast))
                  : null}
                {(m.text || working) && (
                  <div aria-live="polite" className="w-fit max-w-[90%] rounded-2xl rounded-bl-md bg-white px-4 py-2.5 text-[15px] leading-relaxed shadow-soft ring-1 ring-navy-900/5">
                    {m.text ? <RichText text={m.text} /> : <span className="text-navy-800/65">{slow ? 'Still working. The free server may be waking up.' : 'Genie is thinking'}</span>}
                  </div>
                )}
                {m.cards?.filter((c) => c.type === 'preview' || c.type === 'order').map((c) => renderCard(c, isLast))}
              </div>
            );
          })}
          {error && (
            <div className="flex flex-wrap items-center gap-3"><ErrorNote>{error.text}</ErrorNote>
              {error.retry && <Button kind="plain" icon={RotateCcw} onClick={() => void send(error.retry!)}>Try again</Button>}</div>
          )}
          <div ref={end} />
        </div>
        <form onSubmit={submit} className="sticky bottom-0 bg-gradient-to-t from-cream from-75% to-transparent pt-4 pb-4">
          <CartBar {...cartProps} />
          {voice.problem && <div className="mb-2"><ErrorNote>{voice.problem}</ErrorNote></div>}
          <div className="flex items-end gap-2 rounded-2xl bg-white p-2 shadow-soft ring-1 ring-navy-900/10 focus-within:ring-2 focus-within:ring-brand-500">
            <textarea ref={input} rows={1} maxLength={500} value={draft} aria-label="Message to Genie" placeholder={voice.listening ? 'Listening' : 'Ask for a dish, a budget or a change'}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e); }}
              className="field-sizing-content max-h-32 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-base outline-none" />
            <button type="button" aria-pressed={aloud} onClick={() => readAloud(!aloud)} aria-label="Read answers aloud" title="Read answers aloud"
              className={cx('grid size-10 shrink-0 place-items-center rounded-xl transition-colors', aloud ? 'bg-navy-900 text-white' : 'text-navy-800 hover:bg-navy-900/5')}>
              {aloud ? <Volume2 className="size-5" /> : <VolumeX className="size-5" />}</button>
            {voice.canListen && (
              <button type="button" aria-pressed={voice.listening} onClick={voice.toggle} disabled={busy} aria-label={voice.listening ? 'Stop listening' : 'Speak'} title={voice.listening ? 'Stop listening' : 'Speak'}
                className={cx('grid size-10 shrink-0 place-items-center rounded-xl transition-colors disabled:opacity-40', voice.listening ? 'animate-pulse bg-red-600 text-white' : 'text-navy-800 hover:bg-navy-900/5')}>
                {voice.listening ? <Square className="size-4" /> : <Mic className="size-5" />}</button>
            )}
            <button type="submit" disabled={busy || !draft.trim()} aria-label="Send"
              className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-600 text-white transition-colors hover:bg-brand-700 disabled:opacity-40"><ArrowUp className="size-5" /></button>
          </div>
        </form>
      </div>
      <CartPanel {...cartProps} />
    </div>
  );
}
