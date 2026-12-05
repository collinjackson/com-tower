import { NextResponse } from 'next/server';
import { buildOddsPng } from '@/lib/chart';

// Com Tower's /odds chart: the bot sends the odds it got from its strategy service (each side's
// chance at each recorded turn) and gets back the picture. Nothing is read or stored here.
type Body = {
  title?: string;
  subtitle?: string;
  sides?: Array<{ label?: string; army?: string; names?: Array<{ text?: string; army?: string }> }>;
  points?: Array<{ day?: number; chances?: number[] }>;
};

export async function POST(req: Request) {
  let b: Body;
  try {
    b = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 });
  }
  const sides = (b.sides || []).slice(0, 4).map((s) => ({
    label: String(s?.label ?? '').slice(0, 120),
    army: typeof s?.army === 'string' ? s.army.slice(0, 4) : undefined,
    // Each player's own line and army colour, when sent (else the label split on " & ").
    names: Array.isArray(s?.names)
      ? s.names.slice(0, 16).map((n) => ({ text: String(n?.text ?? '').slice(0, 40), army: typeof n?.army === 'string' ? n.army.slice(0, 4) : undefined }))
      : undefined,
  }));
  const points = (b.points || [])
    .slice(-600)
    .filter((p) => Array.isArray(p?.chances) && Number.isFinite(Number(p?.day)))
    .map((p) => ({ day: Number(p.day), chances: p.chances!.slice(0, sides.length).map(Number) }));
  if (sides.length < 2 || !points.length) {
    return NextResponse.json({ error: 'need two sides and at least one point' }, { status: 400 });
  }
  try {
    const png = buildOddsPng({
      title: String(b.title ?? 'Odds').slice(0, 160),
      subtitle: b.subtitle ? String(b.subtitle).slice(0, 200) : undefined,
      sides,
      points,
    });
    return new NextResponse(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('odds chart failed', err);
    return NextResponse.json({ error: 'chart failed' }, { status: 500 });
  }
}
