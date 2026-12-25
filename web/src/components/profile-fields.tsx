'use client';
import type { Diet, Meta } from '@/lib/types';
import { Chip, Input, label, Select } from './ui';

export interface ProfileForm { name: string; diet: Diet; allergens: string[]; default_budget: string; city: string; address: string }
export const EMPTY_PROFILE: ProfileForm = { name: '', diet: 'veg', allergens: [], default_budget: '500', city: 'Bengaluru', address: '' };
export const profileBody = (f: ProfileForm) => ({ ...f, default_budget: f.default_budget ? Number(f.default_budget) : null });
const DIETS: [string, string][] = [['veg', 'Vegetarian'], ['jain', 'Jain'], ['eggetarian', 'Eggetarian'], ['nonveg', 'Non-vegetarian']];

/** Used by sign-up and by the profile page. */
export function ProfileFields({ form, meta, set }: { form: ProfileForm; meta?: Meta; set: (patch: Partial<ProfileForm>) => void }) {
  const cities = meta?.cities ?? [form.city];
  return (
    <>
      <Input title="Name" required maxLength={60} autoComplete="name" value={form.name} onChange={(e) => set({ name: e.target.value })} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Select title="City" value={form.city} options={cities.map((c) => [c, c])} onChange={(e) => set({ city: e.target.value })} />
        <Select title="Diet" value={form.diet} options={DIETS} onChange={(e) => set({ diet: e.target.value as Diet })} />
      </div>
      <Input title="Delivery address" required minLength={5} maxLength={200} autoComplete="street-address" value={form.address}
        onChange={(e) => set({ address: e.target.value })} placeholder={`12, 5th Cross, ${meta?.areas[form.city]?.[0] ?? 'your area'}`}
        hint={meta && `Name one of these areas for a better delivery time: ${meta.areas[form.city]?.join(', ')}`} />
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Allergies</legend>
        <div className="flex flex-wrap gap-2">
          {(meta?.allergens ?? form.allergens).map((a) => (
            <Chip key={a} on={form.allergens.includes(a)}
              onClick={() => set({ allergens: form.allergens.includes(a) ? form.allergens.filter((x) => x !== a) : [...form.allergens, a] })}>
              {label(a)}
            </Chip>
          ))}
        </div>
      </fieldset>
      <Input title="Usual budget per order (₹)" type="number" min={1} max={100000} value={form.default_budget}
        onChange={(e) => set({ default_budget: e.target.value })} />
    </>
  );
}
