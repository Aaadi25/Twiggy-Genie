/** City centres and a few well-known areas (approximate coordinates), so no geocoding service is needed. */
const CITIES: Record<string, { centre: [number, number]; areas: Record<string, [number, number]> }> = {
  Bengaluru: { centre: [12.9716, 77.5946], areas: {
    Koramangala: [12.9352, 77.6245], Indiranagar: [12.9784, 77.6408], Jayanagar: [12.9299, 77.5826],
    Malleshwaram: [13.0031, 77.5643], Hebbal: [13.0358, 77.597] } },
  Mumbai: { centre: [19.076, 72.8777], areas: {
    Bandra: [19.0596, 72.8295], Andheri: [19.1197, 72.8464], Powai: [19.1176, 72.906],
    Dadar: [19.0178, 72.8478], Ghatkopar: [19.0858, 72.9081] } },
  Delhi: { centre: [28.6139, 77.209], areas: {
    'Connaught Place': [28.6315, 77.2167], 'Karol Bagh': [28.6519, 77.1909], 'Hauz Khas': [28.5494, 77.2001],
    'Lajpat Nagar': [28.5677, 77.2433], 'Civil Lines': [28.6814, 77.2226] } },
  Hyderabad: { centre: [17.385, 78.4867], areas: {
    'Banjara Hills': [17.4156, 78.4347], Ameerpet: [17.4375, 78.4483], Secunderabad: [17.4399, 78.4983],
    Charminar: [17.3616, 78.4747], Uppal: [17.4058, 78.5591] } },
  Chennai: { centre: [13.0827, 80.2707], areas: {
    'T Nagar': [13.0418, 80.2341], 'Anna Nagar': [13.085, 80.2101], Mylapore: [13.0368, 80.2676],
    Adyar: [13.0012, 80.2565], Perambur: [13.1143, 80.2329] } },
  Pune: { centre: [18.5204, 73.8567], areas: {
    'Shivaji Nagar': [18.5314, 73.8446], Kothrud: [18.5074, 73.8077], 'Viman Nagar': [18.5679, 73.9143],
    'Koregaon Park': [18.5362, 73.894], Hadapsar: [18.5089, 73.926] } },
};

const CITY_ALIASES: Record<string, string> = {
  bangalore: 'Bengaluru', bombay: 'Mumbai', 'new delhi': 'Delhi', madras: 'Chennai', poona: 'Pune',
};

export const CITY_NAMES = Object.keys(CITIES);
export const areasByCity = () =>
  Object.fromEntries(Object.entries(CITIES).map(([city, c]) => [city, Object.keys(c.areas)]));

export function parseCity(raw: string): string | undefined {
  const key = raw.trim().toLowerCase();
  return CITY_NAMES.find((c) => c.toLowerCase() === key) ?? CITY_ALIASES[key];
}

/** Uses the area named in the address if we know it, otherwise the city centre. */
export function resolveLocation(city: string, address: string): { lat: number; lng: number } {
  const entry = CITIES[city];
  if (!entry) throw new Error(`Unknown city: ${city}`);
  const text = address.toLowerCase();
  const area = Object.keys(entry.areas).find((name) => text.includes(name.toLowerCase()));
  const [lat, lng] = area ? entry.areas[area]! : entry.centre;
  return { lat, lng };
}

const ROAD_FACTOR = 1.3; // roads are longer than a straight line
const RIDER_KMPH = 25; // average city speed of a bike

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export const travelMinutes = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
  Math.max(1, Math.ceil(((distanceKm(a, b) * ROAD_FACTOR) / RIDER_KMPH) * 60));
