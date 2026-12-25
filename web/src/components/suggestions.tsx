'use client';
import { Repeat, Star } from 'lucide-react';
import { useLoad } from '@/lib/api';
import { SAMPLE_PROMPTS } from '@/lib/prompts';
import type { Suggestions as Data } from '@/lib/types';
import { Chip, rupees } from './ui';

/** The start of an empty chat: the usual order, ideas for this time of day, and sample requests. */
export function Suggestions({ onPick }: { onPick: (text: string) => void }) {
  const { data } = useLoad<Data>('/api/suggestions');
  return (
    <div className="mt-7 space-y-6 text-left">
      {data?.usual && (
        <button type="button" onClick={() => onPick(`My usual from ${data.usual!.restaurant.name}`)}
          className="rise flex w-full items-center gap-3 rounded-2xl bg-gradient-to-r from-brand-600 to-brand-700 p-4 text-left text-white shadow-soft transition-opacity hover:opacity-95">
          <Repeat className="size-5 shrink-0" />
          <span><b className="block">Your usual from {data.usual.restaurant.name}?</b>
            <span className="text-sm">{data.usual.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</span></span>
        </button>
      )}
      {Boolean(data?.dishes.length) && (
        <section className="rise">
          <h2 className="mb-2 text-sm font-semibold">Good for {data!.meal === 'evening snack' ? 'an' : data!.meal === 'late-night bite' ? 'a' : ''} {data!.meal}</h2>
          <div className="grid gap-2 sm:grid-cols-3">
            {data!.dishes.map((d) => (
              <button key={d.dish_id} type="button" onClick={() => onPick(`Add ${d.name} (₹${d.price}) from ${d.restaurant}`)}
                className="rounded-2xl bg-white p-3.5 text-left shadow-soft ring-1 ring-navy-900/5 transition-colors hover:bg-brand-50">
                <span className="block text-sm font-semibold">{d.name}</span>
                <span className="block truncate text-xs text-navy-800/75">{d.restaurant}</span>
                <span className="mt-2 flex items-center justify-between text-sm font-bold">{rupees(d.price)}
                  <span className="flex items-center gap-1 text-xs font-medium text-emerald-800"><Star className="size-3" />{d.rating.toFixed(1)}</span></span>
              </button>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2 className="mb-2 text-sm font-semibold">Or ask in your own words</h2>
        <div className="flex flex-wrap gap-2">{SAMPLE_PROMPTS.map((p) => <Chip key={p} onClick={() => onPick(p)}>{p}</Chip>)}</div>
      </section>
    </div>
  );
}
