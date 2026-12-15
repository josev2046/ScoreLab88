// VexFlow 4.2.2 engraver. Draws a score built by score.js (the exporter uses the same model).
//
// - Both staves of a grand staff are formatted together, so simultaneous notes line up vertically.
// - Bars get widths proportional to their content and are packed into systems.
// - Ties across a system break are drawn as two half-ties.

import { vexKey } from './theory.js';

const SYSTEM_H = { grand: 215, single: 130 };
const STAFF_GAP = 88;

function layout(score, metre, key, width) {
  const padX = 18;
  const avail = Math.max(300, width - padX * 2);
  const keyW = Math.abs(key.fifths) * 11;

  const widths = score.bars.map((bar, b) => {
    const items = Math.max(...bar.staves.flatMap((s) => s.voices.map((v) => v.length)));
    const header = 56 + keyW + (b === 0 ? 34 : 0); // clef + key (+ time) if first in system
    return { body: 52 + items * 30, header, first: b === 0 };
  });

  const rows = [];
  let row = [];
  let used = 0;
  widths.forEach((w, b) => {
    const need = w.body + (row.length === 0 ? w.header : 0);
    if (row.length && used + need > avail) {
      rows.push(row);
      row = [];
      used = 0;
    }
    const first = row.length === 0;
    const natural = w.body + (first ? w.header : 0);
    row.push({ b, natural, first });
    used += natural;
  });
  if (row.length) rows.push(row);

  rows.forEach((r, ri) => {
    const sum = r.reduce((t, c) => t + c.natural, 0);
    const last = ri === rows.length - 1;
    const scale = last ? Math.min(avail / sum, 1.25) : avail / sum;
    let x = padX;
    for (const c of r) {
      c.x = x;
      c.w = Math.floor(c.natural * scale);
      x += c.w;
    }
  });
  return { rows, padX };
}

function vexNote(VF, item, clef, key, stemDir) {
  const dur = item.vf + 'd'.repeat(item.dots) + (item.type === 'rest' ? 'r' : '');
  let note;
  if (item.type === 'rest') {
    note = new VF.StaveNote({
      clef,
      keys: [clef === 'bass' ? 'd/3' : 'b/4'],
      duration: dur,
      align_center: !!item.fullBar
    });
  } else {
    const opts = { clef, keys: item.midis.map((m) => vexKey(m, key)), duration: dur };
    if (stemDir) opts.stem_direction = stemDir;
    else opts.auto_stem = true;
    note = new VF.StaveNote(opts);
  }
  if (item.dots) VF.Dot.buildAndAttach([note], { all: true });
  return note;
}

export function renderScore({ container, score, metre, key, width, title = 'Score' }) {
  container.replaceChildren();
  const VF = window.Vex && window.Vex.Flow;
  if (!VF) {
    const msg = document.createElement('div');
    msg.className = 'engraver-error';
    msg.textContent = 'The notation library (js/vendor/vexflow.js) did not load. Check that the file is present and reload.';
    container.appendChild(msg);
    return { errors: 1 };
  }

  const { rows, padX } = layout(score, metre, key, width);
  const grand = score.staves.length > 1;
  const sysH = grand ? SYSTEM_H.grand : SYSTEM_H.single;
  const totalW = Math.max(width, padX * 2 + 300);

  const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
  renderer.resize(totalW, 32 + rows.length * sysH);
  const ctx = renderer.getContext();
  const svg = container.querySelector('svg');
  if (svg) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Engraved score: ${title}, ${key.name}, ${metre.label}`);
  }

  const openTies = new Map(); // "staff:event" -> { note, row }
  const ties = [];
  const rowOf = new Map();
  let errors = 0;
  const lastBar = score.bars.length - 1;
  const beamGroups = metre.compound ? [new VF.Fraction(3, 8)] : null;

  rows.forEach((row, ri) => {
    const y = 22 + ri * sysH;

    for (const cell of row) {
      const bar = score.bars[cell.b];

      // --- staves ---------------------------------------------------------
      const staves = score.staves.map((def, si) => {
        const st = new VF.Stave(cell.x, y + si * STAFF_GAP, cell.w);
        if (cell.first) st.addClef(def.clef).addKeySignature(key.vex);
        if (cell.b === 0) st.addTimeSignature(metre.label);
        if (cell.first && cell.b > 0) st.setMeasure(cell.b + 1);
        if (cell.b === lastBar) st.setEndBarType(VF.Barline.type.END);
        st.setContext(ctx).draw();
        return st;
      });

      if (grand) {
        const [top, bottom] = staves;
        if (cell.first) {
          new VF.StaveConnector(top, bottom).setType(VF.StaveConnector.type.BRACE).setContext(ctx).draw();
          new VF.StaveConnector(top, bottom).setType(VF.StaveConnector.type.SINGLE_LEFT).setContext(ctx).draw();
        }
        const right = cell.b === lastBar ? VF.StaveConnector.type.BOLD_DOUBLE_RIGHT : VF.StaveConnector.type.SINGLE_RIGHT;
        new VF.StaveConnector(top, bottom).setType(right).setContext(ctx).draw();
      }

      // --- voices ---------------------------------------------------------
      try {
        const all = [];
        const beams = [];
        const perStave = bar.staves.map((staff, si) => {
          const twoVoices = staff.voices.length > 1;
          const voices = staff.voices.map((items, vi) => {
            const stemDir = twoVoices ? (vi === 0 ? VF.Stem.UP : VF.Stem.DOWN) : null;
            const notes = items.map((item) => {
              const n = vexNote(VF, item, staff.clef, key, stemDir);
              rowOf.set(n, ri);
              if (item.type === 'note') {
                const k = `${si}:${item.eventId}`;
                if (item.tieStop && openTies.has(k)) {
                  const open = openTies.get(k);
                  ties.push({ first: open.note, last: n });
                  openTies.delete(k);
                }
                if (item.tieStart) openTies.set(k, { note: n });
              }
              return n;
            });
            const voice = new VF.Voice({ num_beats: metre.barTicks, beat_value: 16 }).setStrict(false);
            voice.addTickables(notes);

            const beamOpts = { beam_rests: false, maintain_stem_directions: twoVoices };
            if (beamGroups) beamOpts.groups = beamGroups;
            beams.push(...VF.Beam.generateBeams(notes, beamOpts));
            return voice;
          });
          VF.Accidental.applyAccidentals(voices, key.vex);
          all.push(...voices);
          return voices;
        });

        const formatter = new VF.Formatter();
        perStave.forEach((vs) => formatter.joinVoices(vs));
        const w = Math.max(50, staves[0].getNoteEndX() - staves[0].getNoteStartX() - 14);
        formatter.format(all, w, { align_rests: all.length > perStave.length });

        perStave.forEach((vs, si) => vs.forEach((v) => v.draw(ctx, staves[si])));
        beams.forEach((b) => b.setContext(ctx).draw());
      } catch (err) {
        errors++;
        console.warn(`Bar ${cell.b + 1} could not be engraved:`, err);
        ctx.save();
        ctx.setFillStyle('#d93848');
        ctx.fillText('!', cell.x + cell.w / 2, y + 30);
        ctx.restore();
      }
    }
  });

  // --- ties (cross-system ties become two half-ties) ------------------------
  const drawTie = (first, last) => {
    try {
      const ref = first || last;
      const idx = ref.getKeys().map((_, i) => i);
      new VF.StaveTie({ first_note: first, last_note: last, first_indices: idx, last_indices: idx })
        .setContext(ctx)
        .draw();
    } catch (err) {
      errors++;
      console.warn('Tie could not be drawn:', err);
    }
  };
  for (const t of ties) {
    if (rowOf.get(t.first) === rowOf.get(t.last)) {
      drawTie(t.first, t.last);
    } else {
      drawTie(t.first, null);
      drawTie(null, t.last);
    }
  }

  return { errors };
}
