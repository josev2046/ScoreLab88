import test from 'node:test';
import assert from 'node:assert/strict';
import { quantizeNotes, idsOfLastPlayedEvent } from '../js/quantizer.js';

const raw = (list) => list.map(([midi, start, end], id) => ({ id: id + 1, midi, start, end }));

test('snaps onsets and durations to the grid', () => {
  const ev = quantizeNotes(raw([[60, 0.03, 0.97], [62, 1.04, 2.46]]), 2);
  // 1.04 -> 2.46 beats = 4.16 -> 9.84 ticks, which snaps to 4 -> 10 (a dotted quarter)
  assert.deepEqual(ev.map((e) => [e.start, e.dur]), [[0, 4], [4, 6]]);
});

test('notes with near-equal release become one chord', () => {
  const ev = quantizeNotes(raw([[60, 0, 2], [64, 0.02, 2.1], [67, 0.01, 1.9]]), 2);
  assert.equal(ev.length, 1);
  assert.deepEqual(ev[0].midis, [60, 64, 67]);
});

test('different durations at one onset stay separate events', () => {
  const ev = quantizeNotes(raw([[45, 0, 3], [69, 0, 2]]), 2);
  assert.equal(ev.length, 2);
});

test('slightly overlapping legato notes are clamped (no phantom second voice)', () => {
  const ev = quantizeNotes(raw([[60, 0, 1.06], [62, 1, 2.05]]), 2);
  assert.equal(ev[0].dur, 4);
});

test('same pitch retrigger never overlaps itself', () => {
  const ev = quantizeNotes(raw([[60, 0, 2], [60, 1, 3]]), 2);
  assert.ok(ev[0].start + ev[0].dur <= ev[1].start);
});

test('notes never snap to a negative time, and short notes get one grid step', () => {
  const ev = quantizeNotes(raw([[60, -0.01, 0.01]]), 4);
  assert.equal(ev[0].start, 0);
  assert.equal(ev[0].dur, 4);
});

test('undo target is the event containing the last played raw note', () => {
  const r = raw([[60, 0, 1], [64, 1, 2], [67, 1.01, 2]]);
  const ev = quantizeNotes(r, 2);
  assert.deepEqual(idsOfLastPlayedEvent(ev, r).sort(), [2, 3]);
});
