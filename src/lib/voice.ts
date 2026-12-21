// Talking to Aero and hearing it answer, using the browser's own speech tools
// (free, no keys). Speech recognition works in Chrome, Edge and Safari;
// speaking replies works in every browser.

interface RecognitionResultItem { transcript: string }
interface RecognitionResult { isFinal: boolean; 0: RecognitionResultItem }
interface RecognitionEvent { resultIndex: number; results: ArrayLike<RecognitionResult> }
export interface Recognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export function recognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return !!(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function createRecognizer(): Recognizer | null {
  if (!recognitionSupported()) return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

export function speechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

// Aero's replies are plain text, but a few things still sound odd read aloud.
export function cleanForSpeech(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/(\d+)\s*°\s*F?/g, '$1 degrees')
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// Long utterances get cut off by some browsers, so speak a sentence or two at a time.
export function splitForSpeech(text: string, maxLen = 180): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text];
  const out: string[] = [];
  let cur = '';
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  for (const raw of sentences) {
    let s = raw.trim();
    if (!s) continue;
    while (s.length > maxLen) {
      let cut = s.lastIndexOf(',', maxLen);
      if (cut < maxLen / 2) cut = s.lastIndexOf(' ', maxLen);
      if (cut <= 0) cut = maxLen;
      push();
      out.push(s.slice(0, cut + 1).trim());
      s = s.slice(cut + 1).trim();
    }
    if ((cur + ' ' + s).trim().length > maxLen) push();
    cur = (cur + ' ' + s).trim();
  }
  push();
  return out;
}

// Browsers list many voices, and the default is often the flat, robotic one.
// Score them instead: neural/premium/"natural" voices win, and the old novelty
// and compact voices lose.
const HIGH_QUALITY = /premium|enhanced|neural|natural|online|siri/i;
const GOOD_NAMES = /samantha|ava|allison|zoe|evan|nicky|aria|jenny|guy|emma|sonia|libby|google (us|uk) english|karen|daniel|moira|serena/i;
const BAD_VOICES = /^(fred|albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|junior|kathy|organ|ralph|superstar|trinoids|whisper|wobble|zarvox)\b|espeak|compact/i;

export function voiceScore(v: SpeechSynthesisVoice, lang: string): number {
  let score = 0;
  if (HIGH_QUALITY.test(v.name)) score += 100;
  if (GOOD_NAMES.test(v.name)) score += 40;
  if (BAD_VOICES.test(v.name)) score -= 200;
  if (v.lang.toLowerCase() === lang.toLowerCase()) score += 10;
  return score;
}

export function pickVoice(voices: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | undefined {
  const base = lang.slice(0, 2).toLowerCase();
  const same = voices.filter((v) => v.lang.toLowerCase().startsWith(base));
  const pool = same.length > 0 ? same : voices;
  let best: SpeechSynthesisVoice | undefined;
  let bestScore = -Infinity;
  for (const v of pool) {
    const sc = voiceScore(v, lang);
    if (sc > bestScore) { best = v; bestScore = sc; }
  }
  return best;
}

// A little variation so it sounds like someone talking rather than reading:
// questions lift, exclamations are livelier, the rest is relaxed.
export function prosodyFor(part: string): { rate: number; pitch: number } {
  const t = part.trim();
  if (t.endsWith('?')) return { rate: 1.0, pitch: 1.12 };
  if (t.endsWith('!')) return { rate: 1.08, pitch: 1.1 };
  return { rate: 1.03, pitch: 1.0 };
}

let generation = 0;

// A single audio element is reused so that one tap can unlock playback for
// all later replies (iPhones refuse sound that didn't start from a tap).
let audioEl: HTMLAudioElement | null = null;
let cloudAbort: AbortController | null = null;
// Set once the server says cloud voice isn't set up, so we stop asking.
let cloudOff = false;
// A tiny silent clip, used to unlock the audio element.
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

function getAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!audioEl) audioEl = new Audio();
  return audioEl;
}

// Some browsers only allow speech that was started by a tap, so a tap on the
// mic, send, or speaker button calls this first to make later replies allowed.
export function unlockSpeech(): void {
  const a = getAudio();
  if (a && !cloudOff && !a.src) {
    a.src = SILENCE;
    a.play().catch(() => {});
  }
  if (!speechSupported()) return;
  const u = new SpeechSynthesisUtterance('');
  u.volume = 0;
  window.speechSynthesis.speak(u);
}

export function stopSpeaking(): void {
  generation++;
  cloudAbort?.abort();
  cloudAbort = null;
  if (audioEl) {
    audioEl.pause();
    audioEl.onended = null;
    audioEl.onerror = null;
  }
  if (speechSupported()) window.speechSynthesis.cancel();
}

// Tries the natural-sounding cloud voice; resolves false if it isn't
// available so the caller can fall back to the browser's own voice.
async function speakCloud(text: string, mine: number, onState: (speaking: boolean) => void): Promise<boolean> {
  const a = getAudio();
  if (!a || cloudOff) return false;
  const ctrl = new AbortController();
  cloudAbort = ctrl;
  try {
    const res = await fetch('/api/voice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: ctrl.signal,
    });
    if (res.status === 501) { cloudOff = true; console.warn('Aero cloud voice: ELEVENLABS_API_KEY is not set on this deployment'); return false; }
    if (!res.ok) { console.warn(`Aero cloud voice: server answered ${res.status}`); return false; }
    const blob = await res.blob();
    if (generation !== mine) return true; // stopped while loading
    const url = URL.createObjectURL(blob);
    const done = () => {
      URL.revokeObjectURL(url);
      if (generation === mine) onState(false);
    };
    a.onended = done;
    a.onerror = done;
    a.src = url;
    await a.play();
    return true;
  } catch (err) {
    if (generation !== mine) return true; // stopped on purpose: nothing more to do
    console.warn('Aero cloud voice: could not play —', err instanceof Error ? err.message : err);
    return false;
  }
}

// Reads text aloud; `onState` reports when speaking starts and when it ends
// (including when it's stopped early).
export function speak(text: string, onState: (speaking: boolean) => void): void {
  const clean = cleanForSpeech(text);
  if (!clean) { onState(false); return; } // nothing to say
  stopSpeaking();
  const mine = generation;
  onState(true);
  speakCloud(clean, mine, onState).then((played) => {
    if (played || generation !== mine) return;
    if (!speechSupported()) { onState(false); return; }
    speakBrowser(clean, mine, onState);
  });
}

function speakBrowser(clean: string, mine: number, onState: (speaking: boolean) => void): void {
  const parts = splitForSpeech(clean);
  if (parts.length === 0) { onState(false); return; }
  const synth = window.speechSynthesis;
  const lang = navigator.language || 'en-US';
  const voice = pickVoice(synth.getVoices(), lang);
  parts.forEach((part, i) => {
    const u = new SpeechSynthesisUtterance(part);
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? lang;
    const pr = prosodyFor(part);
    u.rate = pr.rate;
    u.pitch = pr.pitch;
    const finish = () => { if (generation === mine && i === parts.length - 1) onState(false); };
    u.onend = finish;
    u.onerror = () => { if (generation === mine) onState(false); };
    synth.speak(u);
  });
}

// ---------------------------------------------------------------------------
// Talking over Aero. While Aero speaks, the microphone also hears Aero's own
// voice coming out of the speakers, so the words it hears are compared with
// the words Aero is saying. Words that match are Aero's own echo; only new
// words count as you interrupting.

const COMMAND_WORDS = new Set(['stop', 'wait', 'pause', 'hold', 'enough', 'quiet', 'cancel', 'sorry', 'actually', 'excuse', 'hang']);

export function speechWords(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9'\s]/g, ' ').split(/\s+/).filter(Boolean);
}

function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

// True when `word` is one Aero is saying (allowing for small mishearings).
function isSpokenWord(word: string, spoken: Set<string>, spokenList: string[]): boolean {
  if (spoken.has(word)) return true;
  if (word.length < 5) return false;
  return spokenList.some((s) => s.length >= 5 && withinOneEdit(word, s));
}

function spokenIndex(spokenText: string) {
  const list = Array.from(new Set(speechWords(spokenText)));
  return { set: new Set(list), list };
}

// Did you start talking over Aero (as opposed to the mic hearing Aero itself)?
export function shouldInterrupt(heard: string, spokenText: string): boolean {
  // Only the most recent words count: the transcript keeps everything Aero
  // said so far, which would otherwise drown out a short interruption.
  const words = speechWords(heard).slice(-8);
  if (words.length === 0) return false;
  const sp = spokenIndex(spokenText);
  const novel = words.filter((w) => !isSpokenWord(w, sp.set, sp.list));
  if (novel.some((w) => COMMAND_WORDS.has(w))) return true; // "wait", "stop"…
  return novel.length >= 3 && novel.length / words.length >= 0.6;
}

// What you said, without Aero's own words that were heard just before you
// cut in. Works back from the end until it reaches a run of Aero's words.
export function userSpeechAfterEcho(heard: string, spokenText: string): string {
  const words = speechWords(heard);
  const sp = spokenIndex(spokenText);
  let start = words.length;
  let echoRun = 0;
  for (let i = words.length - 1; i >= 0; i--) {
    if (isSpokenWord(words[i], sp.set, sp.list)) {
      echoRun++;
      if (echoRun >= 3) break; // three of Aero's words in a row: that's Aero
    } else {
      echoRun = 0;
    }
    start = i;
  }
  // Trim any of Aero's words stuck on the front of what's left.
  let first = start;
  while (first < words.length && echoRun >= 3 && isSpokenWord(words[first], sp.set, sp.list) && !COMMAND_WORDS.has(words[first])) first++;
  if (echoRun < 3) first = start;
  return words.slice(first).join(' ');
}

// Talking over Aero needs the microphone open while Aero speaks.
export function bargeInSupported(): boolean {
  return recognitionSupported() && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

// True while Aero's cloud voice is actually playing through the page. The
// browser can cancel that sound out of the microphone signal (echo
// cancellation); it can't do that for the built-in browser voice.
export function cloudSpeechPlaying(): boolean {
  return !!audioEl && !audioEl.paused && !audioEl.ended && audioEl.src.startsWith('blob:');
}

// True while Aero is talking, whichever voice is in use.
export function isSpeakingNow(): boolean {
  if (cloudSpeechPlaying()) return true;
  return speechSupported() && window.speechSynthesis.speaking;
}

// Calls `onVoice` once when you start talking while Aero is speaking. The mic
// is opened with echo cancellation on, so Aero's own voice is mostly (not
// always fully) removed; the level it adapts to is whatever echo is left, and
// you talking is a sustained jump above that. Returns a stop function. Fails
// quietly (the word-matching fallback still works).
export function watchForVoice(onVoice: () => void): () => void {
  let stopped = false;
  let cleanup = () => {};
  (async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
      });
      if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) { stream.getTracks().forEach((t) => t.stop()); return; }
      const ctx = new Ctx();
      void ctx.resume().catch(() => {});
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      let floor = 0.01;
      let playingSince = 0;
      const recent: boolean[] = [];
      const timer = setInterval(() => {
        if (!isSpeakingNow()) { playingSince = 0; recent.length = 0; return; }
        const now = performance.now();
        if (!playingSince) playingSince = now;
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const rms = Math.sqrt(sum / buf.length);
        const loud = rms > Math.max(0.02, floor * 2.6);
        if (!loud) floor = floor * 0.97 + rms * 0.03;
        recent.push(loud);
        if (recent.length > 8) recent.shift();
        // Give the echo canceller a moment to settle, then need sustained sound.
        if (now - playingSince > 600 && recent.filter(Boolean).length >= 5) {
          stopped = true;
          cleanup();
          onVoice();
        }
      }, 50);
      cleanup = () => {
        clearInterval(timer);
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close().catch(() => {});
      };
      if (stopped) cleanup();
    } catch {
      /* no mic access or no support: the word-matching fallback still works */
    }
  })();
  return () => { stopped = true; cleanup(); };
}
