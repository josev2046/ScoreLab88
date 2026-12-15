// Rhythmic quantiser.
//
// Time unit: one "tick" = a sixteenth note, so there are 4 ticks per quarter
// note ("beat"). Raw notes arrive in beats (floating point, relative to the
// start of the take); events leave in integer ticks.
//
//   raw   : { id, midi, start, end }            (beats, float)
//   event : { id, start, dur, midis[], srcIds } (ticks, integer)

export const TICKS_PER_BEAT = 4;

export const snap = (value, grid) => Math.round(value / grid) * grid;

/**
 * @param {Array} raw   raw notes in beats
 * @param {number} grid snap grid in ticks (4 = 1/4, 2 = 1/8, 1 = 1/16)
 */
export function quantizeNotes(raw, grid) {
  const g = Math.max(1, grid | 0);

  // 1. Snap onsets and releases.
  let notes = raw
    .map((n) => {
      const start = Math.max(0, snap(n.start * TICKS_PER_BEAT, g));
      let end = snap(n.end * TICKS_PER_BEAT, g);
      if (end <= start) end = start + g;
      return { id: n.id, midi: n.midi, start, end, extra: [] };
    })
    .sort((a, b) => a.start - b.start || a.midi - b.midi);

  // 2. Same pitch: no overlaps, no duplicates.
  const lastByPitch = new Map();
  const kept = [];
  for (const n of notes) {
    const prev = lastByPitch.get(n.midi);
    if (prev) {
      if (prev.start === n.start) {
        // Duplicate onset: keep the longer one, remember the id for undo.
        prev.end = Math.max(prev.end, n.end);
        prev.extra.push(n.id);
        continue;
      }
      if (prev.end > n.start) prev.end = n.start;
    }
    lastByPitch.set(n.midi, n);
    kept.push(n);
  }
  notes = kept;

  // 3. Group by onset; merge near-equal durations into chords.
  const byStart = new Map();
  for (const n of notes) {
    if (!byStart.has(n.start)) byStart.set(n.start, []);
    byStart.get(n.start).push(n);
  }

  const events = [];
  for (const [start, group] of [...byStart.entries()].sort((a, b) => a[0] - b[0])) {
    group.sort((a, b) => b.end - a.end || a.midi - b.midi);
    const clusters = [];
    for (const n of group) {
      const c = clusters.find((cl) => Math.abs(cl.end - n.end) <= g);
      if (c) {
        c.notes.push(n);
        c.end = Math.max(c.end, n.end);
      } else {
        clusters.push({ end: n.end, notes: [n] });
      }
    }
    for (const c of clusters) {
      events.push({
        start,
        dur: c.end - start,
        midis: c.notes.map((n) => n.midi).sort((a, b) => a - b),
        srcIds: c.notes.flatMap((n) => [n.id, ...n.extra])
      });
    }
  }

  // 4. Legato clean-up: a release that overshoots the next onset by no more
  //    than one grid step is clamped, so slightly overlapping melody notes do
  //    not get split into a second voice.
  const onsets = [...new Set(events.map((e) => e.start))].sort((a, b) => a - b);
  for (const ev of events) {
    const next = onsets.find((o) => o > ev.start);
    if (next === undefined) continue;
    const end = ev.start + ev.dur;
    if (end > next && end - next <= g) ev.dur = next - ev.start;
  }

  events.sort((a, b) => a.start - b.start || a.midis[0] - b.midis[0]);
  events.forEach((e, i) => {
    e.id = i;
  });
  return events;
}

/** Returns the raw-note ids belonging to the event that was played last. */
export function idsOfLastPlayedEvent(events, raw) {
  if (!raw.length) return [];
  const lastId = raw.reduce((m, n) => Math.max(m, n.id), -Infinity);
  const ev = events.find((e) => e.srcIds.includes(lastId));
  return ev ? ev.srcIds : [lastId];
}
