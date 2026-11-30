import { NextRequest, NextResponse } from 'next/server';
import { holoGrain, holoScanlines, holoSpec, unitHologram } from '@/lib/holo';
import { getAdminDb, adminAvailable } from '@/lib/firebase-admin';
import { FEATURED_LABELS, FEATURED_METRICS, pickMetric, type FeaturedMetric } from '@/lib/featured';
import { buildFeaturedGif, spriteFrames, spriteUrl } from '@/lib/featured-chart';
import { samplesToSeries, settledSamples, type Series, type TurnSampleDoc } from '@/lib/turn-series';
import type { Image } from '@napi-rs/canvas';

/** The turn ping's featured chart: the stat that moved most over the last round (never the one
 *  featured last time), as an animated GIF with each player's soldier riding their line. Null
 *  until a game has a few recorded turns; the ping then keeps its hologram. Best-effort. */
async function featuredChart(gameId: string): Promise<{ data: Buffer; metric: FeaturedMetric } | null> {
  if (!adminAvailable) return null;
  const db = getAdminDb();
  const gameRef = db.collection('games').doc(gameId);
  const [snap, game] = await Promise.all([
    gameRef.collection('turnStats').orderBy('day', 'asc').limit(600).get(),
    gameRef.get(),
  ]);
  const docs = settledSamples(snap.docs.map((d) => d.data() as TurnSampleDoc));
  const byMetric: Partial<Record<FeaturedMetric, Series[]>> = {};
  for (const m of FEATURED_METRICS) byMetric[m] = samplesToSeries(docs, m);
  const previous = (game.data() as { lastFeaturedMetric?: string } | undefined)?.lastFeaturedMetric;
  const metric = pickMetric(byMetric, previous);
  if (!metric) return null;
  const series = byMetric[metric]!;
  const sprites = new Map<string, Image[]>();
  await Promise.all(
    series.map(async (s) => {
      if (!s.army || !/^[a-z]{2,3}$/.test(s.army)) return;
      const res = await fetch(spriteUrl(s.army));
      if (res.ok) sprites.set(s.key, await spriteFrames(new Uint8Array(await res.arrayBuffer())));
    })
  );
  const gif = await buildFeaturedGif({
    series,
    title: FEATURED_LABELS[metric],
    isMoney: metric === 'armyValue' || metric === 'income',
    sprites,
  });
  await gameRef.set({ lastFeaturedMetric: metric }, { merge: true });
  return { data: gif.data, metric };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { gameId, day, playerName, link, enableFun } = body as {
      gameId?: string;
      day?: number;
      playerName?: string;
      link?: string;
      // Attach the hologram image (unit sprite or CO portrait). The text is the same either way.
      enableFun?: boolean;
    };
    const army = (body.army || {}) as { code?: string };
    const unit = (body.unit || {}) as { name?: string };
    // The bot sends a CO instead of a unit early in the game or when a CO power is charged.
    const co = (body.co || {}) as { name?: string; imageUrl?: string };
    // Turn-reminder mode: how long the player has been sitting on their turn (e.g. "2d 4h").
    const reminderElapsed = typeof body.reminderElapsed === 'string' ? body.reminderElapsed.trim().slice(0, 20) : '';
    const isReminder = !!reminderElapsed;

    if (!gameId || !link) {
      return NextResponse.json({ error: 'gameId and link required' }, { status: 400 });
    }

    const who = playerName || 'Commander';
    // Sprite-file form of the unit name: "B-Copter" -> "b-copter", "Md.Tank" -> "md.tank".
    const unitName = (unit.name || '').trim();
    const unitFile = unitName.toLowerCase().replace(/[^a-z0-9.-]/g, '');

    const parts = isReminder
      ? [`⏰ Still your move, ${who} — ${reminderElapsed} on the clock.`, link]
      : [
          day ? `Day ${day}.` : '',
          playerName ? `${playerName}, you’re up.` : 'New turn.',
          link,
        ];
    const text = parts.filter(Boolean).join(' ').trim();

    // Attach the army's unit sprite as a Star Wars-style hologram: a cyan,
    // scanlined, grainy projection on a near-black field. Best-effort.
    // The black background means we never render a real terrain tile — which
    // sidesteps tall tiles (HQ/mountain 16x32) that broke the in-cell backdrop.
    let imageData: string | null = null;
    let imageContentType: string | null = null;
    let imageFilename: string | null = null;
    // Why no image was attached, for the bot's logs (null once an image is built).
    let imageSkipReason: string | null = enableFun
      ? unitFile || co.imageUrl
        ? null
        : 'no-unit-and-no-co-portrait'
      : 'image-off';
    // A chart of how the game is going comes first; the hologram is the fallback.
    if (enableFun && gameId) {
      try {
        const chart = await featuredChart(gameId);
        if (chart) {
          imageData = chart.data.toString('base64');
          imageContentType = 'image/gif';
          imageFilename = `${chart.metric}.gif`;
          imageSkipReason = null;
        }
      } catch (err) {
        console.warn(`Featured chart failed for game ${gameId} (falling back to the hologram)`, err);
      }
    }
    if (!imageData && enableFun && army.code && /^[a-z]{2,3}$/.test(army.code) && unitFile) {
      try {
        const holo = await unitHologram(army.code, unitFile);
        if (holo.ok) {
          imageData = holo.data.toString('base64');
          imageContentType = 'image/gif';
          imageFilename = `${army.code}${unitFile}.gif`;
          imageSkipReason = null;
        } else {
          imageSkipReason = `sprite-fetch-${holo.status}`;
        }
      } catch (err) {
        imageSkipReason = 'sprite-transform-error';
        console.error('Sprite attach failed (continuing text-only)', err);
      }
    } else if (enableFun && unitFile && !imageData) {
      imageSkipReason = 'missing-or-invalid-army-code';
    }

    // No unit to feature — holographize the player's CO portrait instead. Same
    // effect (desaturate -> faction-color glow -> scanlines + grain on a black
    // field); the color uses the army when known, else the default teal.
    if (!imageData && enableFun && co.imageUrl) {
      try {
        const sharp = (await import('sharp')).default;
        const cres = await fetch(co.imageUrl);
        if (cres.ok) {
          const orig: Uint8Array = Buffer.from(await cres.arrayBuffer());
          const meta = await sharp(orig).metadata();
          const baseW = meta.width || 48;
          const baseH = meta.height || baseW;
          const scale = Math.max(1, Math.round(144 / baseW));
          const outW = baseW * scale;
          const outH = baseH * scale;
          const m = Math.round(outW * 0.18); // centered margin so previews don't clip the CO
          const padW = outW + m * 2;
          const padH = outH + m * 2;
          const spec = holoSpec(army.code);
          const out = await sharp(orig)
            .modulate({ saturation: 0 })
            .linear(spec.A, spec.B)
            .flatten({ background: spec.bg })
            .resize({ width: outW, kernel: 'nearest' })
            .extend({ top: m, bottom: m, left: m, right: m, background: { ...spec.bg, alpha: 1 } })
            .composite([holoScanlines(padW), holoGrain(padW, padH, spec.grain)])
            .gif()
            .toBuffer();
          imageData = out.toString('base64');
          imageContentType = 'image/gif';
          imageFilename = `co-${(co.name || 'co').toLowerCase().replace(/[^a-z0-9]/g, '')}.gif`;
          imageSkipReason = null;
        } else {
          imageSkipReason = `co-fetch-${cres.status}`;
          console.warn(`CO portrait fetch failed ${cres.status} for ${co.imageUrl}`);
        }
      } catch (err) {
        imageSkipReason = 'co-transform-error';
        console.error('CO portrait attach failed (continuing text-only)', err);
      }
    }
    if (enableFun && !imageData) {
      console.warn(`Render for game ${gameId}: no image attached (${imageSkipReason || 'unknown'})`);
    }

    return NextResponse.json({
      text,
      unit: unitName || undefined,
      imageData: imageData || undefined,
      imageContentType: imageContentType || undefined,
      imageFilename: imageFilename || undefined,
      imageSkipReason: imageSkipReason || undefined,
    });
  } catch (err) {
    console.error('Render error', err);
    return NextResponse.json({ error: 'Render failed' }, { status: 500 });
  }
}