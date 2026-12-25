'use client';
import { Ban, ChevronDown, ClipboardCheck, Eye, ListOrdered, Loader2, PackageCheck, Search, ShoppingCart, Truck, UtensilsCrossed, Wrench, type LucideIcon } from 'lucide-react';
import type { TraceStep } from '@/lib/types';
import { cx } from './ui';

const ICONS: Record<string, LucideIcon> = {
  search_restaurants: Search, get_menu: UtensilsCrossed, add_to_cart: ShoppingCart, view_cart: Eye, preview_order: ClipboardCheck,
  place_order: PackageCheck, track_order: Truck, cancel_order: Ban,
};

/** What Genie really did, in plain words, with the tool names for people who want them. */
export function TracePanel({ steps, live }: { steps: TraceStep[]; live?: boolean }) {
  if (!steps.length) return null;
  return (
    <details open={live || undefined} className="group max-w-xl rounded-xl bg-navy-900 text-white shadow-soft">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-3 text-xs font-medium [&::-webkit-details-marker]:hidden">
        <ListOrdered className="size-3.5 text-brand-300" />
        {live ? 'Working on it' : `${steps.length} ${steps.length === 1 ? 'step' : 'steps'} taken`}
        <ChevronDown className="ml-auto size-4 text-navy-300 transition-transform group-open:rotate-180" />
      </summary>
      <ol className="space-y-2.5 border-t border-white/10 px-3 py-3">
        {steps.map((s, i) => {
          const Icon = ICONS[s.name] ?? Wrench;
          const running = s.ok === undefined;
          return (
            <li key={i} className="flex items-start gap-2.5 text-xs">
              <span className={cx('grid size-6 shrink-0 place-items-center rounded-lg', running ? 'bg-white/10' : s.ok ? 'bg-emerald-600' : 'bg-red-600')}>
                {running ? <Loader2 className="size-3.5 animate-spin" /> : <Icon className="size-3.5" />}
              </span>
              <span className="min-w-0 flex-1 pt-1">
                <span className="block leading-snug">{running ? 'Running' : s.summary}</span>
                <code className="text-[11px] text-navy-300">{s.name}{s.ms !== undefined && `, ${s.ms} ms`}{s.ok === false && ', refused'}</code>
              </span>
            </li>
          );
        })}
      </ol>
    </details>
  );
}
