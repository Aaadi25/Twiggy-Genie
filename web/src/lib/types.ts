export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export interface User {
  id: string; name: string; email: string | null; diet: Diet; allergens: string[]; default_budget: number | null;
  city: string; address: string;
}
export interface Dish {
  id: string; name: string; price: number; veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean; spice_level: number;
  allergens: string[]; rating: number; prep_minutes: number; eta_minutes: number;
}
export interface Restaurant {
  id: string; name: string; cuisine: string; city: string; description: string; rating: number; is_open: boolean;
  open_hours: string; distance_km: number; travel_minutes: number;
}
export interface SearchResult {
  restaurants: (Restaurant & { matching_dish_count: number; matching_dishes: Dish[] })[];
  total_restaurants: number; hidden_for_safety: number; closed_matches: { id: string; name: string }[]; match: string;
}
export interface Cart {
  restaurant: { id: string; name: string; is_open: boolean } | null;
  items: { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number;
    veg_type: Dish['veg_type']; jain_friendly: boolean; allergens: string[]; spice_level: number }[];
  item_count: number; total: number; eta_minutes: number | null; budget: number | null; over_budget: boolean;
}
export interface Preview {
  confirmation_id: string; expires_at: string; cart: Cart; delivery_address: string; over_budget_by: number;
  needs_extra_confirmation: boolean; warnings: string[];
}
export type Status = 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
export interface Order {
  order_id: string; status: Status; restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; unit_price: number; quantity: number }[];
  total: number; delivery_address: string; placed_at: string; eta_minutes: number; minutes_left: number; can_cancel: boolean;
  timeline: { status: Status; at: string }[]; next: { status: Status; at: string } | null;
}
export interface TraceStep { name: string; args?: Record<string, unknown>; ok?: boolean; summary?: string; ms?: number }
export type Card = { type: 'restaurants'; data: SearchResult } | { type: 'preview'; data: Preview } | { type: 'order'; data: Order };
export interface ChatMessage { role: 'user' | 'assistant'; text: string; trace?: TraceStep[]; cards?: Card[]; failed?: boolean }
export interface Stats { llm_calls: number; tool_calls: number; ms: number; model: string | null }
export type GenieEvent =
  | { type: 'start'; conversation_id: string }
  | { type: 'tool_start'; name: string; args: Record<string, unknown> }
  | ({ type: 'tool_end'; card?: Card } & TraceStep)
  | { type: 'text'; delta: string }
  | { type: 'text_reset' }
  | { type: 'done'; message: ChatMessage; stats: Stats }
  | { type: 'error'; error: ApiErrorBody };
export interface ApiErrorBody { code: string; message: string; hint: string }
export interface Meta { cities: string[]; areas: Record<string, string[]>; cuisines: string[]; diets: Diet[]; allergens: string[] }
export interface Suggestions {
  meal: string;
  usual: { restaurant: { id: string; name: string }; items: { dish_id: string; name: string; quantity: number }[]; times: number } | null;
  dishes: { dish_id: string; name: string; price: number; rating: number; cuisine: string; restaurant: string }[];
}
