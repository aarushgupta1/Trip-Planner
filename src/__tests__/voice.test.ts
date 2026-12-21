import { describe, it, expect } from 'vitest';
import { cleanForSpeech, splitForSpeech, pickVoice } from '@/lib/voice';

describe('cleanForSpeech', () => {
  it('makes text sound natural when read aloud', () => {
    expect(cleanForSpeech('It will be 72°F — sunny. See https://maps.google.com/x for more.')).toBe('It will be 72 degrees, sunny. See a link for more.');
  });
  it('turns line breaks into pauses and drops stray markup characters', () => {
    expect(cleanForSpeech('Day 1\n- **Cafe** at 9')).toBe('Day 1. - Cafe at 9');
  });
});

describe('splitForSpeech', () => {
  it('keeps short text together', () => {
    expect(splitForSpeech('Hello there. How are you?')).toEqual(['Hello there. How are you?']);
  });
  it('splits long text at sentence ends, within the limit', () => {
    const text = 'First sentence is here. Second sentence is here. Third sentence is here. Fourth sentence is here.';
    const parts = splitForSpeech(text, 50);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 50)).toBe(true);
    expect(parts.join(' ')).toBe(text);
  });
  it('breaks up a single very long sentence', () => {
    const long = 'word, '.repeat(80).trim();
    const parts = splitForSpeech(long, 60);
    expect(parts.every((p) => p.length <= 61)).toBe(true);
  });
});

describe('pickVoice', () => {
  const v = (name: string, lang: string) => ({ name, lang }) as SpeechSynthesisVoice;
  it('prefers a good voice in the right language', () => {
    expect(pickVoice([v('Fred', 'en-US'), v('Samantha', 'en-US'), v('Thomas', 'fr-FR')], 'en-US')?.name).toBe('Samantha');
  });
  it('falls back to any voice when none match the language', () => {
    expect(pickVoice([v('Thomas', 'fr-FR')], 'en-US')?.name).toBe('Thomas');
  });
  it('returns undefined with no voices', () => {
    expect(pickVoice([], 'en-US')).toBeUndefined();
  });
});

import { prosodyFor } from '@/lib/voice';
describe('voice quality', () => {
  const mk = (name: string, lang = 'en-US') => ({ name, lang } as SpeechSynthesisVoice);
  it('prefers neural/premium voices over plain ones', () => {
    expect(pickVoice([mk('Alex'), mk('Microsoft Aria Online (Natural)'), mk('Fred')], 'en-US')?.name).toBe('Microsoft Aria Online (Natural)');
    expect(pickVoice([mk('Fred'), mk('Daniel')], 'en-US')?.name).toBe('Daniel');
  });
  it('lifts pitch on questions', () => {
    expect(prosodyFor('Want me to add it?').pitch).toBeGreaterThan(prosodyFor('Sure.').pitch);
  });
});

import { shouldInterrupt, userSpeechAfterEcho } from '@/lib/voice';
describe('talking over Aero', () => {
  const said = 'Schönbrunn Palace opens at nine and the early tickets are the best way to skip the long lines.';
  it('ignores Aero hearing itself', () => {
    expect(shouldInterrupt('Schönbrunn Palace opens at nine and the early tickets', said)).toBe(false);
    expect(shouldInterrupt('shun brunn palace opens at nine and the early', said)).toBe(false);
  });
  it('detects you talking over Aero', () => {
    expect(shouldInterrupt('wait', said)).toBe(true);
    expect(shouldInterrupt('what about the zoo instead', said)).toBe(true);
  });
  it('does not treat a command word Aero itself says as an interruption', () => {
    expect(shouldInterrupt('please stop', 'Please stop by the cafe first.')).toBe(false);
  });
  it('keeps your words and drops Aero\'s from before you cut in', () => {
    expect(userSpeechAfterEcho('opens at nine and the early tickets are wait what about the zoo', said)).toBe('wait what about the zoo');
  });
  it('returns everything when there was no echo', () => {
    expect(userSpeechAfterEcho('what about the zoo', said)).toBe('what about the zoo');
  });
});
