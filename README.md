# ScoreLab — 88-key MIDI & piano pentagram engraver

A browser-native, zero-build transcription and engraving workstation by
[Voltage & Wave Studio](https://voltageandwave.co.uk/). Play a USB MIDI keyboard,
the on-screen 88-key piano or your computer keyboard, and ScoreLab engraves what
you play as a piano score you can print or export.

Live: https://josev2046.github.io/ScoreLab/

## Features

- Record to score with a count-in and a drift-free metronome (scheduled on the audio clock).
- Snap grid 1/4, 1/8, 1/16. Change it **after** recording and the same performance is re-notated.
- Grand staff, treble or bass; auto clef.
- Key-aware spelling (D minor gets C♯ and F♯, F major gets B♭) with automatic or manual key.
- Ties across barlines and system breaks, dotted values, 6/8 compound grouping, two voices per staff.
- Export **MusicXML 3.1** (grand staff, voices, ties, tempo), **SVG**, or print / PDF.
- Playback on the audio clock with key highlighting.

## Run it

There is no build step. ES modules need an HTTP server (not `file://`):

```bash
python3 -m http.server 8080      # or: npm start
# open http://localhost:8080
```

Deploy by pushing to GitHub and enabling **Settings → Pages → Deploy from branch → main / (root)**.

## Playing

| Input | How |
| --- | --- |
| USB MIDI keyboard | Chrome, Edge, Opera (and Firefox after a permission prompt). Safari has no Web MIDI. |
| On-screen piano | Click or tap. Drag with the mouse to glissando. Press nearer the bottom of a key for a harder velocity. |
| Computer keyboard | `A W S E D F T G Y H U J K` = one octave; `Z` / `X` shift the octave. |

Notes played during the count-in are ignored. Sustain-pedal messages are not used.

## Project layout

```
index.html            page shell (no framework, no CDN scripts)
css/studio.css        design tokens, layout, keybed, print styles
js/main.js            state, recording, playback, UI wiring
js/theory.js          pitch maths, 24 keys, key-aware spelling, key detection
js/quantizer.js       raw timed notes -> snapped chord events (pure)
js/score.js           events -> bars/staves/voices/items with ties (pure, shared model)
js/engraver.js        draws the score model with VexFlow
js/exporters.js       MusicXML builder (pure) + SVG / file download helpers
js/audio.js           synth, scheduled playback, lookahead metronome
js/midi-keybed.js     Web MIDI input, 88-key keybed, QWERTY input
js/vendor/vexflow.js  VexFlow 4.2.2 (MIT), vendored
test/                 node:test unit tests for the pure modules
```

The engraver and the MusicXML exporter both consume the same score model
(`score.js`), so the page and the exported file always agree.

## Tests

```bash
npm test      # Node 20+, no dependencies
```

## Known limitations

- Rhythm is binary only (no triplets or other tuplets); the finest grid is 1/16.
- Up to two voices per staff. A third overlapping rhythmic layer is merged where possible and reported in a warning.
- Staff split is fixed at middle C; no hand-assignment or cross-staff beaming.
- Touch: scrolling the keybed can trigger a note on the key under your finger. Use the register buttons to jump instead.
- Not yet supported: sustain pedal, dynamics, articulations, MIDI file import/export.

## Licence

MIT — see [LICENSE](LICENSE). VexFlow is MIT licensed (`js/vendor/VEXFLOW-LICENSE`).
