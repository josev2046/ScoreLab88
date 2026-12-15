// Web Audio: monitor synth, score playback and a drift-free metronome.
//
// Everything is scheduled on the audio clock (ctx.currentTime) rather than with
// setTimeout, so timing is steady and playback / clicks cannot drift or fire late.

import { midiToHz } from './theory.js';

const MAX_LIVE_VOICES = 32;

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.live = new Map(); // midi -> voice (notes held right now)
    this.monitor = true; // mutes the live monitor only; playback and clicks always sound
  }

  /** Create / resume the AudioContext. Must be called from a user gesture the first time. */
  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC({ latencyHint: 'interactive' });
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 18;
      comp.ratio.value = 5;
      comp.attack.value = 0.004;
      comp.release.value = 0.2;
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  /** Output latency in seconds (how long after scheduling a sound reaches the speakers). */
  get latency() {
    const c = this.ctx;
    if (!c) return 0;
    const l = c.outputLatency || c.baseLatency || 0;
    return Math.min(0.3, Math.max(0, l));
  }

  // -- voices ---------------------------------------------------------------
  // tEnd given  -> the whole envelope is scheduled up front (playback).
  // tEnd absent -> open-ended; call _release() when the key goes up (live).
  _voice(midi, vel, t0, tEnd, dest) {
    const ctx = this.ctx;
    const hz = midiToHz(midi);
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const sawGain = ctx.createGain();
    const flt = ctx.createBiquadFilter();
    const amp = ctx.createGain();

    o1.type = 'triangle';
    o2.type = 'sawtooth';
    o1.frequency.setValueAtTime(hz, t0);
    o2.frequency.setValueAtTime(hz * 1.0015, t0);
    sawGain.gain.value = 0.22;

    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(3600, t0);
    flt.frequency.exponentialRampToValueAtTime(1500, t0 + 0.6);

    const peak = 0.16 * Math.max(0.2, vel);
    const sustain = peak * 0.4;
    const attackEnd = t0 + 0.008;
    const decayEnd = attackEnd + 1.8;
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(peak, attackEnd);

    let stopAt;
    if (tEnd === undefined) {
      amp.gain.exponentialRampToValueAtTime(sustain, decayEnd);
      stopAt = null;
    } else {
      const end = Math.max(tEnd, attackEnd + 0.02);
      const cut = Math.min(end, decayEnd);
      const level = peak * Math.pow(0.4, (cut - attackEnd) / 1.8);
      amp.gain.exponentialRampToValueAtTime(Math.max(level, 0.0002), cut);
      amp.gain.setValueAtTime(Math.max(level, 0.0002), end);
      amp.gain.exponentialRampToValueAtTime(0.0001, end + 0.14);
      stopAt = end + 0.2;
    }

    o1.connect(flt);
    o2.connect(sawGain);
    sawGain.connect(flt);
    flt.connect(amp);
    amp.connect(dest || this.master);
    o1.start(t0);
    o2.start(t0);
    if (stopAt !== null) {
      o1.stop(stopAt);
      o2.stop(stopAt);
    }
    return { o1, o2, amp };
  }

  _release(v, when) {
    const g = v.amp.gain;
    try {
      if (g.cancelAndHoldAtTime) {
        g.cancelAndHoldAtTime(when);
      } else {
        const cur = Math.max(0.0001, g.value);
        g.cancelScheduledValues(when);
        g.setValueAtTime(cur, when);
      }
      g.setTargetAtTime(0.0001, when, 0.04);
      v.o1.stop(when + 0.35);
      v.o2.stop(when + 0.35);
    } catch (e) {
      /* oscillator already stopped */
    }
  }

  // -- live monitor ---------------------------------------------------------
  noteOn(midi, vel = 0.8) {
    if (!this.monitor) return;
    const ctx = this.ensure();
    if (!ctx) return;
    this.noteOff(midi);
    if (this.live.size >= MAX_LIVE_VOICES) {
      const oldest = this.live.keys().next().value;
      this.noteOff(oldest);
    }
    this.live.set(midi, this._voice(midi, vel, ctx.currentTime));
  }

  noteOff(midi) {
    const v = this.live.get(midi);
    if (!v || !this.ctx) return;
    this.live.delete(midi);
    this._release(v, this.ctx.currentTime);
  }

  allNotesOff() {
    for (const m of [...this.live.keys()]) this.noteOff(m);
  }

  // -- score playback -------------------------------------------------------
  /**
   * @param {Array} notes  [{ midi, start, end, vel? }] in seconds from the start
   * @param {number} startAt audio-clock time at which playback begins
   * @returns {{ startAt:number, endAt:number, stop:Function }}
   */
  playNotes(notes, startAt) {
    const ctx = this.ensure();
    const bus = ctx.createGain();
    bus.connect(this.master);
    let endAt = startAt;
    for (const n of notes) {
      this._voice(n.midi, n.vel ?? 0.75, startAt + n.start, startAt + n.end, bus);
      endAt = Math.max(endAt, startAt + n.end);
    }
    return {
      startAt,
      endAt: endAt + 0.2,
      stop: () => {
        const t = ctx.currentTime;
        bus.gain.cancelScheduledValues(t);
        bus.gain.setTargetAtTime(0, t, 0.02);
        setTimeout(() => bus.disconnect(), 400);
      }
    };
  }

  /** One metronome click at an exact audio-clock time. level: 2 = bar, 1 = group, 0 = beat. */
  click(when, level = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    const f = level === 2 ? 1100 : level === 1 ? 880 : 740;
    osc.frequency.setValueAtTime(f, when);
    osc.frequency.exponentialRampToValueAtTime(360, when + 0.04);
    const peak = level === 2 ? 0.2 : level === 1 ? 0.15 : 0.11;
    g.gain.setValueAtTime(0.001, when);
    g.gain.exponentialRampToValueAtTime(peak, when + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.045);
    osc.connect(g);
    g.connect(this.master);
    osc.start(when);
    osc.stop(when + 0.06);
  }
}

/**
 * Lookahead metronome: a short timer keeps ~150 ms of clicks scheduled on the
 * audio clock, so the click grid is exact even when the main thread is busy
 * (e.g. while VexFlow re-renders).
 */
export class Metronome {
  constructor(engine) {
    this.engine = engine;
    this.timer = null;
    this.queue = [];
  }

  /**
   * @param {object} o
   * @param {number} o.startTime  audio-clock time of the first click
   * @param {number} o.period     seconds between clicks
   * @param {number} o.perBar     clicks per bar
   * @param {number} [o.group]    clicks per accent group (e.g. 3 in 6/8)
   * @param {(i:number)=>boolean} o.audible
   * @param {(e:{index:number,pos:number,bar:number,level:number})=>void} o.onBeat
   */
  start({ startTime, period, perBar, group = 0, audible, onBeat }) {
    this.stop();
    const ctx = this.engine.ensure();
    let i = 0;
    const tick = () => {
      while (startTime + i * period < ctx.currentTime + 0.15) {
        const time = startTime + i * period;
        const pos = i % perBar;
        const level = pos === 0 ? 2 : group && pos % group === 0 ? 1 : 0;
        if (audible(i)) this.engine.click(time, level);
        this.queue.push({ time, index: i, pos, bar: Math.floor(i / perBar), level });
        i++;
      }
      while (this.queue.length && this.queue[0].time <= ctx.currentTime) {
        onBeat(this.queue.shift());
      }
    };
    this.timer = setInterval(tick, 25);
    tick();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.queue = [];
  }
}
