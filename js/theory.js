// Pitch maths, key signatures, key-aware spelling and key detection.
// Pure module: no DOM access, safe to import from Node tests.

export const BLACKS = new Set([1, 3, 6, 8, 10]);
export const isBlack = (midi) => BLACKS.has(((midi % 12) + 12) % 12);
export const midiToHz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

// ---------------------------------------------------------------------------
// The 24 major / minor keys, indexed by their signature (-5 flats … 6 sharps).
// ---------------------------------------------------------------------------
const MAJOR_TONICS = ['Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#'];
const MINOR_TONICS = ['Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'G#', 'D#'];

export const KEYS = [];
for (let i = 0; i < 12; i++) {
  const fifths = i - 5;
  KEYS.push({ name: `${MAJOR_TONICS[i]} Major`, vex: MAJOR_TONICS[i], fifths, minor: false });
  KEYS.push({ name: `${MINOR_TONICS[i]} Minor`, vex: `${MINOR_TONICS[i]}m`, fifths, minor: true });
}
export const KEY_BY_NAME = Object.fromEntries(KEYS.map((k) => [k.name, k]));
export const DEFAULT_KEY = KEY_BY_NAME['C Major'];

// ---------------------------------------------------------------------------
// Key-aware spelling via the "line of fifths".
// Every note name has an index L (F=-1, C=0, G=1, D=2, A=3, E=4, B=5, then +7
// per sharp / -7 per flat) and its pitch class is (L * 7) mod 12. For a given
// pitch class we pick the spelling that falls inside a 12-wide window centred
// on the key's tonic, so D minor spells C#/F#, while F major spells Bb.
// ---------------------------------------------------------------------------
const LETTERS = 'FCGDAEB';

export function spellPitch(midi, key = DEFAULT_KEY) {
  const pc = ((midi % 12) + 12) % 12;
  const L0 = (pc * 7) % 12;
  const tonicL = key.minor ? key.fifths + 3 : key.fifths;
  const lo = tonicL - 5;
  const L = L0 + 12 * Math.ceil((lo - L0) / 12);
  const letter = LETTERS[(((L + 1) % 7) + 7) % 7];
  const alter = Math.floor((L + 1) / 7);
  const octave = Math.floor((midi - alter) / 12) - 1;
  return { letter, alter, octave };
}

const accidentalText = (alter) => (alter > 0 ? '#'.repeat(alter) : alter < 0 ? 'b'.repeat(-alter) : '');

/** Human readable label, e.g. "F#4" or "Bb3". */
export function midiLabel(midi, key = DEFAULT_KEY) {
  const s = spellPitch(midi, key);
  return `${s.letter}${accidentalText(s.alter)}${s.octave}`;
}

/** VexFlow key string, e.g. "f#/4". */
export function vexKey(midi, key = DEFAULT_KEY) {
  const s = spellPitch(midi, key);
  return `${s.letter.toLowerCase()}${accidentalText(s.alter)}/${s.octave}`;
}

// ---------------------------------------------------------------------------
// Key detection: Krumhansl–Schmuckler profiles, weighted by note duration.
// ---------------------------------------------------------------------------
const PROFILE_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const PROFILE_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearson(a, b) {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

export function tonicPitchClass(key) {
  const L = key.minor ? key.fifths + 3 : key.fifths;
  return (((L * 7) % 12) + 12) % 12;
}

/** events: [{ midis:number[], dur:number }] */
export function detectKey(events) {
  const hist = new Array(12).fill(0);
  let count = 0;
  for (const ev of events) {
    for (const m of ev.midis) {
      hist[((m % 12) + 12) % 12] += ev.dur || 1;
      count++;
    }
  }
  if (!count) return DEFAULT_KEY;
  const h = hist.map((v) => v + 1e-3);

  let best = DEFAULT_KEY;
  let bestR = -Infinity;
  for (const key of KEYS) {
    const tonic = tonicPitchClass(key);
    const profile = key.minor ? PROFILE_MINOR : PROFILE_MAJOR;
    const rotated = h.map((_, pc) => profile[(pc - tonic + 12) % 12]);
    // Profile correlation, plus a bonus for how much of the music sits inside the
    // key's scale (harmonic minor counts for minor keys).
    const scale = new Set((key.minor ? [0, 2, 3, 5, 7, 8, 11] : [0, 2, 4, 5, 7, 9, 11]).map((s) => (tonic + s) % 12));
    const total = hist.reduce((a, b) => a + b, 0);
    const inside = hist.reduce((a, v, pc) => a + (scale.has(pc) ? v : 0), 0);
    const r = pearson(h, rotated) + 1.5 * (inside / total);
    if (r > bestR) {
      bestR = r;
      best = key;
    }
  }
  return best;
}
