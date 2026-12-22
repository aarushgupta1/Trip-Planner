'use client';

import { useEffect, useState } from 'react';
import { useTicketLinks } from '@/lib/useTicketLinks';
import { getTripDocuments, removeTripDocument, type TripDocument } from '@/app/actions';
import { Attraction, Hotel } from '@/lib/types';
import HotelCard from './HotelCard';
import { TICKET_IMAGE_EXTENSION_RE, ticketFilename, uploadTicketFile, uploadTripDocument } from '@/lib/tickets';
import { MAX_TICKET_FILE_SIZE_LABEL, isTicketFileTooLarge } from '@/lib/ticketLimits';
import { Plus, BedDouble, X, FileText, ChevronDown } from 'lucide-react';

interface HotelsSidebarProps {
  hotels: Hotel[];
  tripId?: string;
  attractions?: Attraction[];
  onOpenEvent?: (attraction: Attraction) => void;
  onTicketAdded?: (attractionId: string, url: string) => void;
  canUpload?: boolean;
  onAddHotel: () => void;
  onHotelClick: (hotel: Hotel) => void;
  onClose?: () => void;
  sheet?: boolean; // shown inside a phone bottom sheet
  readOnly?: boolean;
}

export default function HotelsSidebar({
  hotels,
  tripId,
  attractions = [],
  onOpenEvent,
  onTicketAdded,
  canUpload = true,
  onAddHotel,
  onHotelClick,
  onClose,
  sheet = false,
  readOnly = false,
}: HotelsSidebarProps) {
  const [docsOpen, setDocsOpen] = useState(true);
  const [adding, setAdding] = useState(false);
  const [targetId, setTargetId] = useState(''); // '' = the trip itself, no event
  const [tripDocs, setTripDocs] = useState<TripDocument[]>([]);
  useEffect(() => {
    if (!tripId) return;
    let live = true;
    getTripDocuments(tripId).then((d) => { if (live) setTripDocs(d); }).catch(() => {});
    return () => { live = false; };
  }, [tripId]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const eventChoices = attractions
    .filter((a) => a.scheduled_date)
    .sort((a, b) => a.scheduled_date!.localeCompare(b.scheduled_date!) || (a.start_time ?? '').localeCompare(b.start_time ?? ''));
  const chosenId = eventChoices.some((a) => a.id === targetId) ? targetId : '';

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (isTicketFileTooLarge(file)) {
      setUploadError(`"${file.name}" is over the ${MAX_TICKET_FILE_SIZE_LABEL} limit.`);
      return;
    }
    setUploadError(null);
    setUploading(true);
    try {
      if (chosenId) {
        const url = await uploadTicketFile(chosenId, file);
        onTicketAdded?.(chosenId, url);
      } else if (tripId) {
        const doc = await uploadTripDocument(tripId, file);
        setTripDocs((prev) => [...prev, doc]);
      }
      setAdding(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Couldn't upload that file.");
    } finally {
      setUploading(false);
    }
  };
  // Every ticket or document attached to any event, newest events last.
  const eventDocs = attractions
    .filter((a) => (a.ticket_urls?.length ?? 0) > 0)
    .sort((a, b) => (a.scheduled_date ?? '9999').localeCompare(b.scheduled_date ?? '9999') || (a.start_time ?? '').localeCompare(b.start_time ?? ''))
    .flatMap((a) => a.ticket_urls.map((url) => ({ url, event: a as Attraction | null, docId: null as string | null })));
  const docs = [...tripDocs.map((d) => ({ url: d.url, event: null as Attraction | null, docId: d.id as string | null })), ...eventDocs];
  const linkFor = useTicketLinks(docs.map((d) => d.url));
  const removeDoc = async (id: string) => {
    const before = tripDocs;
    setTripDocs((prev) => prev.filter((d) => d.id !== id));
    try { await removeTripDocument(id); } catch { setTripDocs(before); }
  };

  return (
    <div className={['flex flex-col bg-white dark:bg-gray-900 h-full', sheet ? 'w-full min-h-0 flex-1' : 'w-60 border-r border-gray-200 dark:border-gray-800 shrink-0'].join(' ')}>
      {/* Phones: a clear title bar with a close button, always at the top. */}
      {sheet && onClose && (
        <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 px-4 py-3 shrink-0">
          <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100">Lodgings &amp; documents</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200">
            <X size={18} />
          </button>
        </div>
      )}
      <div className={['flex min-h-0 flex-1 flex-col', sheet ? 'overflow-y-auto' : ''].join(' ')}>
      <div className="border-b border-gray-200 dark:border-gray-800 shrink-0">
        <button
          onClick={() => setDocsOpen((o) => !o)}
          aria-expanded={docsOpen}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 bg-gray-50 dark:bg-gray-950/40 text-left"
        >
          <span className="flex items-center gap-2">
            <span className="font-semibold text-gray-700 dark:text-gray-200 text-sm whitespace-nowrap">Tickets &amp; documents</span>
            <span className="text-xs text-gray-400 bg-gray-200 dark:bg-gray-800 px-1.5 py-0.5 rounded-full">{docs.length}</span>
          </span>
          <ChevronDown size={14} className={['text-gray-400 transition-transform', docsOpen ? '' : '-rotate-90'].join(' ')} />
        </button>
        {docsOpen && (
          <div className="p-3 flex flex-col gap-2">
            {canUpload && !!tripId && (
              adding ? (
                <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/30 p-2 flex flex-col gap-1.5">
                  <label className="text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Attach to</label>
                  <select
                    value={chosenId}
                    onChange={(e) => setTargetId(e.target.value)}
                    className="w-full rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-1.5 py-1 text-xs text-gray-700 dark:text-gray-200"
                  >
                    <option value="">No event (whole trip)</option>
                    {eventChoices.map((a) => (
                      <option key={a.id} value={a.id}>{a.scheduled_date!.slice(5)} · {a.name}</option>
                    ))}
                  </select>
                  <div className="flex gap-1.5">
                    <label className={['flex-1 cursor-pointer rounded-md bg-blue-600 px-2 py-1 text-center text-xs font-semibold text-white hover:bg-blue-700', uploading ? 'opacity-60 pointer-events-none' : ''].join(' ')}>
                      {uploading ? 'Uploading…' : 'Choose file'}
                      <input type="file" accept="image/*,application/pdf" className="hidden" disabled={uploading}
                        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; handleFile(f); }} />
                    </label>
                    <button onClick={() => { setAdding(false); setUploadError(null); }} className="rounded-md border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs text-gray-500 dark:text-gray-400">Cancel</button>
                  </div>
                  {uploadError && <p className="text-[11px] font-medium text-red-500">{uploadError}</p>}
                </div>
              ) : (
                <button
                  onClick={() => setAdding(true)}
                  className="flex items-center justify-center gap-1 w-full rounded-lg border border-dashed border-gray-300 dark:border-gray-600 px-2 py-1.5 text-xs font-medium text-gray-500 dark:text-gray-400 hover:border-blue-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                >
                  <Plus size={12} />
                  Add document
                </button>
              )
            )}
            {docs.length === 0 ? (
              <p className="text-xs leading-relaxed text-gray-400 dark:text-gray-500 text-center py-1">
                Tickets and documents you attach to events show up here.
              </p>
            ) : (
              <div className="max-h-44 overflow-y-auto flex flex-col gap-1.5">{docs.map(({ url, event, docId }) => {
                const name = ticketFilename(url);
                const isImage = TICKET_IMAGE_EXTENSION_RE.test(name);
                return (
                  <div key={url} className="flex items-center gap-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-2 py-1.5">
                    <a href={linkFor(url)} target="_blank" rel="noopener noreferrer" className="shrink-0" title={`Open ${name}`}>
                      {isImage ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={linkFor(url)} alt={name} className="h-8 w-8 rounded-md object-cover border border-gray-200 dark:border-gray-700" />
                      ) : (
                        <div className="flex h-8 w-8 items-center justify-center rounded-md bg-gray-100 dark:bg-gray-700 text-gray-400"><FileText size={14} /></div>
                      )}
                    </a>
                    <div className="min-w-0 flex-1">
                      <a href={linkFor(url)} target="_blank" rel="noopener noreferrer" className="block truncate text-xs text-blue-600 dark:text-blue-400 hover:underline">{name}</a>
                      {event ? (
                        <button
                          onClick={() => onOpenEvent?.(event)}
                          className="block max-w-full truncate text-[10px] text-gray-400 dark:text-gray-500 hover:underline text-left"
                        >
                          {event.name}
                        </button>
                      ) : (
                        <span className="block text-[10px] text-gray-400 dark:text-gray-500">Whole trip</span>
                      )}
                    </div>
                    {docId && canUpload && (
                      <button onClick={() => void removeDoc(docId)} className="shrink-0 p-1 text-gray-400 hover:text-red-500" title="Remove"><X size={12} /></button>
                    )}
                  </div>
                );
              })}</div>
            )}
          </div>
        )}
      </div>
      <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950/40 shrink-0">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <h2 className="font-semibold text-gray-700 dark:text-gray-200 text-sm">Lodgings</h2>
            <span className="text-xs text-gray-400 dark:text-gray-400 bg-gray-200 dark:bg-gray-800 px-1.5 py-0.5 rounded-full">
              {hotels.length}
            </span>
          </div>
        </div>
        {readOnly ? (
          <div
            className="flex items-center justify-center gap-1.5 w-full bg-gray-200 dark:bg-gray-800 text-gray-400 dark:text-gray-500 text-xs font-semibold px-3 py-2 rounded-lg cursor-not-allowed"
            title="Unavailable while offline"
          >
            <Plus size={13} />
            Add lodging
          </div>
        ) : (
          <button
            onClick={onAddHotel}
            className="flex items-center justify-center gap-1.5 w-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-3 py-2 rounded-lg transition-colors"
          >
            <Plus size={13} />
            Add lodging
          </button>
        )}
      </div>

      <div className={['flex-1 p-3 flex flex-col gap-2', sheet ? 'pb-6' : 'pb-24 overflow-y-auto'].join(' ')}>
        {hotels.length === 0 ? (
          <div className="flex flex-col items-center justify-center flex-1 text-center text-gray-300 dark:text-gray-700 py-10 gap-2">
            <BedDouble size={28} strokeWidth={1.5} />
            <div className="text-xs leading-relaxed">
              No lodgings yet.<br />
              Add a lodging to track dates and price.
            </div>
          </div>
        ) : (
          hotels.map((hotel) => (
            <HotelCard key={hotel.id} hotel={hotel} onClick={() => onHotelClick(hotel)} />
          ))
        )}
      </div>
      </div>
    </div>
  );
}
