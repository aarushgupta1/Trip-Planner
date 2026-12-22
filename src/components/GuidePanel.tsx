'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import AeroPlaneIcon from './AeroPlaneIcon';
import { AudioLines, CalendarPlus, Check, Mic, Send, Square, Undo2, Volume2, X } from 'lucide-react';
import { addGuideEvents, askGuide } from '@/app/guide/actions';
import { deleteAttraction, restoreAttraction, updateAttraction } from '@/app/actions';
import { Attraction } from '@/lib/types';
import { AeroEdit, GuideMessage, GuideSuggestion } from '@/lib/guide';
import { CATEGORY_LABELS, formatDateFull, formatTime } from '@/lib/utils';
import { useTrip } from './TripProvider';
import { bargeInSupported, cleanForSpeech, createRecognizer, recognitionSupported, shouldInterrupt, speak, speechSupported, stopSpeaking, unlockSpeech, userSpeechAfterEcho, watchForVoice, type Recognizer } from '@/lib/voice';

interface ChatTurn extends GuideMessage {
  suggestions?: GuideSuggestion[];
  checked?: string[]; // places whose hours etc. were looked up live
  added?: Attraction[]; // events Aero saved to the calendar itself
  confirm?: GuideSuggestion[]; // a bigger batch waiting for "Add all"
  edits?: AeroEdit[]; // events Aero moved or deleted
  failed?: boolean;
}

export default function GuidePanel({
  tripId,
  chatEnabled,
  placesEnabled,
  attractions,
  onAddSuggestion,
  onEventsAdded,
  onEventRemoved,
  onEventUpdated,
  onClose,
}: {
  tripId: string;
  chatEnabled: boolean;
  placesEnabled: boolean;
  attractions: Attraction[];
  onAddSuggestion: (s: GuideSuggestion) => void;
  onEventsAdded: (events: Attraction[]) => void;
  onEventRemoved: (id: string) => void;
  onEventUpdated: (event: Attraction) => void;
  onClose: () => void;
}) {
  const { dates } = useTrip();
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState('');
  const [isPending, startTransition] = useTransition();
  const [undone, setUndone] = useState<Set<string>>(new Set());
  const [addingAll, setAddingAll] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  // Voice, using the browser's own speech tools:
  //  - Dictation (the mic): your words are typed into the box as you speak, and
  //    you send the message yourself.
  //  - Voice mode: a hands-free conversation. Aero listens, sends when you
  //    pause, reads its answer aloud, then listens again until you end it.
  type Mode = 'off' | 'dictate' | 'voice';
  const [canListen] = useState(() => recognitionSupported());
  const [canSpeak] = useState(() => speechSupported());
  const [mode, setModeState] = useState<Mode>('off');
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const modeRef = useRef<Mode>('off');
  const recognizer = useRef<Recognizer | null>(null);
  const silentTurns = useRef(0);
  const inputRef = useRef('');
  const listenRef = useRef<(kind: 'dictate' | 'voice') => void>(() => {});
  const sendRef = useRef<(t: string) => void>(() => {});
  // Talking over Aero: while Aero speaks, a second recognizer listens for you
  // cutting in. 'watching' = Aero is speaking; 'capturing' = you cut in and
  // your sentence is being taken down.
  const [bargeSupported] = useState(() => bargeInSupported());
  const bargeRec = useRef<Recognizer | null>(null);
  const bargeState = useRef<'idle' | 'watching' | 'capturing'>('idle');
  const bargeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bargeText = useRef('');
  const bargeVad = useRef<(() => void) | null>(null);
  const spokenRef = useRef('');
  useEffect(() => { inputRef.current = input; });
  const setMode = (m: Mode) => { modeRef.current = m; setModeState(m); };
  // Stop listening and talking if the panel closes.
  useEffect(() => () => {
    modeRef.current = 'off';
    recognizer.current?.abort();
    bargeState.current = 'idle';
    if (bargeTimer.current) clearTimeout(bargeTimer.current);
    bargeVad.current?.();
    bargeRec.current?.abort();
    stopSpeaking();
  }, []);

  const stopBarge = () => {
    if (bargeTimer.current) clearTimeout(bargeTimer.current);
    bargeTimer.current = null;
    bargeState.current = 'idle';
    bargeVad.current?.();
    bargeVad.current = null;
    const r = bargeRec.current;
    bargeRec.current = null;
    r?.abort();
  };

  // You finished cutting in: send what you said, or just carry on listening.
  const finishBarge = () => {
    const text = bargeText.current.trim();
    stopBarge();
    setListening(false);
    if (modeRef.current !== 'voice') return;
    if (text) { silentTurns.current = 0; sendRef.current(text); }
    else listenRef.current('voice');
  };

  const startBarge = (spoken: string) => {
    if (!bargeSupported || modeRef.current !== 'voice') return;
    stopBarge();
    spokenRef.current = spoken;
    bargeText.current = '';
    bargeState.current = 'watching';
    // The microphone's level (with Aero's own voice cancelled out) is the quick
    // trigger; the recognizer below keeps taking down the words.
    bargeVad.current = watchForVoice(() => {
      if (bargeState.current !== 'watching') return;
      bargeState.current = 'capturing';
      stopTalking();
      setListening(true);
      if (bargeTimer.current) clearTimeout(bargeTimer.current);
      // If the words haven't come through the watcher by now, listen afresh.
      bargeTimer.current = setTimeout(() => {
        if (bargeText.current) return;
        stopBarge();
        setListening(false);
        if (modeRef.current === 'voice') listenRef.current('voice');
      }, 1200);
    });
    const run = () => {
      if (bargeState.current === 'idle') return;
      const rec = createRecognizer();
      if (!rec) { bargeState.current = 'idle'; return; }
      rec.lang = navigator.language || 'en-US';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (e) => {
        let text = '';
        for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
        const heard = text.trim();
        if (bargeState.current === 'watching') {
          if (!shouldInterrupt(heard, spokenRef.current)) return;
          bargeState.current = 'capturing';
          stopTalking();
          setListening(true);
        }
        if (bargeState.current === 'capturing') {
          bargeText.current = userSpeechAfterEcho(heard, spokenRef.current);
          setInput(bargeText.current);
          if (bargeTimer.current) clearTimeout(bargeTimer.current);
          bargeTimer.current = setTimeout(finishBarge, 1400); // you paused: send it
        }
      };
      rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') stopBarge();
      };
      rec.onend = () => {
        if (bargeRec.current !== rec) return; // stopped on purpose
        if (bargeState.current === 'capturing') { finishBarge(); return; }
        if (bargeState.current === 'watching') setTimeout(run, 150); // the browser stops after a pause; carry on
      };
      bargeRec.current = rec;
      try { rec.start(); } catch { bargeState.current = 'idle'; }
    };
    run();
  };

  const stopTalking = () => { stopSpeaking(); setSpeaking(false); };

  const listen = (kind: 'dictate' | 'voice') => {
    const rec = createRecognizer();
    if (!rec) { setMode('off'); return; }
    rec.lang = navigator.language || 'en-US';
    rec.continuous = kind === 'dictate';
    rec.interimResults = true;
    const base = kind === 'dictate' ? inputRef.current.trim() : '';
    let heard = '';
    rec.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      heard = text.trim();
      setInput(kind === 'dictate' ? (base ? `${base} ` : '') + heard : heard);
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        setVoiceError('To talk to Aero, you must allow microphone access in your browser’s site settings.');
        setMode('off');
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        setVoiceError('Couldn’t use the microphone. Try again.');
        setMode('off');
      }
    };
    rec.onend = () => {
      setListening(false);
      recognizer.current = null;
      if (modeRef.current !== kind) return; // you ended it
      if (heard) silentTurns.current = 0;
      else if (++silentTurns.current >= 3) {
        setMode('off');
        setVoiceError(kind === 'voice' ? 'Voice mode ended because I didn’t hear anything.' : 'Dictation stopped because I didn’t hear anything.');
        return;
      }
      if (kind === 'dictate') { listenRef.current('dictate'); return; } // the browser stops after a pause; carry on
      if (heard) sendRef.current(heard);
      else listenRef.current('voice');
    };
    recognizer.current = rec;
    try { rec.start(); setListening(true); } catch { setVoiceError('Couldn’t start the microphone.'); setMode('off'); }
  };

  const endVoice = () => {
    stopBarge();
    setMode('off');
    recognizer.current?.abort();
    setListening(false);
  };

  const toggleDictation = () => {
    if (mode === 'dictate') { endVoice(); return; }
    if (mode === 'voice') endVoice();
    stopTalking();
    unlockSpeech();
    setVoiceError(null);
    silentTurns.current = 0;
    setMode('dictate');
    listen('dictate');
  };

  const toggleVoiceMode = () => {
    if (mode === 'voice') { endVoice(); stopTalking(); return; }
    if (mode === 'dictate') endVoice();
    stopTalking();
    unlockSpeech();
    setVoiceError(null);
    silentTurns.current = 0;
    setMode('voice');
    listen('voice');
  };

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, isPending]);

  const undoAdded = async (id: string) => {
    try {
      await deleteAttraction(id);
      onEventRemoved(id);
      setUndone((prev) => new Set(prev).add(id));
    } catch {
      setTurns((prev) => [...prev, { role: 'assistant', content: "Couldn't undo that. Delete it from the calendar instead.", failed: true }]);
    }
  };

  // Put a change Aero made back the way it was.
  const undoEdit = async (e: AeroEdit) => {
    const id = e.before.id;
    try {
      if (e.kind === 'moved') {
        await updateAttraction(id, { scheduled_date: e.before.scheduled_date, start_time: e.before.start_time, end_time: e.before.end_time }, null);
        onEventUpdated(e.before);
      } else {
        const restored = await restoreAttraction(e.before);
        onEventsAdded([restored]);
      }
      setUndone((prev) => new Set(prev).add(`edit:${id}`));
    } catch {
      setTurns((prev) => [...prev, { role: 'assistant', content: "Couldn't undo that. Try changing it on the calendar instead.", failed: true }]);
    }
  };

  const confirmAll = async (turnIndex: number, events: GuideSuggestion[]) => {
    setAddingAll(true);
    const result = await addGuideEvents(tripId, events).catch(() => ({ error: "Couldn't add those. Try again." }) as const);
    setAddingAll(false);
    if ('error' in result) {
      setTurns((prev) => [...prev, { role: 'assistant', content: result.error, failed: true }]);
      return;
    }
    onEventsAdded(result.added);
    setTurns((prev) => prev.map((t, i) => (i === turnIndex ? { ...t, confirm: undefined, added: result.added } : t)));
  };

  const send = (text: string) => {
    const content = text.trim();
    if (!content || isPending) return;
    stopBarge();
    stopTalking();
    if (modeRef.current === 'dictate') endVoice();
    const next: ChatTurn[] = [...turns.filter((t) => !t.failed), { role: 'user', content }];
    setTurns(next);
    setInput('');
    startTransition(async () => {
      const result = await askGuide(tripId, next.map(({ role, content: c }) => ({ role, content: c })));
      setTurns((prev) =>
        'error' in result
          ? [...prev, { role: 'assistant', content: result.error, failed: true }]
          : [...prev, { role: 'assistant', content: result.reply, suggestions: result.suggestions, checked: result.checked, added: result.added, confirm: result.confirm, edits: result.edits }]
      );
      if (!('error' in result)) {
        if (result.added.length > 0) onEventsAdded(result.added);
        for (const e of result.edits) {
          if (e.kind === 'moved') onEventUpdated(e.after);
          else onEventRemoved(e.before.id);
        }
      }
      const inVoice = modeRef.current === 'voice';
      if ('error' in result) {
        if (inVoice) listenRef.current('voice');
      } else if (inVoice) {
        // Read the answer, then listen for your next question.
        const spoken = cleanForSpeech(result.reply);
        speak(result.reply, (on) => {
          setSpeaking(on);
          if (on) { startBarge(spoken); return; }
          if (bargeState.current === 'capturing') return; // you cut in; your sentence is being taken
          stopBarge();
          if (modeRef.current === 'voice') listenRef.current('voice');
        });
      }
    });
  };

  useEffect(() => { sendRef.current = send; listenRef.current = listen; });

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
                  Ask Aero anything about this trip or to create, move, and delete events
                </p>
                {placesEnabled && (
                  <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                    I know your plans, lodgings and weather, and can look up hours, ratings and prices on Google Maps and forecasts on Open-Meteo. Double-check before you go.
                  </p>
                )}
                {!chatEnabled && (
                  <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                    Aero’s chat isn’t switched on for this app yet.
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2 max-sm:hidden">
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
                {t.added && t.added.length > 0 && (
                  <ul className="mt-2 space-y-1.5">
                    {t.added.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-2 rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-xs dark:border-green-900 dark:bg-green-950/30">
                        <span className="inline-flex min-w-0 items-center gap-1.5 text-green-800 dark:text-green-300">
                          <Check size={13} className="shrink-0" />
                          <span className="truncate">
                            {undone.has(a.id) ? <s>{a.name}</s> : a.name}
                            {a.scheduled_date ? ` · ${formatDateFull(a.scheduled_date)}` : ''}
                            {a.start_time ? ` · ${formatTime(a.start_time)}` : ''}
                          </span>
                        </span>
                        {undone.has(a.id) ? (
                          <span className="shrink-0 text-gray-400">Removed</span>
                        ) : (
                          <button onClick={() => undoAdded(a.id)} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-green-300 px-2 py-1 font-semibold text-green-800 hover:bg-green-100 dark:border-green-800 dark:text-green-300 dark:hover:bg-green-900/40">
                            <Undo2 size={11} /> Undo
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {t.edits && t.edits.length > 0 && (
                  <ul className="mt-2 space-y-1.5">
                    {t.edits.map((e) => {
                      const key = `edit:${e.before.id}`;
                      const gone = undone.has(key);
                      return (
                        <li key={key} className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs dark:border-amber-900 dark:bg-amber-950/30">
                          <span className="min-w-0 truncate text-amber-900 dark:text-amber-200">
                            {e.kind === 'deleted'
                              ? <>Deleted <strong className="font-semibold">{e.before.name}</strong></>
                              : <>Moved <strong className="font-semibold">{e.before.name}</strong> to {e.after.scheduled_date ? formatDateFull(e.after.scheduled_date) : 'no day'}{e.after.start_time ? ` · ${formatTime(e.after.start_time)}` : ''}</>}
                          </span>
                          {gone ? (
                            <span className="shrink-0 text-gray-400">Undone</span>
                          ) : (
                            <button onClick={() => undoEdit(e)} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-300 px-2 py-1 font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:text-amber-200 dark:hover:bg-amber-900/40">
                              <Undo2 size={11} /> Undo
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {t.confirm && t.confirm.length > 0 && (
                  <div className="mt-2 rounded-xl border border-blue-200 p-3 dark:border-blue-900">
                    <p className="text-xs font-semibold text-gray-900 dark:text-gray-100">Add these {t.confirm.length} events?</p>
                    <ul className="mt-1.5 space-y-1 text-xs text-gray-600 dark:text-gray-300">
                      {t.confirm.map((c, j) => (
                        <li key={j} className="truncate">
                          {c.name} · {formatDateFull(c.date)}{c.start_time ? ` · ${formatTime(c.start_time)}` : ''}
                        </li>
                      ))}
                    </ul>
                    <div className="mt-2.5 flex gap-2">
                      <button
                        onClick={() => confirmAll(i, t.confirm!)}
                        disabled={addingAll}
                        className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        <CalendarPlus size={13} /> {addingAll ? 'Adding…' : 'Add all'}
                      </button>
                      <button
                        onClick={() => setTurns((prev) => prev.map((x, k) => (k === i ? { ...x, confirm: undefined } : x)))}
                        disabled={addingAll}
                        className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
                      >
                        Not now
                      </button>
                    </div>
                  </div>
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

          {mode === 'voice' ? (
            <div className="flex items-center justify-between gap-3 border-t border-gray-100 bg-blue-50/60 px-4 py-3 text-sm dark:border-gray-800 dark:bg-blue-950/20">
              <span className="inline-flex min-w-0 items-center gap-2 text-blue-800 dark:text-blue-200">
                <span className="flex h-4 items-end gap-0.5" aria-hidden>
                  {[0, 1, 2, 3].map((i) => (
                    <span key={i} className={['w-0.5 rounded-full bg-current', listening || speaking ? 'animate-pulse' : 'opacity-40'].join(' ')} style={{ height: `${6 + ((i * 5) % 9)}px`, animationDelay: `${i * 140}ms` }} />
                  ))}
                </span>
                <span className="truncate font-medium">
                  {speaking ? 'Aero is speaking…' : isPending ? 'Thinking…' : listening ? (input ? input : 'Listening…') : 'Getting ready…'}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <button onClick={toggleVoiceMode} className="rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-700">End</button>
              </span>
            </div>
          ) : (speaking || voiceError) && (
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
              placeholder={mode === 'voice' ? 'Voice mode is on' : mode === 'dictate' ? 'Listening… tap the mic when you’re done' : chatEnabled ? 'Ask about a day, place or plan…' : 'Chat is off'}
              className="max-h-28 min-h-[40px] flex-1 resize-none placeholder:text-xs placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100"
            />
            {canListen && (
              <button
                type="button"
                onClick={toggleDictation}
                disabled={!chatEnabled || mode === 'voice'}
                aria-pressed={mode === 'dictate'}
                aria-label={mode === 'dictate' ? 'Stop dictating' : 'Dictate a message'}
                title={mode === 'dictate' ? 'Listening… tap to stop. You send it yourself.' : 'Dictate: speak your message, then send it yourself'}
                className={['flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors disabled:opacity-40', mode === 'dictate' ? 'animate-pulse border-red-600 bg-red-600 text-white' : 'border-gray-200 text-gray-600 hover:border-blue-600 hover:text-blue-600 dark:border-gray-700 dark:text-gray-300'].join(' ')}
              >
                {mode === 'dictate' ? <Square size={14} fill="currentColor" /> : <Mic size={16} />}
              </button>
            )}
            {canListen && canSpeak && (
              <button
                type="button"
                onClick={toggleVoiceMode}
                disabled={!chatEnabled}
                aria-pressed={mode === 'voice'}
                aria-label={mode === 'voice' ? 'End voice mode' : 'Start voice mode'}
                title={mode === 'voice' ? 'End voice mode' : 'Voice mode: talk with Aero hands-free'}
                className={['flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors disabled:opacity-40', mode === 'voice' ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-200 text-gray-600 hover:border-blue-600 hover:text-blue-600 dark:border-gray-700 dark:text-gray-300'].join(' ')}
              >
                <AudioLines size={16} />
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
          <p className="px-4 pb-2 text-center text-[10px] text-gray-400 dark:text-gray-500">Double-check important information as Aero is AI.</p>
      </>
    </>
  );
}
