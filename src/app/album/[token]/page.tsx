import { notFound } from 'next/navigation';
import { createSupabaseServer, isSupabaseConfigured } from '@/lib/supabase/server';
import { groupByDay } from '@/lib/photos';
import { formatDateFull } from '@/lib/utils';
import BrandMark from '@/components/BrandMark';

export const metadata = { title: 'Shared album · Trip Planner', robots: { index: false, follow: false } };

type Row = { trip_name: string; path: string | null; thumb_path: string | null; taken_at: string | null };

// A trip's photos for anyone with the link: read-only, no sign-in, no locations.
export default async function SharedAlbumPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!isSupabaseConfigured() || !/^[A-Za-z0-9_-]{16,64}$/.test(token)) notFound();
  const supabase = await createSupabaseServer();
  const { data } = await supabase.rpc('get_shared_album', { p_token: token });
  const rows = (Array.isArray(data) ? data : []) as Row[];
  if (rows.length === 0) notFound();

  const base = `${process.env.NEXT_PUBLIC_SUPABASE_URL!.trim()}/storage/v1/object/public/memories/`;
  const photos = rows
    .filter((r) => r.path && r.thumb_path)
    .map((r, i) => ({
      id: String(i),
      url: base + r.path,
      thumbUrl: base + r.thumb_path,
      lat: null,
      lng: null,
      takenAt: r.taken_at ? r.taken_at.replace(' ', 'T').slice(0, 19) : null,
      mine: false,
    }));
  const groups = groupByDay(photos);

  return (
    <main className="min-h-dvh bg-gray-50">
      <header className="flex h-14 items-center gap-2 border-b border-gray-200 bg-white px-4 shadow-sm sm:px-6">
        <BrandMark />
        <span className="font-semibold tracking-tight text-gray-900">Trip Planner</span>
      </header>
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900">{rows[0].trip_name}</h1>
        <p className="mt-0.5 text-sm text-gray-500">{photos.length} {photos.length === 1 ? 'photo' : 'photos'} · tap a photo to open it, then save or share it</p>
        {photos.length === 0 && <p className="mt-8 text-sm text-gray-400">No photos in this album yet.</p>}
        {groups.map((g) => (
          <section key={g.day ?? 'none'} className="mt-6">
            <h2 className="mb-2 font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-gray-400">{g.day ? formatDateFull(g.day) : 'No date'}</h2>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {g.photos.map((p) => (
                <a key={p.id} href={p.url} target="_blank" rel="noopener noreferrer" className="block aspect-square overflow-hidden rounded-lg bg-gray-200">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover transition-transform hover:scale-105" />
                </a>
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
