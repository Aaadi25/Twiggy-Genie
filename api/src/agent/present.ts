/* Two views of a tool result: a short one for the model (free tiers count every token) and one line for the trace. */
type Any = Record<string, any>;

const dishLine = (d: Any) =>
  `${d.id} | ${d.name} | Rs ${d.price} | spice ${d.spice_level} | ${d.eta_minutes} min | ${d.veg_type}${d.jain_friendly ? ', jain ok' : ''}`
  + ` | rating ${d.rating}${d.allergens.length ? ` | has ${d.allergens.join(', ')}` : ''}`;

export function forModel(name: string, r: Any): unknown {
  if (r.error) return r;
  if (name === 'search_restaurants') {
    return {
      match: r.match, total_restaurants: r.total_restaurants, hidden_for_safety: r.hidden_for_safety,
      closed_matches: r.closed_matches,
      restaurants: r.restaurants.slice(0, 6).map((x: Any) => ({
        id: x.id, name: x.name, cuisine: x.cuisine, rating: x.rating, dishes: x.matching_dishes.slice(0, 4).map(dishLine),
      })),
    };
  }
  if (name === 'get_menu') {
    const blocked = r.dishes.filter((d: Any) => !d.allowed_for_user);
    return {
      restaurant: { id: r.restaurant.id, name: r.restaurant.name, cuisine: r.restaurant.cuisine, is_open: r.restaurant.is_open,
        rating: r.restaurant.rating },
      dishes: r.dishes.filter((d: Any) => d.allowed_for_user).map(dishLine),
      not_allowed: blocked.map((d: Any) => `${d.name}: ${d.blocked_reason}`).slice(0, 8),
    };
  }
  return r;
}

const itemList = (items: Any[]) => items.map((i) => `${i.quantity} x ${i.name}`).join(', ') || 'nothing';

export function traceLine(name: string, args: Any, r: Any): string {
  if (r.error) return r.error.message;
  switch (name) {
    case 'search_restaurants': {
      const filters = [args.query && `"${args.query}"`, args.cuisine, args.max_price && `under Rs ${args.max_price}`,
        args.max_eta_minutes && `within ${args.max_eta_minutes} min`, args.min_spice && `spice ${args.min_spice}+`].filter(Boolean);
      return `Found ${r.total_restaurants} restaurants${filters.length ? ` for ${filters.join(', ')}` : ''}`
        + (r.hidden_for_safety ? `. Left out ${r.hidden_for_safety} dishes that break the diet or allergy rules` : '');
    }
    case 'get_menu': return `Read the menu of ${r.restaurant.name}`;
    case 'add_to_cart': return `Cart now has ${itemList(r.items)}`;
    case 'view_cart': return `Cart has ${itemList(r.items)}`;
    case 'preview_order': return `Total Rs ${r.cart.total}, about ${r.cart.eta_minutes} min. Waiting for your yes`;
    case 'place_order': return `Order placed at ${r.restaurant.name} for Rs ${r.total}`;
    case 'cancel_order': return `Order at ${r.restaurant.name} cancelled`;
    default: return `Order is ${String(r.status).toLowerCase().replaceAll('_', ' ')}`;
  }
}
