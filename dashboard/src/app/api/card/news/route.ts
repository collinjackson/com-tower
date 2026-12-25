import { NextResponse } from 'next/server';
import { buildNewsCardPng, parseNewsCard } from '@/lib/news-card';

// A turn ping's news picture (/pings smart, bot/src/news.ts): the bot sends what to draw and gets back
// the picture. Nothing is read or stored here.
export async function POST(req: Request) {
  let b: { title?: unknown; card?: unknown };
  try {
    b = (await req.json()) as typeof b;
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 });
  }
  const card = parseNewsCard(b?.card);
  if (!card) return NextResponse.json({ error: 'need a card' }, { status: 400 });
  try {
    const png = buildNewsCardPng(String(b.title ?? ''), card);
    return new NextResponse(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('news card failed', err);
    return NextResponse.json({ error: 'card failed' }, { status: 500 });
  }
}
