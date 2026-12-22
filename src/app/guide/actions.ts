'use server';

import { createSupabaseServer } from '@/lib/supabase/server';
import { getPadText } from '@/app/pad/actions';
import { createAttractionObject, deleteAttraction, getAttractions, getDayNotes, getHotels, updateAttraction } from '@/app/actions';
import { Attraction } from '@/lib/types';
import { findTimeConflict, timeToMinutes, minutesToTime } from '@/lib/timeUtils';
import { getTrip } from '@/app/trips/actions';
import { generateTripDates } from '@/lib/trip';
import { getWeatherForDates } from '@/lib/weather';
import { checkItinerary } from '@/lib/itineraryCheck';
import { formatPlaceForModel, lookupPlace } from '@/lib/places';
import {
  GuideMessage,
  GuideSuggestion,
  LOOKUP_PLACE_TOOL,
  SUGGEST_EVENTS_TOOL,
  suggestEventsToolFor,
  addToCalendarToolFor,
  ADD_TO_CALENDAR_NAME,
  AUTO_ADD_MAX,
  wantsToAdd,
  MOVE_EVENT_TOOL,
  DELETE_EVENT_TOOL,
  MAX_EDITS_PER_ANSWER,
  type AeroEdit,
  buildGuideContext,
  buildGuideSystemPrompt,
  parseSuggestions,
  validateGuideMessages,
  stripMarkdown,
} from '@/lib/guide';
import { categoriesForTripType } from '@/lib/utils';

const DEFAULT_MODEL = 'claude-haiku-5-5';
const DEFAULT_DAILY_LIMIT = 40;
// Everyone combined, per UTC day — a ceiling on total spend. Tunable per deployment.
const DEFAULT_GLOBAL_DAILY_LIMIT = 300;
const MAX_OUTPUT_TOKENS = 2000;
// Live lookups cost real money, so each answer is capped. Tunable per deployment.
const DEFAULT_MAX_LOOKUPS = 3;
const MAX_TOOL_ROUNDS = 4;

// `checked` lists places whose facts were looked up live for this answer.
// `added` are events Aero saved straight to the calendar; `confirm` are events
// it wants the user to approve first (too many to add without asking).
export type GuideResult =
  | { reply: string; suggestions: GuideSuggestion[]; checked: string[]; added: Attraction[]; confirm: GuideSuggestion[]; edits: AeroEdit[] }
  | { error: string };

function createFromSuggestion(tripId: string, s: GuideSuggestion): Promise<Attraction> {
  return createAttractionObject(
    {
      trip_id: tripId,
      name: s.name,
      description: s.description || null,
      category: s.category,
      scheduled_date: s.date,
      start_time: s.start_time || null,
      end_time: s.end_time || null,
      notes: null,
      location: s.location || null,
      opening_hours: s.opening_hours || null,
      open_days: s.open_days || null,
    },
    null
  );
}

// The "Add all" button on a confirmation. The events come back from the browser,
// so they're checked again here: only real trip days and valid categories.
export async function addGuideEvents(tripId: string, raw: GuideSuggestion[]): Promise<{ added: Attraction[] } | { error: string }> {
  const trip = await getTrip(tripId);
  if (!trip) return { error: "You don't have access to this trip." };
  const events = parseSuggestions({ events: raw }, generateTripDates(trip), categoriesForTripType(trip.trip_type));
  if (events.length === 0) return { error: 'Nothing valid to add.' };
  const added: Attraction[] = [];
  try {
    for (const e of events) added.push(await createFromSuggestion(tripId, e));
  } catch {
    return { error: added.length ? `Added ${added.length}, then something went wrong.` : "Couldn't add those. Try again." };
  }
  return { added };
}

export async function isGuideEnabled(): Promise<boolean> {
  return !!process.env.ANTHROPIC_API_KEY;
}

export async function isPlaceLookupEnabled(): Promise<boolean> {
  return !!process.env.GOOGLE_PLACES_API_KEY;
}

// One turn of the chat. Everything the model sees about the trip is re-read
// from the database here (as the signed-in user, so Row Level Security
// applies) — never taken from the browser — and the API key never leaves the
// server.
export async function askGuide(tripId: string, rawMessages: GuideMessage[]): Promise<GuideResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return { error: 'Aero isn’t set up yet (missing ANTHROPIC_API_KEY on the server).' };

  const messages = validateGuideMessages(rawMessages);
  if (!messages) return { error: 'Something was off with that message — try again.' };

  const trip = await getTrip(tripId);
  if (!trip) return { error: "You don't have access to this trip." };

  const supabase = await createSupabaseServer();
  const limit = Number(process.env.GUIDE_DAILY_LIMIT) || DEFAULT_DAILY_LIMIT;
  const globalLimit = Number(process.env.GUIDE_GLOBAL_DAILY_LIMIT) || DEFAULT_GLOBAL_DAILY_LIMIT;
  const { data: usage, error: limitError } = await supabase.rpc('bump_guide_usage', {
    p_limit: limit,
    p_global_limit: globalLimit,
  });
  if (limitError) return { error: 'Aero is unavailable right now.' };
  if (usage === 'global_limit') {
    return { error: 'Aero has hit its daily limit across all users and is resting until tomorrow (UTC). The rest of the app still works.' };
  }
  if (usage !== 'ok') return { error: `You've reached today's limit of ${limit} questions to Aero. It resets tomorrow (UTC).` };

  const dates = generateTripDates(trip);
  const [attractions, hotels, dayNotes, weather, pad] = await Promise.all([
    getAttractions(tripId),
    getHotels(tripId),
    getDayNotes(tripId),
    getWeatherForDates(trip).catch(() => ({})),
    getPadText(tripId),
  ]);
  const issues = checkItinerary({ dates, attractions, hotels });
  const placesKey = process.env.GOOGLE_PLACES_API_KEY;
  const lookupEnabled = !!placesKey;
  const system = buildGuideSystemPrompt(buildGuideContext({ trip, attractions, hotels, dayNotes, weather, issues, pad }), { lookupEnabled, tripType: trip.trip_type });
  const maxLookups = Number(process.env.GUIDE_MAX_LOOKUPS) || DEFAULT_MAX_LOOKUPS;

  type Block = { type: string; id?: string; text?: string; name?: string; input?: unknown };
  type ApiMessage = { role: 'user' | 'assistant'; content: string | unknown[] };
  type Outcome = { ok: true; blocks: Block[]; stopReason: string | null } | { ok: false; error: string };

  const call = async (history: ApiMessage[], opts: { withTools: boolean }): Promise<Outcome> => {
    const tools: unknown[] = [];
    if (opts.withTools) tools.push(suggestEventsToolFor(trip.trip_type), addToCalendarToolFor(trip.trip_type), MOVE_EVENT_TOOL, DELETE_EVENT_TOOL);
    if (opts.withTools && lookupEnabled) tools.push(LOOKUP_PLACE_TOOL);
    let res: Response;
    try {
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: process.env.GUIDE_MODEL || DEFAULT_MODEL,
          max_tokens: MAX_OUTPUT_TOKENS,
          system,
          messages: history,
          ...(tools.length ? { tools } : {}),
        }),
        signal: AbortSignal.timeout(45_000),
      });
    } catch {
      return { ok: false, error: "Couldn't reach Aero — check your connection and try again." };
    }
    if (!res.ok) {
      // Details stay in the server log; the user gets a plain message.
      console.error('Aero request failed', res.status, await res.text().catch(() => ''));
      return {
        ok: false,
        error: res.status === 429 ? 'Aero is busy right now — try again in a moment.' : 'Aero ran into a problem. Try again.',
      };
    }
    const data = (await res.json()) as { content?: Block[]; stop_reason?: string };
    return { ok: true, blocks: data.content ?? [], stopReason: data.stop_reason ?? null };
  };

  const textOf = (blocks: Block[]) =>
    blocks
      .filter((b) => b.type === 'text' && b.text)
      .map((b) => b.text)
      .join('\n\n')
      .trim();
  const suggestionsOf = (blocks: Block[]) =>
    blocks
      .filter((b) => b.type === 'tool_use' && b.name === SUGGEST_EVENTS_TOOL.name)
      .flatMap((b) => parseSuggestions(b.input, dates, categoriesForTripType(trip.trip_type)));

  // The conversation, extended each time Aero asks to look something up: its
  // request goes in, the live result comes back, and it continues.
  const history: ApiMessage[] = [...messages];
  const lastUserText = messages[messages.length - 1]?.content ?? '';
  const addRequested = wantsToAdd(lastUserText);
  const suggestions: GuideSuggestion[] = [];
  const checked: string[] = [];
  const added: Attraction[] = [];
  const confirm: GuideSuggestion[] = [];
  const edits: AeroEdit[] = [];
  // The events as they are right now, kept up to date as Aero changes them.
  const current: Attraction[] = [...attractions];
  const resolveEvent = (ref: unknown): Attraction | null => {
    const r = String(ref ?? '').replace(/^#/, '').toLowerCase().trim();
    if (r.length < 6) return null;
    const hits = current.filter((a) => a.id.toLowerCase().startsWith(r));
    return hits.length === 1 ? hits[0] : null;
  };
  let lookups = 0;
  let reply = '';

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const out = await call(history, { withTools: true });
    if (!out.ok) return { error: out.error };
    const text = textOf(out.blocks);
    if (text) reply = text;

    const lookupCalls = out.blocks.filter((b) => b.type === 'tool_use' && b.name === LOOKUP_PLACE_TOOL.name);
    let addCalls = out.blocks.filter((b) => b.type === 'tool_use' && b.name === ADD_TO_CALENDAR_NAME);
    // The model sometimes offers cards ("suggest_events") when it was plainly
    // asked to add something. For a request to add, treat those as additions.
    const offered = out.blocks.filter((b) => b.type === 'tool_use' && b.name === SUGGEST_EVENTS_TOOL.name);
    const convert = addRequested && addCalls.length === 0 && offered.length > 0;
    if (convert) addCalls = offered;
    else suggestions.push(...suggestionsOf(out.blocks));
    const editCalls = out.blocks.filter((b) => b.type === 'tool_use' && (b.name === MOVE_EVENT_TOOL.name || b.name === DELETE_EVENT_TOOL.name));
    if (out.stopReason !== 'tool_use' || (addCalls.length === 0 && editCalls.length === 0 && (lookupCalls.length === 0 || !placesKey))) break;

    // Moves and deletes happen straight away; each can be undone from the chat.
    const editResults = new Map<string, string>();
    for (const b of editCalls) {
      const input = (b.input ?? {}) as Record<string, unknown>;
      if (edits.length >= MAX_EDITS_PER_ANSWER) { editResults.set(b.id!, `Not done: at most ${MAX_EDITS_PER_ANSWER} changes per answer.`); continue; }
      const target = resolveEvent(input.id);
      if (!target) { editResults.set(b.id!, 'Not done: that reference did not match exactly one event. Ask the user which event they mean.'); continue; }
      try {
        if (b.name === DELETE_EVENT_TOOL.name) {
          const row = await deleteAttraction(target.id);
          current.splice(current.findIndex((a) => a.id === target.id), 1);
          edits.push({ kind: 'deleted', before: row });
          editResults.set(b.id!, `Deleted "${target.name}". The user can undo it.`);
        } else {
          const date = typeof input.date === 'string' && input.date ? input.date : target.scheduled_date;
          if (!date || !dates.includes(date)) { editResults.set(b.id!, 'Not done: the new date is not a day of the trip.'); continue; }
          const timeOk = (t: unknown) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
          const start = timeOk(input.start_time) ? (input.start_time as string) : target.start_time;
          let end = timeOk(input.end_time) ? (input.end_time as string) : null;
          if (!end && start && target.start_time && target.end_time) {
            // keep the same length when only the start moved
            const len = timeToMinutes(target.end_time) - timeToMinutes(target.start_time);
            if (len > 0 && timeToMinutes(start) + len < 24 * 60) end = minutesToTime(timeToMinutes(start) + len);
          }
          if (start && end && end <= start) end = null;
          const conflict = start ? findTimeConflict(current, date, start, end, target.id) : null;
          await updateAttraction(target.id, { scheduled_date: date, start_time: start ?? null, end_time: end ?? (start ? null : target.end_time) }, null);
          const after: Attraction = { ...target, scheduled_date: date, start_time: start ?? null, end_time: end ?? (start ? null : target.end_time) };
          current[current.findIndex((a) => a.id === target.id)] = after;
          edits.push({ kind: 'moved', before: target, after });
          editResults.set(b.id!, `Moved "${target.name}" to ${date}${start ? ` at ${start}` : ''}.${conflict ? ` It overlaps "${conflict.name}"; tell the user.` : ''} The user can undo it.`);
        }
      } catch (err) {
        console.error('Aero could not change an event', err);
        editResults.set(b.id!, `Could not change "${target.name}" because of an error (${err instanceof Error ? err.message.slice(0, 120) : 'unknown'}). Tell the user.`);
      }
    }

    // Calendar additions: a couple go straight in, a bigger batch waits for the user's OK.
    const addResults = new Map<string, string>();
    if (addCalls.length > 0) {
      const batches = addCalls.map((b) => ({ id: b.id!, events: parseSuggestions(b.input, dates, categoriesForTripType(trip.trip_type)) }));
      const total = batches.reduce((n, x) => n + x.events.length, 0);
      for (const batch of batches) {
        if (batch.events.length === 0) {
          addResults.set(batch.id, 'Nothing was added: no valid event (check the date is a day of the trip). Ask the user for what is missing.');
        } else if (total > AUTO_ADD_MAX) {
          confirm.push(...batch.events);
          addResults.set(batch.id, `Not added yet: that is ${total} events, so the user has to confirm them with an "Add all" button under your reply. Say so briefly.`);
        } else {
          const notes: string[] = [];
          for (const e of batch.events) {
            try {
              const conflict = e.start_time ? findTimeConflict([...attractions, ...added], e.date, e.start_time, e.end_time || null) : null;
              const row = await createFromSuggestion(tripId, e);
              added.push(row);
              notes.push(`Added "${e.name}" on ${e.date}${e.start_time ? ` at ${e.start_time}` : ''}.${conflict ? ` It overlaps "${conflict.name}"; tell the user.` : ''}`);
            } catch (err) {
              console.error('Aero could not add an event', err);
              notes.push(`Could not add "${e.name}" because of an error (${err instanceof Error ? err.message.slice(0, 120) : 'unknown'}). Tell the user.`);
            }
          }
          addResults.set(batch.id, notes.join(' '));
        }
      }
    }

    const results = await Promise.all(
      out.blocks
        .filter((b) => b.type === 'tool_use')
        .map(async (b) => {
          if (editResults.has(b.id!)) {
            return { type: 'tool_result', tool_use_id: b.id, content: editResults.get(b.id!)! };
          }
          if (addResults.has(b.id!)) {
            return { type: 'tool_result', tool_use_id: b.id, content: addResults.get(b.id!)! };
          }
          if (b.name !== LOOKUP_PLACE_TOOL.name) {
            return { type: 'tool_result', tool_use_id: b.id, content: 'Shown to the user.' };
          }
          if (!placesKey || lookups >= maxLookups) {
            return { type: 'tool_result', tool_use_id: b.id, content: 'Lookup limit reached for this answer. Use what you already have.' };
          }
          lookups++;
          const query = String((b.input as { query?: unknown } | undefined)?.query ?? '');
          const place = await lookupPlace(query, placesKey);
          if (place) checked.push(place.name);
          return {
            type: 'tool_result',
            tool_use_id: b.id,
            content: place ? formatPlaceForModel(place) : `No result found for "${query}". Say you could not confirm it.`,
          };
        })
    );
    history.push({ role: 'assistant', content: out.blocks });
    history.push({ role: 'user', content: results });
  }

  // The model sometimes answers with only a tool call (or one that held no
  // usable events) and no text. Ask again without tools so a plain answer
  // always comes back, e.g. for "is my plan too packed?".
  if (!reply && added.length === 0 && confirm.length === 0 && edits.length === 0) {
    console.warn('Aero gave no text; retrying without tools');
    const second = await call([...messages], { withTools: false });
    if (!second.ok) return { error: second.error };
    reply = textOf(second.blocks);
    if (!reply) console.error('Aero returned no text on retry', second.stopReason, second.blocks.map((b) => b.type));
  }

  if (!reply && suggestions.length === 0 && added.length === 0 && confirm.length === 0 && edits.length === 0) return { error: 'Aero had nothing to add — try rephrasing.' };
  const fallback = added.length ? `Added ${added.map((a) => a.name).join(', ')}.` : edits.length ? 'Done.' : confirm.length ? 'Please review these events.' : 'Here are some ideas:';
  return {
    reply: stripMarkdown(reply) || fallback,
    suggestions: suggestions.slice(0, 6),
    checked: [...new Set(checked)],
    added,
    confirm: confirm.slice(0, 6),
    edits,
  };
}
