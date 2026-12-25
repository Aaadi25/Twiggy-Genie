import type { Allergen, Diet } from './lib/rules.js';

/** Public demo logins, listed in the README. They hold no private data. */
export const DEMO_USERS: {
  email: string; password: string; name: string; diet: Diet; allergens: Allergen[];
  budget: number; city: string; address: string;
}[] = [
  { email: 'veg@twiggy.demo', password: 'veg-demo-2026', name: 'Asha (veg)', diet: 'veg', allergens: ['peanut'],
    budget: 500, city: 'Bengaluru', address: '12, 5th Cross, Koramangala' },
  { email: 'jain@twiggy.demo', password: 'jain-demo-2026', name: 'Nirav (Jain)', diet: 'jain', allergens: [],
    budget: 400, city: 'Mumbai', address: '7, Hill Road, Bandra' },
  { email: 'nonveg@twiggy.demo', password: 'nonveg-demo-2026', name: 'Kabir (non-veg)', diet: 'nonveg',
    allergens: ['shellfish', 'egg'], budget: 800, city: 'Chennai', address: '21, 2nd Avenue, Anna Nagar' },
];
