// ScoreLab — application controller.
//
// Single source of truth: state.raw (what you played, in beats). Everything
// else — quantised events, detected key, the score model, the engraving and
// the exports — is derived from it, so changing the snap grid, key or clef
// re-notates the same performance instead of corrupting it.

import { KEYS, KEY_BY_NAME, detectKey, midiLabel, midiToHz } from './theory.js';
import { quantizeNotes, idsOfLastPlayedEvent } from './quantizer.js';
import { buildScore, makeMetre } from './score.js';
import { renderScore } from './engraver.js';
import { SoundEngine, Metronome } from './audio.js';
import { ConcertKeybed88, setupWebMIDI } from './midi-keybed.js';
import { downloadMusicXML, downloadSVG } from './exporters.js';

const $ = (id) => document.getElementById(id);
const el = {
  year: $('year'), midiPill: $('midi-pill'), monitor: $('btn-monitor'),
  liveBox: $('live-box'), liveNote: $('live-note'), liveSub: $('live-sub'),
  dots: $('beat-dots'), click: $('chk-click'), count: $('chk-count'),
  rec: $('btn-record'), recText: $('rec-text'), play: $('btn-play'), playIcon: $('play-icon'), playText: $('play-text'),
  undo: $('btn-undo'), clear: $('btn-clear'),
  bpm: $('inp-bpm'), metre: $('sel-metre'), grid: $('sel-grid'), clef: $('sel-clef'), key: $('sel-key'),
  demo: $('btn-demo'), print: $('btn-print'), svg: $('btn-svg'), xml: $('btn-xml'),
  status: $('status-msg'), title: $('inp-title'), badgeKey: $('badge-key'), badgeStats: $('badge-stats'),
  strip: $('note-strip'), warn: $('score-warn'), paper: $('paper'), canvas: $('score-canvas'),
  octDown: $('btn-oct-down'), octUp: $('btn-oct-up')
};

const sound = new SoundEngine();
const metro = new Metronome(sound);

const state = {
  raw: [], // { id, midi, start, end } in beats
  nextId: 1,
  take: null, // set while recording: { t0Perf, msPerQ, latencyMs, grid, phase }
  openNotes: new Map(), // midi -> start timestamp (performance.now timebase)
  held: new Set(),
  play: null, // { handle, notes, on, raf }
  derived: null
};

let keybed = null;
const MAX_BEATS = 1024; // 256 bars of 4/4
const INITIAL_STATUS = el.status.innerHTML;
const say = (msg) => { el.status.textContent = msg; };

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
const getMetre = () => makeMetre(el.metre.value);
const getGrid = () => Number(el.grid.value) || 2;
function getBpm() {
  const v = Math.min(300, Math.max(30, parseFloat(el.bpm.value) || 120));
  el.bpm.value = String(Math.round(v));
  return Math.round(v);
}

el.key.innerHTML =
  '<option value="auto" selected>Key: auto-detect</option>' +
  KEYS.map((k) => `<option value="${k.name}">${k.name}</option>`).join('');

function derive() {
  const metre = getMetre();
  const grid = getGrid();
  const events = quantizeNotes(state.raw, grid);
  const key = el.key.value === 'auto' ? detectKey(events) : KEY_BY_NAME[el.key.value];
  return { metre, grid, events, key };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
}

function paperWidth() {
  const cs = getComputedStyle(el.paper);
  const w = el.paper.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  return Math.max(680, Math.floor(w));
}

let lastWidth = 0;
function render() {
  const d = derive();
  state.derived = d;
  const { events, key, metre } = d;

  el.badgeKey.textContent = key.name;
  const total = events.reduce((s, e) => s + e.midis.length, 0);
  el.badgeStats.textContent = `${total} note${total === 1 ? '' : 's'}`;

  // Pills for each captured note / chord.
  el.strip.replaceChildren();
  if (!events.length) {
    const span = document.createElement('span');
    span.className = 'muted';
    span.textContent = 'Recorded notes and chords will appear here as you play…';
    el.strip.appendChild(span);
  } else {
    events.forEach((ev, i) => {
      const chip = document.createElement('span');
      chip.className = 'note-chip';
      chip.textContent = `${i + 1}. ${ev.midis.map((m) => midiLabel(m, key)).join('+')}`;
      el.strip.appendChild(chip);
    });
  }

  // While recording, "auto" stays on the grand staff so the layout does not jump around.
  const clefMode = state.take && el.clef.value === 'auto' ? 'grand' : el.clef.value;
  const score = buildScore({ events, metre, clefMode, minBars: 4 });
  lastWidth = paperWidth();
  const res = renderScore({ container: el.canvas, score, metre, key, width: lastWidth, title: el.title.value });

  const notes = [];
  if (score.simplified) notes.push(`${score.simplified} note${score.simplified === 1 ? '' : 's'} simplified (three or more overlapping rhythms in one staff)`);
  if (res.errors) notes.push(`${res.errors} element${res.errors === 1 ? '' : 's'} could not be engraved (see the console)`);
  el.warn.hidden = !notes.length;
  el.warn.textContent = notes.length ? `Notation warning: ${notes.join('; ')}.` : '';

  if (keybed) keybed.highlightQwertyZone();
}

new ResizeObserver(() => {
  if (Math.abs(paperWidth() - lastWidth) > 2) scheduleRender();
}).observe(el.paper);

// ---------------------------------------------------------------------------
// Live readout + beat dots
// ---------------------------------------------------------------------------
function updateLive() {
  const key = state.derived ? state.derived.key : undefined;
  const held = [...state.held].sort((a, b) => a - b);
  el.liveBox.classList.toggle('is-live', held.length > 0);
  if (!held.length) {
    el.liveNote.textContent = '--';
    el.liveSub.textContent = state.take ? (state.take.phase === 'count' ? 'Count-in' : 'Recording') : 'Ready';
  } else {
    el.liveNote.textContent = held.map((m) => midiLabel(m, key)).join(' + ');
    el.liveSub.textContent = held.length > 1 ? `${held.length}-note chord` : `${Math.round(midiToHz(held[0]))} Hz`;
  }
}

function renderBeatDots() {
  const n = getMetre().num;
  el.dots.replaceChildren(
    ...Array.from({ length: n }, () => {
      const s = document.createElement('span');
      s.className = 'dot';
      return s;
    })
  );
}

function flashDot(pos, level) {
  [...el.dots.children].forEach((d, i) => {
    d.className = i === pos ? `dot on${level === 2 ? ' strong' : ''}` : 'dot';
  });
}

// ---------------------------------------------------------------------------
// Note input (MIDI, pointer, QWERTY all arrive here)
// ---------------------------------------------------------------------------
// Some MIDI drivers report 0 or an epoch-based timestamp. Anything that is not
// close to performance.now() is replaced by "now" rather than trusted.
function cleanTs(ts) {
  const now = performance.now();
  return Number.isFinite(ts) && Math.abs(ts - now) < 2000 ? ts : now;
}

function onNoteStart(midi, vel = 0.85, rawTs) {
  const ts = cleanTs(rawTs);
  sound.noteOn(midi, vel);
  state.held.add(midi);
  if (keybed) keybed.setKeyState(midi, 'live', true);
  if (state.take && !state.openNotes.has(midi)) state.openNotes.set(midi, ts);
  updateLive();
}

function onNoteEnd(midi, rawTs) {
  const ts = cleanTs(rawTs);
  sound.noteOff(midi);
  state.held.delete(midi);
  if (keybed) keybed.setKeyState(midi, 'live', false);
  if (state.take && state.openNotes.has(midi)) {
    const start = state.openNotes.get(midi);
    state.openNotes.delete(midi);
    commitNote(midi, start, ts);
  }
  updateLive();
}

function releaseAllLive() {
  sound.allNotesOff();
  for (const m of [...state.held]) {
    if (keybed) keybed.setKeyState(m, 'live', false);
  }
  state.held.clear();
  updateLive();
}

/** Convert two timestamps into beats on the take's clock and store the note. */
function commitNote(midi, startTs, endTs) {
  const t = state.take;
  if (!t) return;
  // The player follows what they hear, and the click reaches the speakers latencyMs after it was scheduled.
  const startB = (startTs - t.t0Perf - t.latencyMs) / t.msPerQ;
  const endB = (endTs - t.t0Perf - t.latencyMs) / t.msPerQ;
  if (endB <= 0) return; // played entirely during the count-in
  if (startB < -0.5 * (t.grid / 4)) return; // started during the count-in (no pick-ups)
  if (startB >= MAX_BEATS) return; // a take is capped so a stuck note cannot create an endless score
  state.raw.push({ id: state.nextId++, midi, start: Math.max(0, startB), end: Math.min(endB, MAX_BEATS) });
  scheduleRender();
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------
function setControlsForRecording(on) {
  for (const c of [el.bpm, el.metre, el.play, el.undo, el.clear, el.demo]) c.disabled = on;
}

function startRecording() {
  if (state.raw.length && !window.confirm('Recording replaces the current score. Continue?')) return;
  stopPlayback();
  const ctx = sound.ensure();
  if (!ctx) {
    say('This browser does not support Web Audio, so the metronome cannot run.');
    return;
  }

  const bpm = getBpm();
  const metre = getMetre();
  const secQ = 60 / bpm;
  const countBars = el.count.checked ? 1 : 0;

  state.raw = [];
  state.openNotes.clear();

  const startCtx = ctx.currentTime + 0.12;
  const beat0Ctx = startCtx + countBars * metre.barBeats * secQ;
  const t0Perf = performance.now() + (beat0Ctx - ctx.currentTime) * 1000;
  state.take = {
    t0Perf,
    msPerQ: secQ * 1000,
    latencyMs: sound.latency * 1000,
    grid: getGrid(),
    phase: countBars ? 'count' : 'rec'
  };

  el.rec.classList.add('is-recording');
  el.rec.classList.toggle('is-counting', countBars > 0);
  el.recText.textContent = countBars ? 'Count-in…' : 'Stop recording';
  setControlsForRecording(true);
  say(countBars ? 'Count-in — start playing on the downbeat of the next bar.' : 'Recording — play your MIDI keyboard, the on-screen piano or the computer keyboard.');

  metro.start({
    startTime: startCtx,
    period: secQ * (4 / metre.den),
    perBar: metre.num,
    group: metre.compound ? 3 : 0,
    audible: (i) => el.click.checked || Math.floor(i / metre.num) < countBars,
    onBeat: ({ pos, bar, level }) => {
      flashDot(pos, level);
      if (state.take && state.take.phase === 'count' && bar >= countBars) {
        state.take.phase = 'rec';
        el.rec.classList.remove('is-counting');
        el.recText.textContent = 'Stop recording';
        say('Recording — play your MIDI keyboard, the on-screen piano or the computer keyboard.');
        updateLive();
      }
    }
  });
  updateLive();
  scheduleRender();
}

function stopRecording() {
  const now = performance.now();
  for (const [midi, start] of [...state.openNotes]) {
    state.openNotes.delete(midi);
    commitNote(midi, start, now);
  }
  metro.stop();
  state.take = null;
  renderBeatDots();
  el.rec.classList.remove('is-recording', 'is-counting');
  el.recText.textContent = 'Record to score';
  setControlsForRecording(false);
  const n = state.raw.length;
  say(n ? 'Recording stopped. Press Play to listen, change the snap grid or key to re-notate, or export.' : 'Recording stopped — nothing was captured. Notes played during the count-in are ignored.');
  updateLive();
  scheduleRender();
}

// ---------------------------------------------------------------------------
// Playback (scheduled on the audio clock)
// ---------------------------------------------------------------------------
function startPlayback() {
  const { events } = derive();
  if (!events.length) {
    say('Nothing to play yet — record something or load the demo.');
    return;
  }
  const ctx = sound.ensure();
  if (!ctx) return;
  const secTick = 60 / getBpm() / 4;
  const notes = [];
  for (const ev of events) {
    for (const midi of ev.midis) {
      notes.push({ midi, start: ev.start * secTick, end: (ev.start + ev.dur * 0.94) * secTick });
    }
  }
  const handle = sound.playNotes(notes, ctx.currentTime + 0.1);
  state.play = { handle, notes, on: new Set(), raf: 0 };
  el.playIcon.innerHTML = '&#9632;';
  el.playText.textContent = 'Stop';

  const loop = () => {
    const p = state.play;
    if (!p) return;
    const now = ctx.currentTime;
    if (now >= handle.endAt) return stopPlayback();
    const t = now - handle.startAt;
    const should = new Set();
    for (const n of p.notes) if (t >= n.start && t < n.end) should.add(n.midi);
    for (const m of p.on) if (!should.has(m)) keybed.setKeyState(m, 'play', false);
    for (const m of should) if (!p.on.has(m)) keybed.setKeyState(m, 'play', true);
    p.on = should;
    p.raf = requestAnimationFrame(loop);
  };
  state.play.raf = requestAnimationFrame(loop);
}

function stopPlayback() {
  const p = state.play;
  if (!p) return;
  state.play = null;
  cancelAnimationFrame(p.raf);
  p.handle.stop();
  if (keybed) keybed.clearPlaybackHighlights();
  el.playIcon.innerHTML = '&#9654;';
  el.playText.textContent = 'Play';
}

// ---------------------------------------------------------------------------
// Demo
// ---------------------------------------------------------------------------
const DEMO = [
  // [midi, startBeat, endBeat] — a waltz with a held bass under a moving treble line
  [45, 0, 3], [52, 0, 3], [69, 0, 2], [72, 2, 3],
  [50, 3, 6], [57, 3, 6], [71, 3, 4.5], [69, 4.5, 6],
  [40, 6, 9], [52, 6, 9], [68, 6, 8], [69, 8, 9],
  [45, 9, 12], [57, 9, 12], [64, 9, 12], [69, 9, 12]
];

function loadDemo() {
  if (state.raw.length && !window.confirm('Loading the demo replaces the current score. Continue?')) return;
  stopPlayback();
  el.bpm.value = '144';
  el.metre.value = '3/4';
  el.grid.value = '2';
  el.clef.value = 'auto';
  el.key.value = 'A Minor';
  el.title.value = 'Pris dans les flammes — grand stave demo';
  renderBeatDots();
  state.raw = DEMO.map(([midi, start, end]) => ({ id: state.nextId++, midi, start, end }));
  say('Demo loaded: a held bass under a moving treble line, a G# accidental and a tie. Change the snap grid, key or clef to re-notate it.');
  scheduleRender();
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
window.addEventListener('DOMContentLoaded', () => {
  el.year.textContent = new Date().getFullYear();
  renderBeatDots();

  keybed = new ConcertKeybed88({
    hostEl: $('keyboard'),
    scrollerEl: $('keyboard-scroll'),
    octLabelEl: $('qwerty-oct-label'),
    getKey: () => (state.derived ? state.derived.key : undefined),
    onNoteStart,
    onNoteEnd
  });

  setupWebMIDI({ pillEl: el.midiPill, onNoteStart, onNoteEnd, onPanic: releaseAllLive });

  document.querySelectorAll('[data-jump]').forEach((b) =>
    b.addEventListener('click', () => keybed.scrollToMidi(Number(b.dataset.jump), true))
  );
  el.octDown.addEventListener('click', () => keybed.shiftOctave(-12));
  el.octUp.addEventListener('click', () => keybed.shiftOctave(12));

  el.monitor.addEventListener('click', () => {
    sound.monitor = !sound.monitor;
    if (sound.monitor) sound.ensure();
    else sound.allNotesOff();
    el.monitor.setAttribute('aria-pressed', String(sound.monitor));
    el.monitor.textContent = sound.monitor ? 'Monitor: on' : 'Monitor: off';
  });

  el.rec.addEventListener('click', () => (state.take ? stopRecording() : startRecording()));
  el.play.addEventListener('click', () => (state.play ? stopPlayback() : startPlayback()));

  el.undo.addEventListener('click', () => {
    const { events } = derive();
    const ids = idsOfLastPlayedEvent(events, state.raw);
    if (!ids.length) return;
    const gone = new Set(ids);
    state.raw = state.raw.filter((n) => !gone.has(n.id));
    say('Removed the last chord or note.');
    scheduleRender();
  });

  el.clear.addEventListener('click', () => {
    if (state.raw.length && !window.confirm('Clear the whole score?')) return;
    stopPlayback();
    state.raw = [];
    say('Score cleared.');
    scheduleRender();
  });

  el.demo.addEventListener('click', loadDemo);

  el.metre.addEventListener('change', () => {
    renderBeatDots();
    scheduleRender();
  });
  for (const c of [el.grid, el.clef, el.key]) c.addEventListener('change', scheduleRender);
  el.bpm.addEventListener('change', getBpm);

  el.print.addEventListener('click', () => window.print());

  el.svg.addEventListener('click', () => {
    if (!downloadSVG(el.canvas.querySelector('svg'))) say('Nothing to export yet.');
  });

  el.xml.addEventListener('click', () => {
    const d = derive();
    if (!d.events.length) {
      say('Nothing to export yet — record something or load the demo.');
      return;
    }
    downloadMusicXML({
      title: el.title.value || 'ScoreLab score',
      metre: d.metre,
      key: d.key,
      events: d.events,
      bpm: getBpm(),
      clefMode: el.clef.value
    });
  });

  // Never leave a note hanging if the tab is hidden or the window loses focus.
  window.addEventListener('blur', releaseAllLive);

  el.status.innerHTML = INITIAL_STATUS;
  render();
  requestAnimationFrame(() => keybed.scrollToMidi(60, false));
});
