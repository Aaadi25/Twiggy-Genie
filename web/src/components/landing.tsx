'use client';
import { ArrowRight, BellRing, MessageCircle, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, useLoad } from '@/lib/api';
import { DRAFT_KEY, SAMPLE_PROMPTS } from '@/lib/prompts';
import type { Meta } from '@/lib/types';
import { EMPTY_PROFILE, ProfileFields, profileBody } from './profile-fields';
import { Button, cx, ErrorNote, Input, Logo } from './ui';

const DEMOS = [
  { name: 'Asha', about: 'Veg, no peanuts', dot: 'bg-emerald-500', email: 'veg@twiggy.demo', password: 'veg-demo-2026' },
  { name: 'Nirav', about: 'Jain, Mumbai', dot: 'bg-amber-500', email: 'jain@twiggy.demo', password: 'jain-demo-2026' },
  { name: 'Kabir', about: 'Non-veg, no shellfish or egg', dot: 'bg-red-500', email: 'nonveg@twiggy.demo', password: 'nonveg-demo-2026' },
];
const POINTS = [
  { icon: MessageCircle, title: 'Just say it', text: 'Dish, mood, budget or time. English or Hinglish.' },
  { icon: ShieldCheck, title: 'Safe by design', text: 'Your diet and allergies are checked in code on every dish.' },
  { icon: BellRing, title: 'You decide', text: 'Nothing is ordered until you see the bill and say yes.' },
];

export function Landing() {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [login, setLogin] = useState({ email: '', password: '' });
  const [form, setForm] = useState(EMPTY_PROFILE);
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const { data: meta } = useLoad<Meta>('/api/meta');

  const enter = async (who: string, body: object) => {
    setBusy(who);
    setError('');
    try {
      await api('/session', { body });
      if (prompt) sessionStorage.setItem(DRAFT_KEY, prompt);
      window.location.assign('/chat');
    } catch (err) {
      setError((err as Error).message);
      setBusy('');
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void enter('form', { mode, ...login, ...(mode === 'signup' && profileBody(form)) });
  };

  return (
    <div className="min-h-dvh bg-gradient-to-br from-navy-950 via-navy-900 to-[#7a2c07]">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-6 lg:grid-cols-[1.15fr_1fr] lg:py-10">
        <section className="text-white">
          <Logo light />
          <h1 className="mt-10 max-w-xl text-4xl leading-[1.1] font-extrabold tracking-tight text-balance sm:text-5xl lg:mt-20">Tell Genie what you feel like eating</h1>
          <p className="mt-4 max-w-lg text-lg text-navy-300">It finds dishes that fit your diet, budget and time, shows you the bill, and orders only after your yes.</p>
          <p className="mt-8 text-sm font-medium">Try one of these</p>
          <div className="mt-3 flex max-w-xl flex-wrap gap-2.5">
            {SAMPLE_PROMPTS.map((p) => (
              <button key={p} type="button" aria-pressed={prompt === p} onClick={() => setPrompt(p === prompt ? '' : p)}
                className={cx('min-h-10 rounded-full px-4 py-2 text-left text-sm ring-1 transition-colors', prompt === p ? 'bg-brand-600 ring-brand-300' : 'bg-white/10 ring-white/20 hover:bg-white/20')}>{p}</button>
            ))}
          </div>
          {prompt && <p className="rise mt-3 text-sm text-brand-300">Good choice. Log in and Genie will start with this.</p>}
          <ul className="mt-12 grid gap-5 sm:grid-cols-3">
            {POINTS.map(({ icon: Icon, title, text }) => (
              <li key={title}><Icon className="size-5 text-brand-300" /><h2 className="mt-2 font-semibold">{title}</h2><p className="mt-1 text-sm text-navy-300">{text}</p></li>
            ))}
          </ul>
        </section>

        <section className="self-center rounded-3xl bg-cream p-5 shadow-2xl sm:p-7">
          <h2 className="text-lg font-bold">Try it with a demo account</h2>
          <div className="mt-3 grid gap-2">
            {DEMOS.map((d) => (
              <button key={d.email} type="button" disabled={Boolean(busy)} onClick={() => enter(d.email, { mode: 'login', email: d.email, password: d.password })}
                className="flex min-h-12 items-center gap-3 rounded-xl bg-white px-4 text-left text-sm ring-1 ring-navy-900/10 transition-colors hover:bg-brand-50 disabled:opacity-60">
                <span className={cx('size-2.5 rounded-full', d.dot)} /><b>{d.name}</b><span className="text-navy-800/75">{d.about}</span>
                <ArrowRight className="ml-auto size-4 shrink-0 text-brand-600" />
              </button>
            ))}
          </div>
          <div className="my-6 border-t border-navy-900/10" />
          <h2 className="text-lg font-bold">{mode === 'login' ? 'Log in' : 'Create an account'}</h2>
          <form onSubmit={submit} className="mt-3 space-y-4">
            <Input title="Email" type="email" required autoComplete="email" value={login.email} onChange={(e) => setLogin({ ...login, email: e.target.value })} />
            <Input title="Password" type="password" required minLength={mode === 'signup' ? 8 : 1} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} hint={mode === 'signup' ? 'At least 8 characters' : undefined} />
            {mode === 'signup' && <ProfileFields form={form} meta={meta} set={(patch) => setForm({ ...form, ...patch })} />}
            {error && <ErrorNote>{error}</ErrorNote>}
            <Button type="submit" busy={busy === 'form'} disabled={Boolean(busy)} className="w-full">{mode === 'login' ? 'Log in' : 'Sign up'}</Button>
          </form>
          <button type="button" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(''); }} className="mt-4 text-sm font-medium text-brand-700 underline underline-offset-4">
            {mode === 'login' ? 'New here? Create an account' : 'Already have an account? Log in'}
          </button>
        </section>
      </div>
    </div>
  );
}
