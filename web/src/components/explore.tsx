'use client';
import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useState } from 'react';
import { useLoad } from '@/lib/api';
import { DRAFT_KEY } from '@/lib/prompts';
import type { Meta, SearchResult } from '@/lib/types';
import { RestaurantCard } from './food';
import { Chip, cx, ErrorNote, Input, Loading, PageTitle, Select } from './ui';

export function Explore() {
  const router = useRouter();
  const [f, setF] = useState({ query: '', cuisine: '', max_price: '', max_eta_minutes: '', min_rating: '', sort: 'relevance' });
  const [veg, setVeg] = useState(false);
  const { data: meta } = useLoad<Meta>('/api/meta');
  const params = new URLSearchParams({ limit: '12', ...(veg && { veg_only: 'true' }) });
  for (const [key, value] of Object.entries(f)) if (value.trim()) params.set(key, value.trim());
  const query = useDeferredValue(params.toString());
  const { data, error, loading } = useLoad<SearchResult>(`/api/restaurants?${query}`);
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value });
  const order = (text: string) => {
    sessionStorage.setItem(DRAFT_KEY, text);
    router.push('/chat');
  };
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <PageTitle title="Explore">Only dishes that fit your diet and allergies are shown. Pick one to order it with Genie.</PageTitle>
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Input title="Search" value={f.query} onChange={set('query')} placeholder="Paneer, dosa, biryani" />
        <Select title="Cuisine" value={f.cuisine} onChange={set('cuisine')} options={[['', 'All cuisines'], ...(meta?.cuisines ?? []).map((c): [string, string] => [c, c])]} />
        <Select title="Price" value={f.max_price} onChange={set('max_price')} options={[['', 'Any price'], ['150', 'Up to ₹150'], ['300', 'Up to ₹300'], ['500', 'Up to ₹500']]} />
        <Select title="Delivery time" value={f.max_eta_minutes} onChange={set('max_eta_minutes')} options={[['', 'Any time'], ['30', 'Within 30 min'], ['45', 'Within 45 min']]} />
        <Select title="Sort by" value={f.sort} onChange={set('sort')} options={[['relevance', 'Best match'], ['rating', 'Rating'], ['price', 'Lowest price'], ['eta', 'Fastest']]} />
      </div>
      <div className="mb-5 flex flex-wrap gap-2">
        <Chip on={veg} onClick={() => setVeg(!veg)}>Veg only</Chip>
        <Chip on={f.min_rating === '4'} onClick={() => setF({ ...f, min_rating: f.min_rating ? '' : '4' })}>Rated 4 and up</Chip>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {loading && <Loading text="Finding restaurants" />}
      {data && (
        <>
          <p className="mb-3 flex items-center gap-1.5 text-sm text-navy-800/75"><Search className="size-4" />
            {data.total_restaurants} open restaurants{data.hidden_for_safety > 0 && `, ${data.hidden_for_safety} dishes left out for your diet or allergies`}
            {data.closed_matches.length > 0 && `. Closed now: ${data.closed_matches.map((c) => c.name).join(', ')}`}</p>
          <div className={cx('grid gap-4 sm:grid-cols-2 lg:grid-cols-3')}>
            {data.restaurants.map((r) => (
              <RestaurantCard key={r.id} r={r} dishes={r.matching_dishes.slice(0, 3)} onPick={(d) => order(`Add ${d.name} (₹${d.price}) from ${r.name}`)}
                footer={<p className="text-xs text-navy-800/75">{r.matching_dish_count} matching dishes, open {r.open_hours}</p>} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
