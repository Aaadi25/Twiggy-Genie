'use client';
import { Clock, Flame, MapPin, Plus, Star } from 'lucide-react';
import type { Dish, Restaurant } from '@/lib/types';
import { cx, Panel, rupees, Tag } from './ui';

const VEG = {
  veg: { text: 'Veg', box: 'border-emerald-600', dot: 'bg-emerald-600' },
  egg: { text: 'Egg', box: 'border-amber-500', dot: 'bg-amber-500' },
  nonveg: { text: 'Non-veg', box: 'border-red-600', dot: 'bg-red-600' },
};
export function VegMark({ type }: { type: Dish['veg_type'] }) {
  const v = VEG[type];
  return (
    <span role="img" aria-label={v.text} title={v.text} className={cx('grid size-4 shrink-0 place-items-center rounded-[3px] border-2 bg-white', v.box)}>
      <span className={cx('size-1.5 rounded-full', v.dot)} />
    </span>
  );
}

export const Spice = ({ level }: { level: number }) => level > 0 && (
  <span className="inline-flex items-center text-red-600" title={`Spice ${level} of 5`} aria-label={`Spice ${level} of 5`}>
    {Array.from({ length: Math.min(level, 5) }, (_, i) => <Flame key={i} className="size-3" />)}
  </span>
);

export const Rating = ({ value }: { value: number }) => <Tag tone={value >= 4 ? 'green' : 'amber'} icon={Star}>{value.toFixed(1)}</Tag>;

export function DishRow({ dish, onPick, action = 'Choose' }: { dish: Dish; onPick?: (d: Dish) => void; action?: string }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <VegMark type={dish.veg_type} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 text-sm font-medium">{dish.name} <Spice level={dish.spice_level} /></p>
        <p className="mt-1 flex flex-wrap items-center gap-1.5">
          <Tag tone="blue" icon={Clock}>{dish.eta_minutes} min</Tag>
          {dish.jain_friendly && dish.veg_type === 'veg' && <Tag tone="amber">Jain</Tag>}
          {dish.allergens.map((a) => <Tag key={a}>{a.replace('_', ' ')}</Tag>)}
        </p>
      </div>
      <span className="text-sm font-bold tabular-nums">{rupees(dish.price)}</span>
      {onPick && (
        <button type="button" onClick={() => onPick(dish)} aria-label={`${action} ${dish.name}`} title={action}
          className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-brand-100 transition-colors hover:bg-brand-100">
          <Plus className="size-4" />
        </button>
      )}
    </li>
  );
}

const CUISINE_COLOUR: Record<string, string> = {
  'South Indian': 'from-emerald-500 to-teal-700', 'North Indian': 'from-orange-500 to-red-700', Chinese: 'from-red-500 to-rose-800',
  Biryani: 'from-amber-500 to-orange-700', 'Street Food': 'from-yellow-500 to-orange-600', Healthy: 'from-lime-500 to-green-700',
  Desserts: 'from-pink-500 to-fuchsia-800', Seafood: 'from-sky-500 to-blue-800',
};
export function RestaurantCard({ r, dishes, onPick, footer }: {
  r: Restaurant; dishes: Dish[]; onPick?: (d: Dish) => void; footer?: React.ReactNode;
}) {
  return (
    <Panel className="flex flex-col p-0">
      <div className={cx('flex items-start justify-between gap-3 rounded-t-2xl bg-gradient-to-br px-4 py-3 text-white', CUISINE_COLOUR[r.cuisine] ?? 'from-navy-800 to-navy-950')}>
        <div className="min-w-0">
          <h3 className="truncate font-semibold">{r.name}</h3>
          <p className="flex items-center gap-1 text-xs"><MapPin className="size-3" />{r.cuisine}, {r.distance_km} km away</p>
        </div>
        <Rating value={r.rating} />
      </div>
      <ul className="flex-1 divide-y divide-navy-900/5 px-4">{dishes.map((d) => <DishRow key={d.id} dish={d} onPick={onPick} />)}</ul>
      {footer && <div className="border-t border-navy-900/5 px-4 py-2.5">{footer}</div>}
    </Panel>
  );
}
