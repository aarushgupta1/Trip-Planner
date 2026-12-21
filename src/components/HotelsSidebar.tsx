'use client';

import { useState } from 'react';
import { Attraction, Hotel } from '@/lib/types';
import HotelCard from './HotelCard';
import { TICKET_IMAGE_EXTENSION_RE, ticketFilename } from '@/lib/tickets';
import { Plus, BedDouble, X, FileText, ChevronDown, Ticket } from 'lucide-react';

interface HotelsSidebarProps {
  hotels: Hotel[];
  attractions?: Attraction[];
  onOpenEvent?: (attraction: Attraction) => void;
  onAddHotel: () => void;
  onHotelClick: (hotel: Hotel) => void;
  onClose?: () => void;
  readOnly?: boolean;
}

export default function HotelsSidebar({
  hotels,
  attractions = [],
  onOpenEvent,
  onAddHotel,
  onHotelClick,
  onClose,
  readOnly = false,
}: HotelsSidebarProps) {
  const [docsOpen, setDocsOpen] = useState(true);
  // Every ticket or document attached to any event, newest events last.
  const docs = attractions
    .filter((a) => (a.ticket_urls?.length ?? 0) > 0)
    .sort((a, b) => (a.scheduled_date ?? '9999').localeCompare(b.scheduled_date ?? '9999') || (a.start_time ?? '').localeCompare(b.start_time ?? ''))
    .flatMap((a) => a.ticket_urls.map((url) => ({ url, event: a })));

  return (
    <div className="w-60 border-r border-gray-200 dark:border-gray-800 flex flex-col bg-white dark:bg-gray-900 shrink-0">
      <div className="border-b border-gray-200 dark:border-gray-800 shrink-0">
        <button
          onClick={() => setDocsOpen((o) => !o)}
          aria-expanded={docsOpen}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 bg-gray-50 dark:bg-gray-950/40 text-left"
        >
          <span className="flex items-center gap-2">
            <Ticket size={14} className="text-gray-500 dark:text-gray-400" />
            <span className="font-semibold text-gray-700 dark:text-gray-200 text-sm">Tickets &amp; documents</span>
            <span className="text-xs text-gray-400 bg-gray-200 dark:bg-gray-800 px-1.5 py-0.5 rounded-full">{docs.length}</span>
          </span>
          <ChevronDown size={14} className={['text-gray-400 transition-transform', docsOpen ? '' : '-rotate-90'].join(' ')} />
        </button>
        {docsOpen && (
          <div className="max-h-52 overflow-y-auto p-3 flex flex-col gap-1.5">
            {docs.length === 0 ? (
              <p className="text-xs leading-relaxed text-gray-400 dark:text-gray-500 text-center py-2">
                Tickets you attach to events show up here.
              </p>
            ) : (
              docs.map(({ url, event }) => {
                const name = ticketFilename(url);
                const isImage = TICKET_IMAGE_EXTENSION_RE.test(name);
                return (
                  <div key={url} className="flex items-center gap-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-2 py-1.5">
                    <a href={url} target="_blank" rel="noopener noreferrer" className="shrink-0" title={`Open ${name}`}>
                      {isImage ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={url} alt={name} className="h-8 w-8 rounded-md object-cover border border-gray-200 dark:border-gray-700" />
                      ) : (
                        <div className="flex h-8 w-8 items-center justify-center rounded-md bg-gray-100 dark:bg-gray-700 text-gray-400"><FileText size={14} /></div>
                      )}
                    </a>
                    <div className="min-w-0 flex-1">
                      <a href={url} target="_blank" rel="noopener noreferrer" className="block truncate text-xs text-blue-600 dark:text-blue-400 hover:underline">{name}</a>
                      <button
                        onClick={() => onOpenEvent?.(event)}
                        className="block max-w-full truncate text-[10px] text-gray-400 dark:text-gray-500 hover:underline text-left"
                      >
                        {event.name}
                      </button>
                    </div>
                  </div>
                );
              })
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
          {onClose && (
            <button
              onClick={onClose}
              className="sm:hidden p-1 rounded hover:bg-gray-200 dark:hover:bg-gray-800 text-gray-400 transition-colors"
            >
              <X size={14} />
            </button>
          )}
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

      <div className="flex-1 p-3 pb-20 flex flex-col gap-2 overflow-y-auto">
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
  );
}
