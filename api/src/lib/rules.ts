import { AppError } from './errors.js';

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export const ALLERGENS = ['gluten', 'tree_nut', 'peanut', 'soy', 'dairy', 'egg', 'shellfish'] as const;
export type Diet = (typeof DIETS)[number];
export type Allergen = (typeof ALLERGENS)[number];

const DIET_ALIASES: Record<string, Diet> = {
  vegetarian: 'veg', pureveg: 'veg', shakahari: 'veg', nonvegetarian: 'nonveg', eggitarian: 'eggetarian', egg: 'eggetarian',
};

const ALLERGEN_ALIASES: Record<string, Allergen[]> = {
  peanuts: ['peanut'], groundnut: ['peanut'], groundnuts: ['peanut'], moongphali: ['peanut'], mungfali: ['peanut'],
  moongfali: ['peanut'], mungphali: ['peanut'], doodh: ['dairy'], anda: ['egg'], ande: ['egg'], kaju: ['tree_nut'], badam: ['tree_nut'],
  jhinga: ['shellfish'],
  nut: ['peanut', 'tree_nut'], nuts: ['peanut', 'tree_nut'],
  tree_nuts: ['tree_nut'], treenut: ['tree_nut'], cashew: ['tree_nut'], almond: ['tree_nut'], walnut: ['tree_nut'],
  milk: ['dairy'], lactose: ['dairy'], eggs: ['egg'], wheat: ['gluten'], soya: ['soy'],
  prawn: ['shellfish'], prawns: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'],
};

/** Returns undefined for a value we do not know, so the caller can reject it. */
export function parseDiet(raw: string): Diet | undefined {
  const key = raw.toLowerCase().replace(/[\s_-]/g, '');
  return DIETS.find((d) => d === key) ?? DIET_ALIASES[key];
}

/** "nuts" becomes both nut kinds. Unknown allergens return undefined: we must never promise to avoid them. */
export function parseAllergen(raw: string): Allergen[] | undefined {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const known = ALLERGENS.find((a) => a === key);
  return known ? [known] : ALLERGEN_ALIASES[key];
}

export interface DishFacts {
  id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  allergens: string[];
}

export function fitsDiet(dish: Pick<DishFacts, 'veg_type' | 'jain_friendly'>, diet: Diet): boolean {
  switch (diet) {
    case 'nonveg': return true;
    case 'eggetarian': return dish.veg_type !== 'nonveg';
    case 'veg': return dish.veg_type === 'veg';
    case 'jain': return dish.veg_type === 'veg' && dish.jain_friendly;
  }
}

export const allergenHits = (dish: Pick<DishFacts, 'allergens'>, allergens: string[]) =>
  dish.allergens.filter((a) => allergens.includes(a));

/** The one gate between a dish and a cart. Used when adding, previewing and placing. */
export function assertDishAllowed(dish: DishFacts, user: { diet: Diet; allergens: string[] }): void {
  const hits = allergenHits(dish, user.allergens);
  if (hits.length) {
    throw new AppError('ALLERGEN_CONFLICT', `${dish.name} contains ${hits.join(', ')}, which this user is allergic to.`,
      'Do not retry this dish. Search again and offer an alternative without that allergen.', 422,
      { dish_id: dish.id, allergens: hits });
  }
  if (!fitsDiet(dish, user.diet)) {
    throw new AppError('DIET_CONFLICT', `${dish.name} does not fit this user's ${user.diet} diet.`,
      'Do not retry this dish. Search again and offer an alternative that fits the diet.', 422,
      { dish_id: dish.id, diet: user.diet, veg_type: dish.veg_type, jain_friendly: dish.jain_friendly });
  }
}
