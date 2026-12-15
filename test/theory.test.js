import test from 'node:test';
import assert from 'node:assert/strict';
import { spellPitch, midiLabel, vexKey, detectKey, KEYS, KEY_BY_NAME } from '../js/theory.js';

const k = (n) => KEY_BY_NAME[n];

test('there are 24 distinct keys', () => {
  assert.equal(KEYS.length, 24);
  assert.equal(new Set(KEYS.map((x) => x.name)).size, 24);
});

test('spelling follows the key', () => {
  assert.equal(midiLabel(61, k('D Minor')), 'C#4'); // leading-tone area, not Db
  assert.equal(midiLabel(66, k('D Minor')), 'F#4');
  assert.equal(midiLabel(70, k('F Major')), 'Bb4');
  assert.equal(midiLabel(68, k('A Minor')), 'G#4'); // leading tone
  assert.equal(midiLabel(71, k('C Minor')), 'B4'); // natural leading tone in a flat key
  assert.equal(midiLabel(63, k('C Major')), 'Eb4');
  assert.equal(midiLabel(60, k('C Major')), 'C4');
  assert.equal(midiLabel(60, k('C# Minor')), 'B#3'); // octave adjusts for B#
  assert.equal(midiLabel(21, k('C Major')), 'A0');
  assert.equal(midiLabel(108, k('C Major')), 'C8');
});

test('every key diatonic note spells with its own letter exactly once', () => {
  for (const key of KEYS) {
    const maj = [0, 2, 4, 5, 7, 9, 11];
    const min = [0, 2, 3, 5, 7, 8, 10];
    const tonicL = key.minor ? key.fifths + 3 : key.fifths;
    const tonicPc = (((tonicL * 7) % 12) + 12) % 12;
    const steps = key.minor ? min : maj;
    const letters = steps.map((s) => spellPitch(60 + ((tonicPc + s) % 12), key).letter);
    assert.equal(new Set(letters).size, 7, `${key.name}: ${letters.join('')}`);
  }
});

test('spelled pitch round-trips to the same MIDI number', () => {
  const nat = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  for (const key of KEYS) {
    for (let m = 21; m <= 108; m++) {
      const s = spellPitch(m, key);
      assert.equal((s.octave + 1) * 12 + nat[s.letter] + s.alter, m, `${key.name} ${m}`);
    }
  }
});

test('vexKey formats pitch strings', () => {
  assert.equal(vexKey(61, k('D Minor')), 'c#/4');
  assert.equal(vexKey(70, k('F Major')), 'bb/4');
});

test('key detection finds major and minor keys, including sharp minors', () => {
  const scale = (root, steps, oct = 60) => steps.map((s, i) => ({ midis: [oct + ((root + s) % 12)], dur: i === 0 ? 4 : 2 }));
  assert.equal(detectKey(scale(0, [0, 2, 4, 5, 7, 9, 11, 0, 7, 4, 0])).name, 'C Major');
  assert.equal(detectKey(scale(2, [0, 2, 3, 5, 7, 8, 10, 0, 7, 3, 0])).name, 'D Minor');
  // C# minor (previously unreachable): C# D# E F# G# A B(#) C#
  assert.equal(detectKey(scale(1, [0, 2, 3, 5, 7, 8, 11, 0, 7, 3, 0])).name, 'C# Minor');
  assert.equal(detectKey([]).name, 'C Major');
});
