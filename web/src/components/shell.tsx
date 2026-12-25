'use client';
import { LogOut, MessageCircle, Plus, ReceiptText, Store, UserRound } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { useLoad } from '@/lib/api';
import { cx, Logo } from './ui';

const NAV = [
  { href: '/chat', text: 'Chat', icon: MessageCircle }, { href: '/explore', text: 'Explore', icon: Store },
  { href: '/orders', text: 'Orders', icon: ReceiptText }, { href: '/profile', text: 'Profile', icon: UserRound },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const current = useSearchParams().get('c');
  const { data, reload } = useLoad<{ chats: { id: string; title: string }[] }>('/api/chats');
  useEffect(() => {
    if (current) void reload(); // a new chat got its id
  }, [current, reload]);
  const logout = async () => {
    await fetch('/session', { method: 'DELETE' });
    window.location.assign('/');
  };
  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <aside className="hidden w-64 shrink-0 flex-col bg-navy-900 p-4 text-white md:flex">
        <Link href="/chat"><Logo light /></Link>
        <a href="/chat" className="mt-6 flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-600 text-sm font-semibold transition-colors hover:bg-brand-700">
          <Plus className="size-4" />New chat
        </a>
        <nav className="mt-4 space-y-1">
          {NAV.map(({ href, text, icon: Icon }) => (
            <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}
              className={cx('flex min-h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors', path === href ? 'bg-white/12' : 'text-navy-300 hover:bg-white/8 hover:text-white')}>
              <Icon className="size-4" />{text}
            </Link>
          ))}
        </nav>
        <div className="mt-6 min-h-0 flex-1 overflow-y-auto">
          {Boolean(data?.chats.length) && <h2 className="px-3 pb-1 text-xs font-medium text-navy-300">Recent chats</h2>}
          {data?.chats.map((c) => (
            <a key={c.id} href={`/chat?c=${c.id}`} className={cx('block truncate rounded-lg px-3 py-2 text-sm hover:bg-white/8', c.id === current ? 'bg-white/12' : 'text-navy-300')}>{c.title}</a>
          ))}
        </div>
        <button type="button" onClick={logout} className="mt-3 flex min-h-10 items-center gap-3 rounded-xl px-3 text-sm text-navy-300 hover:bg-white/8 hover:text-white"><LogOut className="size-4" />Log out</button>
      </aside>

      <header className="flex items-center justify-between bg-navy-900 px-4 py-2.5 md:hidden">
        <Link href="/chat"><Logo light /></Link>
        <span className="flex gap-1">
          <a href="/chat" aria-label="New chat" className="grid size-10 place-items-center rounded-xl text-white hover:bg-white/10"><Plus className="size-5" /></a>
          <button type="button" onClick={logout} aria-label="Log out" className="grid size-10 place-items-center rounded-xl text-navy-300 hover:bg-white/10"><LogOut className="size-5" /></button>
        </span>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>

      <nav className="grid grid-cols-4 bg-navy-900 pb-[env(safe-area-inset-bottom)] md:hidden">
        {NAV.map(({ href, text, icon: Icon }) => (
          <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}
            className={cx('flex flex-col items-center gap-0.5 py-2 text-xs', path === href ? 'text-brand-300' : 'text-navy-300')}><Icon className="size-5" />{text}</Link>
        ))}
      </nav>
    </div>
  );
}
