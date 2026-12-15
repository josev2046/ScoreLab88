import test from 'node:test';
import assert from 'node:assert/strict';
import { makeMetre, splitSpan, separateVoices, buildScore } from '../js/score.js';

const M44 = makeMetre('4/4');
const M34 = makeMetre('3/4');
const M68 = makeMetre('6/8');
const sizes = (pos, len, m) => splitSpan(pos, len, m).map((c) => c.ticks);

test('metre maths', () => {
  assert.equal(M44.barTicks, 16);
  assert.equal(M34.barTicks, 12);
  assert.equal(M68.barTicks, 12);
  assert.equal(M68.compound, true);
  assert.equal(M34.compound, false);
});

test('4/4 splitting follows notation conventions', () => {
  assert.deepEqual(sizes(0, 16, M44), [16]);
  assert.deepEqual(sizes(0, 12, M44), [12]);
  assert.deepEqual(sizes(4, 8, M44), [4, 4]); // syncopated half becomes tied quarters
  assert.deepEqual(sizes(8, 8, M44), [8]);
  assert.deepEqual(sizes(2, 8, M44), [2, 4, 2]);
  assert.deepEqual(sizes(0, 6, M44), [6]);
});

test('3/4 allows a half note on beats 2-3', () => {
  assert.deepEqual(sizes(4, 8, M34), [8]);
  assert.deepEqual(sizes(0, 12, M34), [12]);
});

test('6/8 groups in dotted quarters', () => {
  assert.deepEqual(sizes(0, 12, M68), [12]);
  assert.deepEqual(sizes(0, 6, M68), [6]);
  assert.deepEqual(sizes(2, 8, M68), [4, 4]); // quarters stay inside a beat group
  assert.deepEqual(sizes(4, 4, M68), [2, 2]);
});

test('splits always add up', () => {
  for (const m of [M44, M34, M68, makeMetre('2/4')]) {
    for (let p = 0; p < m.barTicks; p++) {
      for (let len = 1; p + len <= m.barTicks; len++) {
        const s = splitSpan(p, len, m);
        assert.equal(s.reduce((t, c) => t + c.ticks, 0), len);
      }
    }
  }
});

test('separateVoices never loses a note silently', () => {
  const seg = (rel, dur, ...midis) => ({ rel, dur, midis, eventId: rel });
  const { voices, simplified } = separateVoices([seg(0, 12, 50), seg(0, 8, 69), seg(8, 4, 72)]);
  assert.equal(voices.length, 2);
  assert.equal(simplified, 0);
  // higher material is voice 1
  assert.ok(voices[0][0].midis[0] > voices[1][0].midis[0]);
  // three stacked layers: the surplus is counted, not hidden
  const crowded = separateVoices([seg(0, 12, 40), seg(1, 10, 50), seg(2, 8, 60)]);
  assert.equal(crowded.simplified, 1);
});

function barLengthOk(score, metre) {
  for (const bar of score.bars) {
    for (const staff of bar.staves) {
      for (const voice of staff.voices) {
        assert.equal(voice.reduce((t, i) => t + i.ticks, 0), metre.barTicks, `bar ${bar.index}`);
      }
    }
  }
}

test('every voice of every bar adds up exactly, with ties across barlines', () => {
  const events = [
    { id: 0, start: 0, dur: 12, midis: [45, 52] },
    { id: 1, start: 0, dur: 8, midis: [69] },
    { id: 2, start: 8, dur: 16, midis: [72] }, // crosses the barline
    { id: 3, start: 24, dur: 12, midis: [40, 64] }
  ];
  const score = buildScore({ events, metre: M34, clefMode: 'auto', minBars: 1 });
  assert.equal(score.clef, 'grand');
  assert.equal(score.numBars, 3);
  barLengthOk(score, M34);
  const treble = (b) => score.bars[b].staves[0].voices;
  const lastOfBar0 = treble(0)[0].filter((i) => i.type === 'note').pop();
  const firstOfBar1 = treble(1)[0][0];
  assert.equal(lastOfBar0.tieStart, true);
  assert.equal(firstOfBar1.tieStop, true);
});

test('an empty bar is one full-bar rest', () => {
  const score = buildScore({ events: [], metre: M44, clefMode: 'treble', minBars: 2 });
  assert.equal(score.numBars, 2);
  assert.equal(score.bars[0].staves[0].voices[0][0].fullBar, true);
});
