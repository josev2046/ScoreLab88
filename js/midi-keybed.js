// Web MIDI input + 88-key on-screen piano (A0 = 21 … C8 = 108) + QWERTY playing.

import { isBlack, midiLabel } from './theory.js';

// ---------------------------------------------------------------------------
// Web MIDI
// ---------------------------------------------------------------------------
export function setupWebMIDI({ pillEl, onNoteStart, onNoteEnd, onPanic }) {
  const setPill = (text, on) => {
    pillEl.textContent = text;
    pillEl.classList.toggle('pill--on', !!on);
  };

  if (!navigator.requestMIDIAccess) {
    setPill('MIDI: not supported in this browser', false);
    return;
  }

  const held = new Set(); // notes currently held via MIDI

  navigator
    .requestMIDIAccess()
    .then((access) => {
      const bind = () => {
        const inputs = [...access.inputs.values()];
        if (!inputs.length) {
          setPill('MIDI: no device', false);
        } else {
          const names = inputs.map((i) => i.name).filter(Boolean);
          setPill(`MIDI: ${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ''}`, true);
        }
        for (const input of inputs) {
          input.onmidimessage = (e) => {
            const [status, d1, d2] = e.data;
            const cmd = status & 0xf0;
            if (cmd === 0x90 && d2 > 0) {
              held.add(d1);
              onNoteStart(d1, d2 / 127, e.timeStamp);
            } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
              held.delete(d1);
              onNoteEnd(d1, e.timeStamp);
            } else if (cmd === 0xb0 && (d1 === 123 || d1 === 120)) {
              // "All notes off" / "all sound off"
              for (const m of [...held]) onNoteEnd(m, e.timeStamp);
              held.clear();
            }
          };
        }
      };
      bind();
      access.onstatechange = (e) => {
        bind();
        if (e.port && e.port.state === 'disconnected') {
          for (const m of [...held]) onNoteEnd(m, performance.now());
          held.clear();
          if (onPanic) onPanic();
        }
      };
    })
    .catch(() => setPill('MIDI: access blocked', false));
}

// ---------------------------------------------------------------------------
// On-screen keybed
// ---------------------------------------------------------------------------
const MIN_MIDI = 21;
const MAX_MIDI = 108;
const WHITE_W = 34; // px, keep in sync with --wk in studio.css
const BLACK_W = 20; // px, keep in sync with --bk in studio.css

const QWERTY = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6,
  KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12
};

export class ConcertKeybed88 {
  constructor({ hostEl, scrollerEl, octLabelEl, getKey, onNoteStart, onNoteEnd }) {
    this.hostEl = hostEl;
    this.scrollerEl = scrollerEl;
    this.octLabelEl = octLabelEl;
    this.getKey = getKey || (() => undefined);
    this.onNoteStart = onNoteStart;
    this.onNoteEnd = onNoteEnd;
    this.qwertyBase = 60;
    this.keys = new Map(); // midi -> element
    this.downKeys = new Map(); // KeyboardEvent.code -> midi
    this.pointers = new Map(); // pointerId -> midi
    this.build();
    this.bindPointer();
    this.bindQwerty();
  }

  build() {
    this.hostEl.style.width = `${WHITE_W * 52}px`;
    const frag = document.createDocumentFragment();
    let whiteIndex = 0;
    for (let m = MIN_MIDI; m <= MAX_MIDI; m++) {
      const el = document.createElement('div');
      el.dataset.midi = String(m);
      if (isBlack(m)) {
        el.className = 'b-key';
        el.style.left = `${whiteIndex * WHITE_W - BLACK_W / 2}px`;
      } else {
        el.className = 'w-key';
        el.style.left = `${whiteIndex * WHITE_W}px`;
        if (m % 12 === 0 || m === MIN_MIDI) {
          const tag = document.createElement('span');
          tag.className = m === 60 ? 'key-tag key-tag--middle' : 'key-tag';
          tag.textContent = midiLabel(m);
          el.appendChild(tag);
        }
        whiteIndex++;
      }
      this.keys.set(m, el);
      frag.appendChild(el);
    }
    this.hostEl.replaceChildren(frag);
    this.highlightQwertyZone();
  }

  // Velocity from where on the key you press: top = soft, bottom = hard.
  velocityAt(el, clientY) {
    const r = el.getBoundingClientRect();
    const t = Math.min(1, Math.max(0, (clientY - r.top) / (r.height || 1)));
    return 0.45 + 0.55 * t;
  }

  bindPointer() {
    const keyFrom = (target) => (target && target.closest ? target.closest('[data-midi]') : null);

    const start = (e, el) => {
      const m = Number(el.dataset.midi);
      this.pointers.set(e.pointerId, m);
      this.onNoteStart(m, this.velocityAt(el, e.clientY), e.timeStamp);
    };
    const stop = (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      const m = this.pointers.get(e.pointerId);
      this.pointers.delete(e.pointerId);
      this.onNoteEnd(m, e.timeStamp);
    };

    this.hostEl.addEventListener('pointerdown', (e) => {
      const el = keyFrom(e.target);
      if (!el || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      if (el.releasePointerCapture) {
        try { el.releasePointerCapture(e.pointerId); } catch (err) { /* not captured */ }
      }
      start(e, el);
    });

    // Mouse glissando: dragging across keys plays them in turn.
    this.hostEl.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse' || !(e.buttons & 1)) return;
      const el = keyFrom(e.target);
      if (!el) return;
      const m = Number(el.dataset.midi);
      if (this.pointers.get(e.pointerId) === m) return;
      stop(e);
      start(e, el);
    });

    // Releases are caught on the window, so letting go outside the keybed never leaves a note stuck.
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  }

  setKeyState(midi, className, active) {
    const el = this.keys.get(midi);
    if (el) el.classList.toggle(className, active);
  }

  clearPlaybackHighlights() {
    for (const el of this.keys.values()) el.classList.remove('play');
  }

  scrollToMidi(midi, smooth = true) {
    const el = this.keys.get(midi);
    if (!this.scrollerEl || !el) return;
    const left = el.offsetLeft - this.scrollerEl.clientWidth / 2 + el.offsetWidth / 2;
    this.scrollerEl.scrollTo({ left: Math.max(0, left), behavior: smooth ? 'smooth' : 'auto' });
  }

  highlightQwertyZone() {
    for (const [m, el] of this.keys) {
      el.classList.toggle('qwerty-zone', m >= this.qwertyBase && m <= this.qwertyBase + 12);
    }
    if (this.octLabelEl) {
      const key = this.getKey();
      this.octLabelEl.textContent = `${midiLabel(this.qwertyBase, key)}–${midiLabel(this.qwertyBase + 12, key)}`;
    }
  }

  shiftOctave(delta) {
    this.qwertyBase = Math.max(24, Math.min(96, this.qwertyBase + delta));
    this.highlightQwertyZone();
    this.scrollToMidi(this.qwertyBase, true);
  }

  /** Release everything this component is holding (window blur, tab switch…). */
  releaseAll() {
    for (const m of this.downKeys.values()) this.onNoteEnd(m, performance.now());
    this.downKeys.clear();
    for (const m of this.pointers.values()) this.onNoteEnd(m, performance.now());
    this.pointers.clear();
  }

  bindQwerty() {
    window.addEventListener('keydown', (e) => {
      // macOS swallows key-up events while Cmd is held, so let go of everything first.
      if (e.metaKey && this.downKeys.size) this.releaseAll();
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.code === 'KeyZ') return this.shiftOctave(-12);
      if (e.code === 'KeyX') return this.shiftOctave(12);
      const offset = QWERTY[e.code];
      if (offset === undefined || this.downKeys.has(e.code)) return;
      const midi = this.qwertyBase + offset;
      this.downKeys.set(e.code, midi);
      this.onNoteStart(midi, 0.85, e.timeStamp);
    });

    window.addEventListener('keyup', (e) => {
      if (!this.downKeys.has(e.code)) return;
      const midi = this.downKeys.get(e.code);
      this.downKeys.delete(e.code);
      this.onNoteEnd(midi, e.timeStamp);
    });

    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    });
  }
}
