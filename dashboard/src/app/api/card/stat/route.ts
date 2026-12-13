import { NextResponse } from 'next/server';
import { buildStatCardPng } from '@/lib/stat-card';

// A turn ping's stat card (/pings smart, bot/src/interest.ts): the bot sends the facts and each
// side's value, and gets back the picture. Nothing is read or stored here.
type Body = {
  title?: string;
  metric?: string;
  facts?: Array<{ text?: string; army?: string }>;
  sides?: Array<{ label?: string; army?: string; value?: number }>;
};

const METRICS = new Set(['unitValue', 'unitCount', 'income', 'properties']);

export async function POST(req: Request) {
  let b: Body;
  try {
    b = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 });
  }
  const army = (a: unknown) => (typeof a === 'string' ? a.slice(0, 4) : undefined);
  const facts = (b.facts || []).slice(0, 3).map((f) => ({ text: String(f?.text ?? '').slice(0, 200), army: army(f?.army) })).filter((f) => f.text);
  const sides = (b.sides || []).slice(0, 6).map((s) => ({ label: String(s?.label ?? '').slice(0, 80), army: army(s?.army), value: Number(s?.value) || 0 }));
  if (!facts.length || !sides.length) {
    return NextResponse.json({ error: 'need a fact and a side' }, { status: 400 });
  }
  try {
    const png = buildStatCardPng({
      title: String(b.title ?? '').slice(0, 120),
      metric: METRICS.has(String(b.metric)) ? String(b.metric) : 'unitValue',
      facts,
      sides,
    });
    return new NextResponse(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('stat card failed', err);
    return NextResponse.json({ error: 'card failed' }, { status: 500 });
  }
}
