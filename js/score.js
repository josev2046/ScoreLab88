// Score model.
//
// Turns quantised events into bars → staves → voices → items (notes / rests),
// already split into notatable durations with tie flags. The engraver and the
// MusicXML exporter both consume this structure, so what you see on the page
// is exactly what you export.
//
// Time unit: ticks (sixteenth notes). See quantizer.js.

export function makeMetre(label) {
  const [num, den] = label.split('/').map(Number);
  const barTicks = (num * 16) / den;
  return {
    label,
    num,
    den,
    barTicks,
    barBeats: barTicks / 4,
    compound: den === 8 && num % 3 === 0,
    clickTicks: 16 / den // one metronome click per denominator unit
  };
}

// Notatable durations, in ticks.
export const DURATIONS = new Map([
  [16, { vf: 'w', xml: 'whole', dots: 0 }],
  [12, { vf: 'h', xml: 'half', dots: 1 }],
  [8, { vf: 'h', xml: 'half', dots: 0 }],
  [6, { vf: 'q', xml: 'quarter', dots: 1 }],
  [4, { vf: 'q', xml: 'quarter', dots: 0 }],
  [3, { vf: '8', xml: 'eighth', dots: 1 }],
  [2, { vf: '8', xml: 'eighth', dots: 0 }],
  [1, { vf: '16', xml: '16th', dots: 0 }]
]);
const SIZES = [16, 12, 8, 6, 4, 3, 2, 1];

/** May a note of `d` ticks start at bar position `p` without looking odd? */
function allowed(p, d, m) {
  if (d === 1) return true;

  if (m.compound) {
    // 6/8, 9/8, 12/8: the beat is a dotted quarter (6 ticks).
    if (d === 12 || d === 6) return p % 6 === 0;
    if (d === 8 || d === 16) return false;
    return p % 2 === 0 && (p % 6) + d <= 6; // stay inside one beat group
  }

  const align = d >= 4 ? 4 : 2;
  if (p % align !== 0) return false;
  // 4/4: halves, dotted halves and wholes only on beats 1 and 3.
  if (m.barTicks === 16 && d >= 8 && p % 8 !== 0) return false;
  // 4/4: a dotted quarter must not straddle the middle of the bar.
  if (d === 6 && m.barTicks % 16 === 0) {
    const mid = Math.floor(p / 8) * 8 + 8;
    if (mid > p && mid < p + d) return false;
  }
  // A dotted eighth must not straddle a beat.
  if (d === 3) {
    const beat = Math.floor(p / 4) * 4 + 4;
    if (beat > p && beat < p + d) return false;
  }
  return true;
}

/** Split [pos, pos+len) into notatable chunks that respect the metre. */
export function splitSpan(pos, len, metre) {
  const out = [];
  let p = pos;
  let rem = len;
  while (rem > 0) {
    const d = SIZES.find((s) => s <= rem && allowed(p, s, metre)) || 1;
    out.push({ pos: p, ticks: d });
    p += d;
    rem -= d;
  }
  return out;
}

const topPitch = (seg) => seg.midis[seg.midis.length - 1];

/**
 * Splits the segments of one staff and one bar into at most two voices.
 * Higher material goes to voice 1 (stems up), lower to voice 2 (stems down).
 * Nothing is dropped silently: `simplified` counts notes that could not be
 * notated exactly (three or more overlapping rhythmic layers).
 */
export function separateVoices(segs) {
  const sorted = [...segs].sort((a, b) => a.rel - b.rel || b.dur - a.dur || topPitch(b) - topPitch(a));
  const voices = [[], []];
  const ends = [0, 0];
  let simplified = 0;

  for (const s of sorted) {
    const v = ends[0] <= s.rel ? 0 : ends[1] <= s.rel ? 1 : -1;
    if (v >= 0) {
      voices[v].push(s);
      ends[v] = s.rel + s.dur;
      continue;
    }
    const host = voices[0].find((x) => x.rel === s.rel) || voices[1].find((x) => x.rel === s.rel);
    if (host) host.midis = [...new Set([...host.midis, ...s.midis])].sort((a, b) => a - b);
    simplified += s.midis.length;
  }

  if (!voices[1].length) return { voices: [voices[0]], simplified };

  const mean = (v) => v.reduce((t, s) => t + topPitch(s), 0) / v.length;
  if (mean(voices[0]) < mean(voices[1])) voices.reverse();
  return { voices, simplified };
}

function fillVoice(segs, metre) {
  if (!segs.length) {
    return [{ type: 'rest', fullBar: true, start: 0, ticks: metre.barTicks, vf: 'w', xml: null, dots: 0 }];
  }
  const items = [];
  let cur = 0;
  const addRests = (pos, len) => {
    for (const c of splitSpan(pos, len, metre)) {
      const d = DURATIONS.get(c.ticks);
      items.push({ type: 'rest', start: c.pos, ticks: c.ticks, ...d });
    }
  };

  for (const seg of segs) {
    if (seg.rel > cur) addRests(cur, seg.rel - cur);
    const chunks = splitSpan(seg.rel, seg.dur, metre);
    chunks.forEach((c, i) => {
      items.push({
        type: 'note',
        start: c.pos,
        ticks: c.ticks,
        ...DURATIONS.get(c.ticks),
        midis: seg.midis,
        eventId: seg.eventId,
        tieStop: i > 0 || seg.tieStop,
        tieStart: i < chunks.length - 1 || seg.tieStart
      });
    });
    cur = seg.rel + seg.dur;
  }
  if (cur < metre.barTicks) addRests(cur, metre.barTicks - cur);
  return items;
}

export function resolveClef(events, mode) {
  if (mode !== 'auto') return mode;
  const all = events.flatMap((e) => e.midis);
  if (!all.length) return 'treble';
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  if (lo < 55 && hi >= 60) return 'grand';
  const mean = all.reduce((a, b) => a + b, 0) / all.length;
  return mean < 58 ? 'bass' : 'treble';
}

/**
 * @param {object} p
 * @param {Array}  p.events   quantised events (ticks)
 * @param {object} p.metre    from makeMetre()
 * @param {string} p.clefMode 'auto' | 'grand' | 'treble' | 'bass'
 * @param {number} p.minBars  minimum number of bars to emit
 */
export function buildScore({ events, metre, clefMode = 'auto', minBars = 1 }) {
  const clef = resolveClef(events, clefMode);
  const staffDefs =
    clef === 'grand'
      ? [
          { clef: 'treble', takes: (m) => m >= 60 },
          { clef: 'bass', takes: (m) => m < 60 }
        ]
      : [{ clef, takes: () => true }];

  const maxEnd = events.reduce((m, e) => Math.max(m, e.start + e.dur), 0);
  const numBars = Math.max(minBars, Math.ceil(maxEnd / metre.barTicks), 1);

  let simplified = 0;
  const bars = [];
  for (let b = 0; b < numBars; b++) {
    const s0 = b * metre.barTicks;
    const s1 = s0 + metre.barTicks;
    const staves = staffDefs.map((def) => {
      const segs = [];
      for (const ev of events) {
        const midis = ev.midis.filter(def.takes);
        if (!midis.length) continue;
        const a = Math.max(s0, ev.start);
        const z = Math.min(s1, ev.start + ev.dur);
        if (z <= a) continue;
        segs.push({
          rel: a - s0,
          dur: z - a,
          midis,
          eventId: ev.id,
          tieStop: ev.start < s0,
          tieStart: ev.start + ev.dur > s1
        });
      }
      const sep = separateVoices(segs);
      simplified += sep.simplified;
      return { clef: def.clef, voices: sep.voices.map((v) => fillVoice(v, metre)) };
    });
    bars.push({ index: b, staves });
  }

  return { clef, staves: staffDefs.map((d) => ({ clef: d.clef })), bars, numBars, simplified };
}
