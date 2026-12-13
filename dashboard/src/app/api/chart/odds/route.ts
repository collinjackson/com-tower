import { NextResponse } from 'next/server';
import { buildOddsPng } from '@/lib/odds-chart';

// Com Tower's /odds chart: the bot sends the odds it got from its strategy service (each side's
// chance at the start of each turn, with the mover's seat and army) and gets back the picture.
// Nothing is read or stored here.
type Body = {
  title?: string;
  subtitle?: string;
  sides?: Array<{ label?: string; army?: string; names?: Array<{ text?: string; army?: string }> }>;
  points?: Array<{ day?: number; chances?: number[]; seat?: number; seats?: number; army?: string }>;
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
    .map((p) => {
      const seat = Number(p.seat), seats = Number(p.seats);
      const placed = Number.isInteger(seat) && Number.isInteger(seats) && seats > 0 && seats <= 16 && seat >= 0 && seat < seats;
      return {
        day: Number(p.day),
        chances: p.chances!.slice(0, sides.length).map(Number),
        ...(placed ? { seat, seats } : {}),
        ...(typeof p.army === 'string' && p.army ? { army: p.army.slice(0, 4) } : {}),
      };
    });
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
