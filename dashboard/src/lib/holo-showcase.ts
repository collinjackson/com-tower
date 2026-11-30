// The holograms the landing page shows, and the only ones api/holo will make: an open
// army-by-unit endpoint would let anyone have this server fetch AWBW sprites on demand.
export const SHOWCASE_HOLOS = [
  { army: 'os', unit: 'b-copter' },
  { army: 'bm', unit: 'md.tank' },
  { army: 'ge', unit: 'infantry' },
  { army: 'yc', unit: 'artillery' },
] as const;

export const holoPath = (h: { army: string; unit: string }) => `/api/holo/${h.army}/${h.unit}`;
