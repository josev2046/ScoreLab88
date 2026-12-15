// MusicXML 3.1 + SVG exporters.
// buildMusicXML() is a pure function (no DOM), so it can be unit-tested in Node.

import { spellPitch } from './theory.js';
import { buildScore } from './score.js';

const DIVISIONS = 4; // divisions per quarter note = ticks per beat

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function noteXml(item, key, staffNo, voiceNo, staffCount) {
  const staff = staffCount > 1 ? `<staff>${staffNo}</staff>` : '';
  const voice = `<voice>${voiceNo}</voice>`;
  const dots = '<dot/>'.repeat(item.dots || 0);

  if (item.type === 'rest') {
    if (item.fullBar) {
      return `      <note><rest measure="yes"/><duration>${item.ticks}</duration>${voice}${staff}</note>\n`;
    }
    return `      <note><rest/><duration>${item.ticks}</duration>${voice}<type>${item.xml}</type>${dots}${staff}</note>\n`;
  }

  let xml = '';
  item.midis.forEach((midi, i) => {
    const p = spellPitch(midi, key);
    const alter = p.alter ? `<alter>${p.alter}</alter>` : '';
    const ties = (item.tieStop ? '<tie type="stop"/>' : '') + (item.tieStart ? '<tie type="start"/>' : '');
    const tied = (item.tieStop ? '<tied type="stop"/>' : '') + (item.tieStart ? '<tied type="start"/>' : '');
    const notations = tied ? `<notations>${tied}</notations>` : '';
    xml +=
      `      <note>${i > 0 ? '<chord/>' : ''}` +
      `<pitch><step>${p.letter}</step>${alter}<octave>${p.octave}</octave></pitch>` +
      `<duration>${item.ticks}</duration>${ties}${voice}<type>${item.xml}</type>${dots}${staff}${notations}</note>\n`;
  });
  return xml;
}

/**
 * @param {object} p
 * @param {string} p.title
 * @param {object} p.metre  from makeMetre()
 * @param {object} p.key    from theory.js
 * @param {Array}  p.events quantised events
 * @param {number} p.bpm    quarter notes per minute
 * @param {string} p.clefMode
 */
export function buildMusicXML({ title, metre, key, events, bpm = 120, clefMode = 'auto' }) {
  const score = buildScore({ events, metre, clefMode, minBars: 1 });
  const staffCount = score.staves.length;

  let measures = '';
  for (const bar of score.bars) {
    measures += `    <measure number="${bar.index + 1}">\n`;

    if (bar.index === 0) {
      measures += '      <attributes>\n';
      measures += `        <divisions>${DIVISIONS}</divisions>\n`;
      measures += `        <key><fifths>${key.fifths}</fifths><mode>${key.minor ? 'minor' : 'major'}</mode></key>\n`;
      measures += `        <time><beats>${metre.num}</beats><beat-type>${metre.den}</beat-type></time>\n`;
      if (staffCount > 1) measures += `        <staves>${staffCount}</staves>\n`;
      score.staves.forEach((s, i) => {
        const sign = s.clef === 'bass' ? '<sign>F</sign><line>4</line>' : '<sign>G</sign><line>2</line>';
        measures += `        <clef${staffCount > 1 ? ` number="${i + 1}"` : ''}>${sign}</clef>\n`;
      });
      measures += '      </attributes>\n';
      measures += `      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(bpm)}</per-minute></metronome></direction-type><sound tempo="${Math.round(bpm)}"/></direction>\n`;
    }

    // Each voice runs the full bar; <backup> rewinds to the bar start between voices.
    let first = true;
    bar.staves.forEach((staff, si) => {
      staff.voices.forEach((items, vi) => {
        if (!first) measures += `      <backup><duration>${metre.barTicks}</duration></backup>\n`;
        first = false;
        const voiceNo = si * 4 + vi + 1; // staff 1 → voices 1-2, staff 2 → voices 5-6
        for (const item of items) measures += noteXml(item, key, si + 1, voiceNo, staffCount);
      });
    });

    measures += '    </measure>\n';
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <work><work-title>${esc(title)}</work-title></work>
  <identification>
    <encoding><software>ScoreLab (Voltage &amp; Wave)</software></encoding>
  </identification>
  <part-list>
    <score-part id="P1"><part-name>Piano</part-name></score-part>
  </part-list>
  <part id="P1">
${measures}  </part>
</score-partwise>
`;
}

// ---------------------------------------------------------------------------
// Browser-only helpers
// ---------------------------------------------------------------------------
function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoking immediately can abort the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadMusicXML(params, filename = 'scorelab.musicxml') {
  const xml = buildMusicXML(params);
  saveBlob(new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml;charset=utf-8' }), filename);
}

export function downloadSVG(svgElement, filename = 'scorelab.svg') {
  if (!svgElement) return false;
  const clone = svgElement.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const vb = (clone.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
  const w = vb[2] || parseFloat(clone.getAttribute('width')) || 800;
  const h = vb[3] || parseFloat(clone.getAttribute('height')) || 600;
  clone.setAttribute('width', w);
  clone.setAttribute('height', h);
  if (!clone.getAttribute('viewBox')) clone.setAttribute('viewBox', `0 0 ${w} ${h}`);

  // Opaque paper background so the notation stays visible in dark viewers.
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('width', '100%');
  bg.setAttribute('height', '100%');
  bg.setAttribute('fill', '#f7f2e7');
  clone.insertBefore(bg, clone.firstChild);

  const text = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone);
  saveBlob(new Blob([text], { type: 'image/svg+xml;charset=utf-8' }), filename);
  return true;
}
