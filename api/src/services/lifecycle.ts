export const STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
export type OrderStatus = (typeof STEPS)[number] | 'CANCELLED';
export const CANCELLABLE: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING'];

/**
 * The simulator. Each step has a planned time, worked out from the order itself, so there is no
 * background job to keep alive: whoever reads the order applies the steps that are due.
 * It survives restarts and lets the free database sleep when nobody is looking.
 */
export function schedule(o: { placed_at: Date; prep_minutes: number; travel_minutes: number; sim_speed: number }) {
  const leave = Math.max(o.prep_minutes, 4);
  const minutes = { PLACED: 0, ACCEPTED: 1, PREPARING: 3, OUT_FOR_DELIVERY: leave, DELIVERED: leave + o.travel_minutes };
  return STEPS.map((status) => ({
    status,
    at: new Date(o.placed_at.getTime() + (minutes[status] * 60_000) / o.sim_speed),
  }));
}
