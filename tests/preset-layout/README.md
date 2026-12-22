# Preset layout guard

`npm run test:preset-layout` loads every built-in example circuit (`CIRCUIT_PRESETS`, and the ICs a preset brings)
in English and in Turkish and fails if two parts overlap: their bodies with their pins, a part's label on another
part, or two labels. The label box is an estimate of the canvas text (10 px font, 6 px a character, drawn under the
body, or over it with label position "top").

An overlap that is part of a preset's design goes into `ALLOWED` in `layout.ts` with a comment.

`npm run test:preset-layout -- --nets` prints every preset's nets (the pins on each net after the preset's wires are
routed) as JSON: run it before and after moving parts of a preset and compare the two outputs to check the wiring
still connects the same pins.
