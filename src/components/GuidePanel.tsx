'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import AeroPlaneIcon from './AeroPlaneIcon';
import { CalendarPlus, Mic, Send, Square, Volume2, VolumeX, X } from 'lucide-react';
import { askGuide } from '@/app/guide/actions';
import { Attraction } from '@/lib/types';
import { GuideMessage, GuideSuggestion } from '@/lib/guide';
import { CATEGORY_LABELS, formatDateFull, formatTime } from '@/lib/utils';
import { useTrip } from './TripProvider';
import { createRecognizer, recognitionSupported, speak, speechSupported, stopSpeaking, unlockSpeech, type Recognizer } from '@/lib/voice';

interface ChatTurn extends GuideMessage {
  suggestions?: GuideSuggestion[];
  checked?: string[]; // places whose hours etc. were looked up live
  failed?: boolean;
}

export default function GuidePanel({
  tripId,
  chatEnabled,
  placesEnabled,
  attractions,
  onAddSuggestion,
  onClose,
}: {
  tripId: string;
  chatEnabled: boolean;
  placesEnabled: boolean;
  attractions: Attraction[];
  onAddSuggestion: (s: GuideSuggestion) => void;
  onClose: () => void;
}) {
  const { dates } = useTrip();
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState('');
  const [isPending, startTransition] = useTransition();
  const endRef = useRef<HTMLDivElement>(null);

  // Voice: tap the mic to talk (sends when you pause), and the speaker switch
  // has Aero read its replies aloud. Both use the browser's own speech tools.
  const [canListen] = useState(() => recognitionSupported());
  const [canSpeak] = useState(() => speechSupported());
  const [speakReplies, setSpeakReplies] = useState(() => {
    try { return localStorage.getItem('aero-speak') === '1'; } catch { return false; }
  });
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognizer = useRef<Recognizer | null>(null);
  const speakRepliesRef = useRef(speakReplies);
  useEffect(() => { speakRepliesRef.current = speakReplies; }, [speakReplies]);
  // Stop listening and talking if the panel closes.
  useEffect(() => () => { recognizer.current?.abort(); stopSpeaking(); }, []);

  const toggleSpeakReplies = () => {
    const next = !speakReplies;
    setSpeakReplies(next);
    try { localStorage.setItem('aero-speak', next ? '1' : '0'); } catch {}
    if (next) unlockSpeech();
    else { stopSpeaking(); setSpeaking(false); }
  };

  const stopTalking = () => { stopSpeaking(); setSpeaking(false); };

  const toggleListening = () => {
    if (listening) { recognizer.current?.stop(); return; }
    const rec = createRecognizer();
    if (!rec) return;
    stopTalking(); // don't listen to Aero's own voice
    unlockSpeech();
    setVoiceError(null);
    rec.lang = navigator.language || 'en-US';
    rec.continuous = false;
    rec.interimResults = true;
    let heard = '';
    rec.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      heard = text.trim();
      setInput(heard);
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setVoiceError('Microphone access is blocked. Allow it in your browser’s site settings to talk to Aero.');
      else if (e.error === 'no-speech') setVoiceError('I didn’t hear anything. Tap the mic and try again.');
      else if (e.error !== 'aborted') setVoiceError('Couldn’t use the microphone. Try again.');
    };
    rec.onend = () => {
      setListening(false);
      recognizer.current = null;
      if (heard) sendRef.current(heard);
    };
    recognizer.current = rec;
    try { rec.start(); setListening(true); } catch { setVoiceError('Couldn’t start the microphone.'); }
  };

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, isPending]);

  const sendRef = useRef<(t: string) => void>(() => {});
  const send = (text: string) => {
    const content = text.trim();
    if (!content || isPending) return;
    stopTalking();
    if (speakRepliesRef.current) unlockSpeech();
    const next: ChatTurn[] = [...turns.filter((t) => !t.failed), { role: 'user', content }];
    setTurns(next);
    setInput('');
    startTransition(async () => {
      const result = await askGuide(tripId, next.map(({ role, content: c }) => ({ role, content: c })));
      setTurns((prev) =>
        'error' in result
          ? [...prev, { role: 'assistant', content: result.error, failed: true }]
          : [...prev, { role: 'assistant', content: result.reply, suggestions: result.suggestions, checked: result.checked }]
      );
      if (!('error' in result) && speakRepliesRef.current) speak(result.reply, setSpeaking);
    });
  };

  useEffect(() => { sendRef.current = send; });

  const firstEmptyDay = dates.find((d) => !attractions.some((a) => a.scheduled_date === d));
  const starters = [
    firstEmptyDay ? `What should we do on ${formatDateFull(firstEmptyDay)}?` : 'What should we add to this trip?',
    'Is my plan too packed anywhere?',
    'Backup ideas in case it rains',
    'Where should we eat near our lodging?',
  ];

  return (
    <>
      <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3 dark:border-gray-800">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100">Aero</h2>
          <AeroPlaneIcon size={15} />
        </div>
        <div className="flex items-center gap-1">
          {canSpeak && (
            <button
              onClick={toggleSpeakReplies}
              aria-pressed={speakReplies}
              aria-label={speakReplies ? 'Turn off spoken replies' : 'Have Aero read replies aloud'}
              title={speakReplies ? 'Aero reads replies aloud (tap to turn off)' : 'Have Aero read replies aloud'}
              className={['rounded-lg p-1.5 transition-colors', speakReplies ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300' : 'text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'].join(' ')}
            >
              {speakReplies ? <Volume2 size={16} /> : <VolumeX size={16} />}
            </button>
          )}
        <button onClick={onClose} aria-label="Close Aero" className="rounded-lg p-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200">
          <X size={18} />
        </button>
        </div>
      </div>

      <>
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
            {turns.length === 0 && (
              <div>
                <p className="font-serif text-lg leading-snug text-gray-900 dark:text-gray-100">
                  Ask Aero anything about this trip.
                </p>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {placesEnabled
                    ? 'I know your plans, lodgings and weather, and can look up hours, ratings and prices on Google Maps and forecasts on Open-Meteo. Double-check before you go.'
                    : 'I can see your days, lodgings and weather, so my ideas fit what you’ve already planned. Double-check opening hours before you go.'}
                </p>
                {!chatEnabled && (
                  <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                    Aero’s chat isn’t switched on for this app yet.
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  {starters.map((s) => (
                    <button
                      key={s}
                      disabled={!chatEnabled}
                      onClick={() => send(s)}
                      className="rounded-full border border-gray-200 px-3 py-1.5 text-left text-xs text-gray-600 transition-colors hover:border-blue-600 hover:text-blue-600 disabled:opacity-40 dark:border-gray-700 dark:text-gray-300"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {turns.map((t, i) => (
              <div key={i} className={t.role === 'user' ? 'flex justify-end' : ''}>
                <div
                  className={[
                    'max-w-[92%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed',
                    t.role === 'user'
                      ? 'bg-blue-600 text-white'
                      : t.failed
                        ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                        : 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-100',
                  ].join(' ')}
                >
                  {t.content}
                </div>
                {t.checked && t.checked.length > 0 && (
                  <p className="mt-1.5 text-[11px] text-gray-400 dark:text-gray-500">
                    Checked live on Google Maps: {t.checked.join(', ')}
                  </p>
                )}
                {t.suggestions && t.suggestions.length > 0 && (
                  <ul className="mt-2 space-y-2">
                    {t.suggestions.map((s, j) => (
                      <li key={j} className="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{s.name}</p>
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                              {formatDateFull(s.date)}
                              {s.start_time ? ` · ${formatTime(s.start_time)}` : ''} · {CATEGORY_LABELS[s.category]}
                            </p>
                          </div>
                          <button
                            onClick={() => onAddSuggestion(s)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-gray-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-gray-700 dark:bg-gray-100 dark:text-gray-900 dark:hover:bg-gray-300"
                          >
                            <CalendarPlus size={13} />
                            Add
                          </button>
                        </div>
                        {s.description && <p className="mt-1.5 text-xs text-gray-600 dark:text-gray-300">{s.description}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}

            {isPending && (
              <div className="inline-flex gap-1 rounded-2xl bg-gray-100 px-3.5 py-3 dark:bg-gray-800" aria-label="Aero is thinking">
                {[0, 1, 2].map((d) => (
                  <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-gray-400" style={{ animationDelay: `${d * 120}ms` }} />
                ))}
              </div>
            )}
            <div ref={endRef} />
          </div>

          {(speaking || voiceError) && (
            <div className="flex items-center justify-between gap-2 border-t border-gray-100 px-4 py-2 text-xs dark:border-gray-800">
              {voiceError ? (
                <p className="font-medium text-red-600 dark:text-red-400">{voiceError}</p>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5 text-blue-700 dark:text-blue-300"><Volume2 size={13} className="animate-pulse" /> Aero is speaking…</span>
                  <button onClick={stopTalking} className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 font-semibold text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800">
                    <Square size={10} fill="currentColor" /> Stop
                  </button>
                </>
              )}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
            className="flex items-end gap-2 border-t border-gray-100 p-3 dark:border-gray-800"
          >
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send(input);
                }
              }}
              rows={1}
              maxLength={2000}
              disabled={!chatEnabled}
              placeholder={listening ? 'Listening…' : chatEnabled ? 'Ask about a day, a place, a plan…' : 'Chat is off'}
              className="max-h-28 min-h-[40px] flex-1 resize-none placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100"
            />
            {canListen && (
              <button
                type="button"
                onClick={toggleListening}
                disabled={!chatEnabled || isPending}
                aria-pressed={listening}
                aria-label={listening ? 'Stop listening' : 'Talk to Aero'}
                title={listening ? 'Listening… tap to stop' : 'Talk to Aero'}
                className={['flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors disabled:opacity-40', listening ? 'animate-pulse border-red-600 bg-red-600 text-white' : 'border-gray-200 text-gray-600 hover:border-blue-600 hover:text-blue-600 dark:border-gray-700 dark:text-gray-300'].join(' ')}
              >
                <Mic size={16} />
              </button>
            )}
            <button
              type="submit"
              disabled={!chatEnabled || isPending || !input.trim()}
              aria-label="Send"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40"
            >
              <Send size={16} />
            </button>
          </form>
      </>
    </>
  );
}
