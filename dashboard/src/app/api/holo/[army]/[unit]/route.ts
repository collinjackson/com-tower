import { NextResponse } from 'next/server';
import { unitHologram } from '@/lib/holo';
import { SHOWCASE_HOLOS } from '@/lib/holo-showcase';

// A fun-mode hologram for the landing page's example notifications. The response is cached
// for a year at the CDN and in browsers, so AWBW serves each sprite about once per deploy
// region rather than once per visitor. Only the showcase units are served.
export async function GET(_req: Request, { params }: { params: Promise<{ army: string; unit: string }> }) {
  const { army, unit } = await params;
  if (!SHOWCASE_HOLOS.some((h) => h.army === army && h.unit === unit)) {
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }
  try {
    const holo = await unitHologram(army, unit);
    if (!holo.ok) return NextResponse.json({ error: 'sprite unavailable' }, { status: 502 });
    return new NextResponse(new Uint8Array(holo.data), {
      headers: {
        'Content-Type': 'image/gif',
        'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable',
      },
    });
  } catch (err) {
    console.error(`Hologram ${army}/${unit} failed`, err);
    return NextResponse.json({ error: 'render failed' }, { status: 500 });
  }
}
