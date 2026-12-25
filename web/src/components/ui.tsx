'use client';
import { Loader2, type LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode, SelectHTMLAttributes, InputHTMLAttributes } from 'react';

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
export const label = (s: string) => s.replaceAll('_', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

export function Logo({ light }: { light?: boolean }) {
  return (
    <span className={cx('flex items-center gap-2.5 text-lg font-bold tracking-tight', light ? 'text-white' : 'text-navy-900')}>
      <svg viewBox="0 0 32 32" className="size-8" aria-hidden="true">
        <rect width="32" height="32" rx="9" className="fill-brand-500" />
        <path d="M7 15h18a9 9 0 0 1-18 0Z" fill="#fff" /><path d="M16 12c-3-2 1-4-1-7 4 1 4 5 1 7Z" fill="#fff" />
      </svg>
      Twiggy Genie
    </span>
  );
}

const BUTTON = {
  primary: 'bg-brand-600 text-white shadow-soft hover:bg-brand-700',
  soft: 'bg-brand-50 text-brand-700 ring-1 ring-brand-100 hover:bg-brand-100',
  plain: 'text-navy-800 ring-1 ring-navy-900/15 hover:bg-navy-900/5',
  danger: 'text-red-700 ring-1 ring-red-200 hover:bg-red-50',
};
export function Button({ kind = 'primary', icon: Icon, busy, className, children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { kind?: keyof typeof BUTTON; icon?: LucideIcon; busy?: boolean }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy}
      className={cx('inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors disabled:opacity-60', BUTTON[kind], className)}>
      {busy ? <Loader2 className="size-4 animate-spin" /> : Icon && <Icon className="size-4" />}
      {children}
    </button>
  );
}

export const Panel = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cx('rounded-2xl bg-[#fffdfb] p-4 shadow-soft ring-1 ring-navy-900/5', className)}>{children}</div>
);

const TONE = {
  green: 'bg-emerald-50 text-emerald-800 ring-emerald-200', red: 'bg-red-50 text-red-800 ring-red-200',
  amber: 'bg-amber-50 text-amber-900 ring-amber-200', blue: 'bg-sky-50 text-sky-900 ring-sky-200',
  orange: 'bg-brand-50 text-brand-700 ring-brand-100', grey: 'bg-navy-900/5 text-navy-800 ring-navy-900/10',
};
export const Tag = ({ tone = 'grey', icon: Icon, children }: { tone?: keyof typeof TONE; icon?: LucideIcon; children: ReactNode }) => (
  <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1', TONE[tone])}>
    {Icon && <Icon className="size-3" />}{children}
  </span>
);

const FIELD = 'w-full min-h-11 rounded-xl bg-white px-3 text-base ring-1 ring-navy-900/15 placeholder:text-navy-800/45 focus:outline-2 focus:outline-brand-500 sm:text-sm';
export const Input = ({ title, hint, ...rest }: InputHTMLAttributes<HTMLInputElement> & { title: string; hint?: string }) => (
  <label className="block text-sm font-medium">
    <span className="mb-1.5 block">{title}</span>
    <input {...rest} className={FIELD} />
    {hint && <span className="mt-1 block text-xs font-normal text-navy-800/70">{hint}</span>}
  </label>
);
export const Select = ({ title, options, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { title: string; options: [string, string][] }) => (
  <label className="block text-sm font-medium">
    <span className="mb-1.5 block">{title}</span>
    <select {...rest} className={FIELD}>{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>
  </label>
);

export const Chip = ({ on, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { on?: boolean }) => (
  <button type="button" aria-pressed={on} {...rest}
    className={cx('min-h-9 rounded-full px-3.5 text-sm font-medium ring-1 transition-colors',
      on ? 'bg-navy-900 text-white ring-navy-900' : 'bg-white text-navy-800 ring-navy-900/15 hover:bg-brand-50')} />
);

export const ErrorNote = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200">{children}</p>
);
export const Loading = ({ text = 'Loading' }: { text?: string }) => (
  <p className="flex items-center gap-2 p-6 text-sm text-navy-800/70"><Loader2 className="size-4 animate-spin" />{text}</p>
);
export const PageTitle = ({ title, children }: { title: string; children?: ReactNode }) => (
  <header className="mb-5"><h1 className="text-2xl font-bold tracking-tight">{title}</h1>
    {children && <p className="mt-1 text-sm text-navy-800/75">{children}</p>}</header>
);
