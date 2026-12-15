import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMusicXML } from '../js/exporters.js';
import { makeMetre } from '../js/score.js';
import { KEY_BY_NAME } from '../js/theory.js';

const demo = [
  { id: 0, start: 0, dur: 12, midis: [45, 52] },
  { id: 1, start: 0, dur: 8, midis: [69] },
  { id: 2, start: 8, dur: 4, midis: [72] },
  { id: 3, start: 12, dur: 12, midis: [50, 57] },
  { id: 4, start: 12, dur: 6, midis: [71] },
  { id: 5, start: 18, dur: 6, midis: [69] }
];

test('MusicXML: grand staff, backup per voice, every voice fills the measure', () => {
  const xml = buildMusicXML({
    title: 'Rock & Roll <demo>',
    metre: makeMetre('3/4'),
    key: KEY_BY_NAME['A Minor'],
    events: demo,
    bpm: 144
  });
  assert.match(xml, /<work-title>Rock &amp; Roll &lt;demo&gt;<\/work-title>/); // escaped, not stripped
  assert.match(xml, /<staves>2<\/staves>/);
  assert.match(xml, /<clef number="2"><sign>F<\/sign>/);
  assert.match(xml, /<chord\/>/);
  assert.match(xml, /<tempo|tempo="144"/);

  // Per measure: sum of durations between <backup>s must equal the bar length.
  for (const m of xml.split('<measure ').slice(1)) {
    const body = m.split('</measure>')[0];
    const voices = body.split(/<backup>.*?<\/backup>/);
    for (const v of voices) {
      let total = 0;
      for (const n of v.matchAll(/<note>(.*?)<\/note>/g)) {
        if (n[1].includes('<chord/>')) continue;
        total += Number(n[1].match(/<duration>(\d+)<\/duration>/)[1]);
      }
      assert.equal(total, 12, `voice sums to ${total}`);
    }
  }
});

test('MusicXML: tied notes carry both <tie> and <tied>', () => {
  const xml = buildMusicXML({
    title: 't',
    metre: makeMetre('4/4'),
    key: KEY_BY_NAME['C Major'],
    events: [{ id: 0, start: 4, dur: 8, midis: [60] }],
    clefMode: 'treble'
  });
  assert.match(xml, /<tie type="start"\/>/);
  assert.match(xml, /<tie type="stop"\/>/);
  assert.match(xml, /<tied type="start"\/>/);
});
