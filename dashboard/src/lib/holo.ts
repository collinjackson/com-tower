// The fun-mode hologram: an AWBW unit sprite recolored to its army's glow on a black field,
// with scanlines and grain. The turn ping attaches it (api/notify/render), and the landing page
// shows a few through api/holo, which the CDN caches so AWBW sees almost none of that traffic.

import { holoGlow } from '@/lib/armies';

// Per-country facing — all units of a country face the same way (the barrel/
// front reaches the left edge of the cell for these; everyone else faces right).
// Used to put the hologram's lead room on the side it's looking.
const FACE_LEFT = new Set(['bm', 'yc', 'bh', 'rf', 'ab', 'pc', 'tg', 'ar', 'ne', 'sc']);

// Recolor curve + background + grain for a faction's hologram. Glow-on-black:
// per channel, luminance L maps linearly from a dark tinted FLOOR (L=0) to a
// bright HIGHLIGHT (L=255), so out_c = A*L + B. The highlight is a VIVID version
// of the hue (max channel pushed to 255 — brightens warm colors without washing
// them) plus a white bloom that's strong for cool colors (blue/purple read dark
// and need icy specular highlights) and near-zero for warm ones (orange/yellow
// stay saturated). The dark field + per-pixel gradient give the projection depth.
const FLOOR_FRAC = 0.22; // dark-tint floor as a fraction of the glow color
export function holoSpec(code?: string) {
  const G = holoGlow(code);
  const Gv = G.map((c) => Math.min(255, Math.round((c * 255) / Math.max(...G))));
  const blueDom = (Gv[2] - (Gv[0] + Gv[1]) / 2) / 255; // +cool .. -warm
  const w = Math.max(0, Math.min(0.45, 0.22 + 0.3 * blueDom));
  const lo = G.map((c) => c * FLOOR_FRAC);
  const hi = Gv.map((c) => c + (255 - c) * w);
  return {
    A: G.map((c, i) => (hi[i] - lo[i]) / 255) as [number, number, number],
    B: lo as [number, number, number],
    bg: { r: 2, g: 6, b: 12 },
    grain: [210, 235, 255] as [number, number, number],
  };
}

// Hologram overlays, built as raw RGBA buffers ready for sharp.composite().
// Scanlines: one dark row every 3px, tiled down the frame.
export function holoScanlines(w: number) {
  const period = 3;
  const buf = Buffer.alloc(w * period * 4, 0);
  for (let x = 0; x < w; x++) buf[((period - 1) * w + x) * 4 + 3] = 120; // alpha-only black line
  return { input: buf, raw: { width: w, height: period, channels: 4 as const }, tile: true, blend: 'over' as const };
}
// Grain: sparse speckles over the whole field (full height -> per-frame flicker).
export function holoGrain(w: number, h: number, [gr, gg, gb]: [number, number, number]) {
  const buf = Buffer.alloc(w * h * 4, 0);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    buf[o] = gr; buf[o + 1] = gg; buf[o + 2] = gb;
    buf[o + 3] = Math.round(Math.random() ** 3 * 40); // cube bias -> mostly transparent
  }
  return { input: buf, raw: { width: w, height: h, channels: 4 as const }, blend: 'over' as const };
}

/** The unit's hologram as an animated GIF, or the sprite fetch's HTTP status when AWBW has no
 *  such sprite. `unitFile` is the sprite-file form of the name ("md.tank", "b-copter"). */
export async function unitHologram(
  armyCode: string,
  unitFile: string
): Promise<{ ok: true; data: Buffer } | { ok: false; status: number }> {
  const sharp = (await import('sharp')).default;
  const spriteUrl = `https://awbw.amarriner.com/terrain/ani/${armyCode}${unitFile}.gif`;
  const sres = await fetch(spriteUrl);
  if (!sres.ok) {
    console.warn(`Sprite fetch failed ${sres.status} for ${spriteUrl}`);
    return { ok: false, status: sres.status };
  }
  // Typed as Uint8Array (sharp accepts it) to avoid the strict Buffer<ArrayBuffer> generic.
  const orig: Uint8Array = Buffer.from(await sres.arrayBuffer());
  const meta = await sharp(orig, { animated: true }).metadata();
  const baseW = meta.width || 16;
  const pageH = meta.pageHeight || baseW;
  const pages = meta.pages || 1;
  const scale = Math.max(1, Math.round(128 / baseW));
  const outW = baseW * scale;
  const outFullH = pageH * pages * scale;

  // Recolor to the faction's hologram (desaturate to luminance, then a
  // per-channel linear curve — .linear leaves alpha alone, so no opaque
  // color box), flatten on its field, upscale nearest, then scanlines +
  // grain. Single sharp chain: the GIF is quantized only once (repeated
  // GIF re-encoding mangles the palette and kills the color).
  // Margin of the dark field around each frame so cropped chat previews
  // don't clip the unit. Asymmetric: extra lead room on the side the unit
  // faces, and the unit sits slightly below center (more headroom).
  // extend() pads per-page on animated GIFs; scanlines/grain then cover
  // the full padded frame.
  const facesRight = !(armyCode && FACE_LEFT.has(armyCode));
  const m = Math.round(outW * 0.22);
  const lead = Math.round(m * 1.55), back = Math.round(m * 0.45);
  const left = facesRight ? back : lead;
  const right = facesRight ? lead : back;
  const top = Math.round(m * 1.3), bottom = Math.round(m * 0.7);
  const padW = outW + left + right;
  const padFullH = outFullH + (top + bottom) * pages;
  const spec = holoSpec(armyCode);
  const out = await sharp(orig, { animated: true })
    .modulate({ saturation: 0 })
    .linear(spec.A, spec.B)
    .flatten({ background: spec.bg })
    .resize({ width: outW, kernel: 'nearest' })
    .extend({ top, bottom, left, right, background: { ...spec.bg, alpha: 1 } })
    .composite([holoScanlines(padW), holoGrain(padW, padFullH, spec.grain)])
    .gif()
    .toBuffer();
  return { ok: true, data: out };
}
