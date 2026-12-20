import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServer } from '@/lib/supabase/server';

// Not a page — always run fresh.
export const dynamic = 'force-dynamic';

const MAX_CHARS = 1500;
// Flash is the cheapest and fastest. Set ELEVENLABS_MODEL=eleven_multilingual_v2
// for a more expressive (and roughly twice as costly) voice.
const DEFAULT_MODEL = 'eleven_flash_v2_5';
// "Rachel", one of ElevenLabs' stock voices. Set ELEVENLABS_VOICE_ID to change it.
const DEFAULT_VOICE = '21m00Tcm4TlvDq8ikWAM';

// Turns Aero's reply into spoken audio with ElevenLabs. The key stays on the
// server, only signed-in users can call it, and the text is capped so one
// request can't run up a bill. Replies are only ever spoken after a question
// to Aero, so the Aero daily question limit also bounds this.
export async function POST(request: NextRequest) {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) return NextResponse.json({ error: 'not configured' }, { status: 501 });

  const supabase = await createSupabaseServer();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return NextResponse.json({ error: 'sign in required' }, { status: 401 });

  let text = '';
  try {
    const body = (await request.json()) as { text?: unknown };
    text = typeof body.text === 'string' ? body.text.trim() : '';
  } catch {
    return NextResponse.json({ error: 'bad request' }, { status: 400 });
  }
  if (!text) return NextResponse.json({ error: 'no text' }, { status: 400 });
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS);

  const voice = (process.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE).trim();
  const upstream = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_64`,
    {
      method: 'POST',
      headers: { 'xi-api-key': apiKey.trim(), 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: process.env.ELEVENLABS_MODEL || DEFAULT_MODEL }),
    }
  ).catch(() => null);

  if (!upstream || !upstream.ok || !upstream.body) {
    // Shows up in Vercel's function logs (never includes the key).
    console.error('ElevenLabs request failed', upstream ? upstream.status : 'no response', upstream ? (await upstream.text().catch(() => '')).slice(0, 300) : '');
    return NextResponse.json({ error: 'voice unavailable' }, { status: 502 });
  }
  return new NextResponse(upstream.body, {
    headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' },
  });
}

// A quick health check you can open in the browser while signed in:
// /api/voice shows whether the key is set on this deployment, and
// /api/voice?test=1 makes one tiny real request to ElevenLabs and reports
// what it said. It never shows the key itself.
export async function GET(request: NextRequest) {
  const supabase = await createSupabaseServer();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return NextResponse.json({ error: 'sign in required' }, { status: 401 });

  const apiKey = process.env.ELEVENLABS_API_KEY;
  const voice = (process.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE).trim();
  const model = process.env.ELEVENLABS_MODEL || DEFAULT_MODEL;
  const info = { keySet: !!apiKey, keyLength: apiKey?.length ?? 0, voice, model };
  if (!apiKey || request.nextUrl.searchParams.get('test') !== '1') return NextResponse.json(info);

  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_64`,
    {
      method: 'POST',
      headers: { 'xi-api-key': apiKey.trim(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hi.', model_id: model }),
    }
  ).catch(() => null);
  if (!res) return NextResponse.json({ ...info, elevenlabs: 'no response' });
  const detail = res.ok ? 'ok' : (await res.text().catch(() => '')).slice(0, 400);
  return NextResponse.json({ ...info, elevenlabs: res.status, detail });
}
